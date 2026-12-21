/**
 * Isolated offline statistical validation harness for the medical intelligence
 * engine (Etapa 7.3D.1).
 *
 * Uses the authentic production engines without modifying any engine code,
 * saves, or RNG streams:
 * - `createNewGameState`, `advanceRoundAndSimulateOthers`, `startNextSeason`
 *   (which invoke `matchSimulationEngine.ts` and `advanceProTrainingInjuriesRound`)
 * - `buildDeterministicOpponentCoach`
 * - `evaluatePlayerMedicalIntelligence`
 *
 * Anti-leakage guarantees:
 * - Pre-round snapshots are recorded strictly BEFORE advancing round R.
 * - Players with an existing active injury before round R are excluded from
 *   new-event prediction metrics.
 * - `recentMatchMinutes` passed into pre-round evaluation is strictly the
 *   delta of minutes played in round R - 1 (0 in round 1), never cumulative
 *   season minutes and never current-round R minutes.
 * - Ordinal `riskLevel` is never treated as a calibrated probability; Brier
 *   Score is intentionally NOT computed.
 */

import type {
  ClubEmployee,
  Fixture,
  GameState,
  InjuryFamily,
  InjuryHistoryEntry,
  InjuryOrigin,
  InjurySeverity,
  Player,
} from '../../types/game';
import { buildDeterministicOpponentCoach } from '../coachDecisionInfrastructure';
import {
  describeInstitutionalMedicalCapacity,
  resolveClubMedicalSupport,
  type MedicalStaffSupport,
} from '../injuryEngine';
import {
  evaluatePlayerMedicalIntelligence,
  type AdvisoryRecommendation,
  type AssessmentConfidence,
  type MedicalIntelligenceAssessment,
  type MedicalIntelligenceLens,
  type PerceivedConditionBand,
  type PerceivedRiskLevel,
} from '../medicalIntelligenceEngine';
import {
  TOTAL_SEASON_ROUNDS,
  advanceRoundAndSimulateOthers,
  createNewGameState,
  startNextSeason,
} from '../seasonEngine';
import {
  computeBinaryMetrics,
  computeMeanAndSd,
  createEmptyConfusion,
  formatCI,
  formatPct,
  formatRatio,
  mergeConfusions,
  recordConfusion,
  wilsonCI,
  type BinaryClassificationMetrics,
  type BinaryConfusion,
  type RiskBandStat,
} from './medicalValidationMetrics';

// ---------------------------------------------------------------------------
// Disjoint seed splits (development/diagnostics vs held-out evaluation)
// ---------------------------------------------------------------------------

export const DEV_SEEDS: readonly number[] = [202601, 202602];
export const EVAL_SEEDS: readonly number[] = [202611, 202612, 202613];

export const ALL_FAMILIES: readonly InjuryFamily[] = ['muscular', 'ligament_joint', 'contusion'];
export const ALL_ORIGINS: readonly InjuryOrigin[] = ['match', 'training'];
export const ALL_SEVERITIES: readonly InjurySeverity[] = [
  'discomfort',
  'monitoring',
  'incapacitating',
  'long_term',
];
export const PREDICTED_RISK_BANDS: readonly Exclude<PerceivedRiskLevel, 'confirmado'>[] = [
  'baixo',
  'moderado',
  'elevado',
  'alto',
];
export const ALL_CONFIDENCE_LEVELS: readonly AssessmentConfidence[] = ['baixa', 'media', 'alta'];
export const ALL_CONDITION_BANDS: readonly Exclude<PerceivedConditionBand, 'lesionado'>[] = [
  'otima',
  'adequada',
  'desgaste_leve',
  'sobrecarga',
  'critica',
];

export type OperatingPointId =
  | 'risk_elevated_plus' // Primary pre-declared operating point (matches UI/preservar contract)
  | 'risk_moderate_plus'
  | 'risk_high_only'
  | 'rec_restrict_plus'; // restringir_carga | preservar | avaliacao_dm

export const OPERATING_POINT_LABELS: Record<OperatingPointId, string> = {
  risk_elevated_plus: 'Risco elevado+ (primário pré-definido)',
  risk_moderate_plus: 'Risco moderado+',
  risk_high_only: 'Risco alto',
  rec_restrict_plus: 'Recomendação restritiva+',
};

const RISK_ORDINAL: Record<PerceivedRiskLevel, number> = {
  baixo: 0,
  moderado: 1,
  elevado: 2,
  alto: 3,
  confirmado: 4,
};

const REC_ORDINAL: Record<AdvisoryRecommendation, number> = {
  liberado: 0,
  observar: 1,
  restringir_carga: 2,
  preservar: 3,
  avaliacao_dm: 4,
  tratamento_dm: 5,
};

export type HorizonId = 'H1' | 'H3' | 'H3_nonoverlap';

// ---------------------------------------------------------------------------
// Public configuration & result types
// ---------------------------------------------------------------------------

export interface ValidationRunConfig {
  groupLabel: 'dev' | 'eval' | 'custom';
  seeds: readonly number[];
  seasonsPerSeed: number;
  maxRoundsPerSeason?: number;
  userClubId?: string;
  clubScope?: 'all' | 'user';
}

export interface NewInjuryEvent {
  id: string;
  playerId: string;
  clubId: string;
  season: number;
  round: number;
  family: InjuryFamily;
  origin: InjuryOrigin;
  severity: InjurySeverity;
  bodyArea: string;
  roundsMissed: number;
  isRecurrence: boolean;
}

export interface LensSnapshot {
  riskLevel: Exclude<PerceivedRiskLevel, 'confirmado'>;
  conditionBand: Exclude<PerceivedConditionBand, 'lesionado'>;
  confidence: AssessmentConfidence;
  recommendation: AdvisoryRecommendation;
  signalFamilies: Partial<Record<InjuryFamily, true>>;
  hasWearSignal: boolean;
  hasRecurrenceSignal: boolean;
}

export interface PredictionSnapshot {
  seed: number;
  season: number;
  assessedRound: number;
  playerId: string;
  clubId: string;
  leagueId: string;
  isUserClub: boolean;
  supportSource: 'user_staff' | 'ai_implicit';
  hasFitnessCoach: boolean;
  hasDoctor: boolean;
  hasPhysio: boolean;
  fitnessCoachRating: number | null;
  doctorRating: number | null;
  physioRating: number | null;
  trainingLevel: number;
  healthParkLevel: number;
  age: number;
  positionGroup: 'GOL' | 'DEF' | 'MEI' | 'ATA';
  recentMatchMinutes: number;
  medical: LensSnapshot;
  coach: LensSnapshot;
  divergenceKind: 'aligned' | 'medical_more_cautious' | 'coach_more_cautious' | 'signal_only';
}

export interface HorizonLensSummary {
  horizon: HorizonId;
  lens: MedicalIntelligenceLens;
  operatingPoints: Record<OperatingPointId, BinaryClassificationMetrics>;
  byFamilyAnyRisk: Record<InjuryFamily, BinaryClassificationMetrics>;
  byFamilySpecificSignal: Record<InjuryFamily, BinaryClassificationMetrics>;
  byOriginAnyRisk: Record<InjuryOrigin, BinaryClassificationMetrics>;
  bySeverityAnyRisk: Record<InjurySeverity, BinaryClassificationMetrics>;
  absenceOnlyAnyRisk: BinaryClassificationMetrics; // roundsMissed > 0
  byRiskBand: RiskBandStat[];
  byConfidence: Record<AssessmentConfidence, BinaryClassificationMetrics>;
  byConditionBand: RiskBandStat[];
  byClubType: Record<'user_club' | 'ai_clubs', BinaryClassificationMetrics>;
  byAgeGroup: Record<'<=22' | '23-27' | '28-31' | '32+', BinaryClassificationMetrics>;
  byPositionGroup: Record<'GOL' | 'DEF' | 'MEI' | 'ATA', BinaryClassificationMetrics>;
}

export interface DivergenceHorizonStat {
  kind: PredictionSnapshot['divergenceKind'];
  n: number;
  events: number;
  eventRate: number | null;
  eventRateCI: { point: number; low: number; high: number } | null;
}

export interface SeedSeasonSummary {
  seed: number;
  season: number;
  userClubId: string;
  clubsEvaluated: number;
  uniquePlayersEvaluated: number;
  predictionsCount: number;
  excludedActiveInjuryCount: number;
  totalNewInjuries: number;
  byFamily: Record<InjuryFamily, number>;
  byOrigin: Record<InjuryOrigin, number>;
  bySeverity: Record<InjurySeverity, number>;
  h1MedicalPrimary: BinaryClassificationMetrics;
  h1CoachPrimary: BinaryClassificationMetrics;
  h3MedicalPrimary: BinaryClassificationMetrics;
  h3CoachPrimary: BinaryClassificationMetrics;
  durationMs: number;
}

export interface ValidationRunReport {
  generatedAt: string;
  config: ValidationRunConfig;
  durationMs: number;
  totalClubsObserved: number;
  totalUniquePlayersObserved: number;
  totalPredictions: number;
  totalExcludedActiveInjury: number;
  userClubWithFitnessCoachCount: number;
  institutionalSupportSummary: {
    userSeedSeasons: number;
    userWithFitnessCoach: number;
    userWithDoctor: number;
    userWithPhysio: number;
    userHealthParkLevelsSeen: number[];
    aiClubsObserved: number;
    aiWithFitnessCoach: number;
    aiWithDoctor: number;
    aiWithPhysio: number;
    aiCapacityBreakdown: Record<
      'Precária' | 'Básica' | 'Intermediária' | 'Estruturada' | 'Avançada',
      number
    >;
  };
  totalNewInjuries: number;
  injuryDistribution: {
    byFamily: Record<InjuryFamily, number>;
    byOrigin: Record<InjuryOrigin, number>;
    bySeverity: Record<InjurySeverity, number>;
    recurrences: number;
    withAbsence: number;
  };
  horizons: {
    H1: {
      medical: HorizonLensSummary;
      coach: HorizonLensSummary;
      divergence: DivergenceHorizonStat[];
    };
    H3: {
      medical: HorizonLensSummary;
      coach: HorizonLensSummary;
      divergence: DivergenceHorizonStat[];
    };
    H3_nonoverlap: {
      medical: HorizonLensSummary;
      coach: HorizonLensSummary;
      divergence: DivergenceHorizonStat[];
    };
  };
  seedSeasonSummaries: SeedSeasonSummary[];
  crossSeedVariability: {
    h1MedicalBaseRate: ReturnType<typeof computeMeanAndSd>;
    h1MedicalRecall: ReturnType<typeof computeMeanAndSd>;
    h1MedicalSpecificity: ReturnType<typeof computeMeanAndSd>;
    h1MedicalBalancedAcc: ReturnType<typeof computeMeanAndSd>;
    h3MedicalBaseRate: ReturnType<typeof computeMeanAndSd>;
    h3MedicalRecall: ReturnType<typeof computeMeanAndSd>;
    h3MedicalSpecificity: ReturnType<typeof computeMeanAndSd>;
    h3MedicalBalancedAcc: ReturnType<typeof computeMeanAndSd>;
  };
  notes: {
    internalScoreExported: false;
    brierScoreComputed: false;
    overlappingWindowNote: string;
  };
}

// ---------------------------------------------------------------------------
// Internal accumulator helpers
// ---------------------------------------------------------------------------

function positionGroupFor(pos: Player['position']): PredictionSnapshot['positionGroup'] {
  if (pos === 'GOL') return 'GOL';
  if (pos === 'ZAG' || pos === 'LD' || pos === 'LE') return 'DEF';
  if (pos === 'VOL' || pos === 'MC' || pos === 'MEI') return 'MEI';
  return 'ATA';
}

function ageGroupFor(age: number): '<=22' | '23-27' | '28-31' | '32+' {
  if (age <= 22) return '<=22';
  if (age <= 27) return '23-27';
  if (age <= 31) return '28-31';
  return '32+';
}

type StaffDescriptor = Pick<ClubEmployee, 'name' | 'rating' | 'trust' | 'specialty'>;

function extractUserMedicalStaffEmployees(staff: ClubEmployee[] | undefined): {
  fitnessCoach: ClubEmployee | null;
  doctor: ClubEmployee | null;
  physio: ClubEmployee | null;
} {
  if (!Array.isArray(staff)) {
    return { fitnessCoach: null, doctor: null, physio: null };
  }
  return {
    fitnessCoach:
      staff.find((e) => e.role === 'Preparador Físico' || e.id === 'staff_fitness') ?? null,
    doctor:
      staff.find((e) => e.role === 'Médico do Clube' || e.id === 'staff_doctor') ?? null,
    physio:
      staff.find((e) => e.role === 'Fisioterapeuta' || e.id === 'staff_physio') ?? null,
  };
}

/**
 * Maps canonical `MedicalStaffSupport` (from `resolveClubMedicalSupport`) to the
 * read-only staff descriptors accepted by `evaluatePlayerMedicalIntelligence`.
 * Does NOT duplicate formulas and does NOT invent persisted staff on AI clubs.
 */
function resolveStaffDescriptors(
  support: MedicalStaffSupport,
  userStaff: ClubEmployee[] | undefined,
): {
  fitnessCoach: StaffDescriptor | null;
  doctor: StaffDescriptor | null;
  physio: StaffDescriptor | null;
} {
  if (!support.isImplicitAIClub) {
    return extractUserMedicalStaffEmployees(userStaff);
  }
  return {
    fitnessCoach:
      support.fitnessCoachRating !== null
        ? {
            name: 'Preparador Físico (suporte implícito IA)',
            rating: support.fitnessCoachRating,
            trust: 60,
            specialty: 'Condicionamento',
          }
        : null,
    doctor:
      support.doctorRating !== null
        ? {
            name: 'Médico do Clube (suporte implícito IA)',
            rating: support.doctorRating,
            trust: 60,
            specialty: 'Medicina esportiva',
          }
        : null,
    physio:
      support.physioRating !== null
        ? {
            name: 'Fisioterapeuta (suporte implícito IA)',
            rating: support.physioRating,
            trust: 60,
            specialty: 'Fisioterapia',
          }
        : null,
  };
}

function toLensSnapshot(a: MedicalIntelligenceAssessment): LensSnapshot {
  const signalFamilies: Partial<Record<InjuryFamily, true>> = {};
  let hasWearSignal = false;
  let hasRecurrenceSignal = false;
  for (const s of a.suspectedSignals) {
    if (s.kind === 'wear') hasWearSignal = true;
    if (s.kind === 'recurrence_watch') hasRecurrenceSignal = true;
    if (s.family && (s.kind === 'family_vulnerability' || s.kind === 'recurrence_watch')) {
      signalFamilies[s.family] = true;
    }
  }
  const safeRisk = a.riskLevel === 'confirmado' ? 'alto' : a.riskLevel;
  const safeBand = a.conditionBand === 'lesionado' ? 'critica' : a.conditionBand;
  return {
    riskLevel: safeRisk,
    conditionBand: safeBand,
    confidence: a.confidence,
    recommendation: a.recommendation,
    signalFamilies,
    hasWearSignal,
    hasRecurrenceSignal,
  };
}

function matchesOperatingPoint(s: LensSnapshot, op: OperatingPointId): boolean {
  switch (op) {
    case 'risk_elevated_plus':
      return s.riskLevel === 'elevado' || s.riskLevel === 'alto';
    case 'risk_moderate_plus':
      return s.riskLevel === 'moderado' || s.riskLevel === 'elevado' || s.riskLevel === 'alto';
    case 'risk_high_only':
      return s.riskLevel === 'alto';
    case 'rec_restrict_plus':
      return (
        s.recommendation === 'restringir_carga' ||
        s.recommendation === 'preservar' ||
        s.recommendation === 'avaliacao_dm'
      );
  }
}

interface LensAccumulator {
  operatingPoints: Record<OperatingPointId, BinaryConfusion>;
  byFamilyAnyRisk: Record<InjuryFamily, BinaryConfusion>;
  byFamilySpecificSignal: Record<InjuryFamily, BinaryConfusion>;
  byOriginAnyRisk: Record<InjuryOrigin, BinaryConfusion>;
  bySeverityAnyRisk: Record<InjurySeverity, BinaryConfusion>;
  absenceOnlyAnyRisk: BinaryConfusion;
  byRiskBand: Record<Exclude<PerceivedRiskLevel, 'confirmado'>, { n: number; events: number }>;
  byConfidence: Record<AssessmentConfidence, BinaryConfusion>;
  byConditionBand: Record<Exclude<PerceivedConditionBand, 'lesionado'>, { n: number; events: number }>;
  byClubType: Record<'user_club' | 'ai_clubs', BinaryConfusion>;
  byAgeGroup: Record<'<=22' | '23-27' | '28-31' | '32+', BinaryConfusion>;
  byPositionGroup: Record<'GOL' | 'DEF' | 'MEI' | 'ATA', BinaryConfusion>;
}

function createLensAccumulator(): LensAccumulator {
  return {
    operatingPoints: {
      risk_elevated_plus: createEmptyConfusion(),
      risk_moderate_plus: createEmptyConfusion(),
      risk_high_only: createEmptyConfusion(),
      rec_restrict_plus: createEmptyConfusion(),
    },
    byFamilyAnyRisk: {
      muscular: createEmptyConfusion(),
      ligament_joint: createEmptyConfusion(),
      contusion: createEmptyConfusion(),
    },
    byFamilySpecificSignal: {
      muscular: createEmptyConfusion(),
      ligament_joint: createEmptyConfusion(),
      contusion: createEmptyConfusion(),
    },
    byOriginAnyRisk: {
      match: createEmptyConfusion(),
      training: createEmptyConfusion(),
    },
    bySeverityAnyRisk: {
      discomfort: createEmptyConfusion(),
      monitoring: createEmptyConfusion(),
      incapacitating: createEmptyConfusion(),
      long_term: createEmptyConfusion(),
    },
    absenceOnlyAnyRisk: createEmptyConfusion(),
    byRiskBand: {
      baixo: { n: 0, events: 0 },
      moderado: { n: 0, events: 0 },
      elevado: { n: 0, events: 0 },
      alto: { n: 0, events: 0 },
    },
    byConfidence: {
      baixa: createEmptyConfusion(),
      media: createEmptyConfusion(),
      alta: createEmptyConfusion(),
    },
    byConditionBand: {
      otima: { n: 0, events: 0 },
      adequada: { n: 0, events: 0 },
      desgaste_leve: { n: 0, events: 0 },
      sobrecarga: { n: 0, events: 0 },
      critica: { n: 0, events: 0 },
    },
    byClubType: {
      user_club: createEmptyConfusion(),
      ai_clubs: createEmptyConfusion(),
    },
    byAgeGroup: {
      '<=22': createEmptyConfusion(),
      '23-27': createEmptyConfusion(),
      '28-31': createEmptyConfusion(),
      '32+': createEmptyConfusion(),
    },
    byPositionGroup: {
      GOL: createEmptyConfusion(),
      DEF: createEmptyConfusion(),
      MEI: createEmptyConfusion(),
      ATA: createEmptyConfusion(),
    },
  };
}

function recordIntoLensAccumulator(
  acc: LensAccumulator,
  snap: PredictionSnapshot,
  lensSnap: LensSnapshot,
  eventsInHorizon: NewInjuryEvent[],
): void {
  const anyInjury = eventsInHorizon.length > 0;
  const primaryPred = matchesOperatingPoint(lensSnap, 'risk_elevated_plus');

  for (const op of Object.keys(acc.operatingPoints) as OperatingPointId[]) {
    recordConfusion(acc.operatingPoints[op], matchesOperatingPoint(lensSnap, op), anyInjury);
  }

  for (const fam of ALL_FAMILIES) {
    const actualFam = eventsInHorizon.some((e) => e.family === fam);
    recordConfusion(acc.byFamilyAnyRisk[fam], primaryPred, actualFam);
    recordConfusion(acc.byFamilySpecificSignal[fam], Boolean(lensSnap.signalFamilies[fam]), actualFam);
  }

  for (const orig of ALL_ORIGINS) {
    const actualOrig = eventsInHorizon.some((e) => e.origin === orig);
    recordConfusion(acc.byOriginAnyRisk[orig], primaryPred, actualOrig);
  }

  for (const sev of ALL_SEVERITIES) {
    const actualSev = eventsInHorizon.some((e) => e.severity === sev);
    recordConfusion(acc.bySeverityAnyRisk[sev], primaryPred, actualSev);
  }

  const actualAbsence = eventsInHorizon.some((e) => e.roundsMissed > 0);
  recordConfusion(acc.absenceOnlyAnyRisk, primaryPred, actualAbsence);

  acc.byRiskBand[lensSnap.riskLevel].n += 1;
  if (anyInjury) acc.byRiskBand[lensSnap.riskLevel].events += 1;

  recordConfusion(acc.byConfidence[lensSnap.confidence], primaryPred, anyInjury);

  acc.byConditionBand[lensSnap.conditionBand].n += 1;
  if (anyInjury) acc.byConditionBand[lensSnap.conditionBand].events += 1;

  recordConfusion(
    acc.byClubType[snap.isUserClub ? 'user_club' : 'ai_clubs'],
    primaryPred,
    anyInjury,
  );
  recordConfusion(acc.byAgeGroup[ageGroupFor(snap.age)], primaryPred, anyInjury);
  recordConfusion(acc.byPositionGroup[snap.positionGroup], primaryPred, anyInjury);
}

function finalizeLensAccumulator(
  horizon: HorizonId,
  lens: MedicalIntelligenceLens,
  acc: LensAccumulator,
): HorizonLensSummary {
  const opMetrics = {} as Record<OperatingPointId, BinaryClassificationMetrics>;
  for (const op of Object.keys(acc.operatingPoints) as OperatingPointId[]) {
    opMetrics[op] = computeBinaryMetrics(acc.operatingPoints[op]);
  }
  const byFamilyAnyRisk = {} as Record<InjuryFamily, BinaryClassificationMetrics>;
  const byFamilySpecificSignal = {} as Record<InjuryFamily, BinaryClassificationMetrics>;
  for (const fam of ALL_FAMILIES) {
    byFamilyAnyRisk[fam] = computeBinaryMetrics(acc.byFamilyAnyRisk[fam]);
    byFamilySpecificSignal[fam] = computeBinaryMetrics(acc.byFamilySpecificSignal[fam]);
  }
  const byOriginAnyRisk = {} as Record<InjuryOrigin, BinaryClassificationMetrics>;
  for (const orig of ALL_ORIGINS) {
    byOriginAnyRisk[orig] = computeBinaryMetrics(acc.byOriginAnyRisk[orig]);
  }
  const bySeverityAnyRisk = {} as Record<InjurySeverity, BinaryClassificationMetrics>;
  for (const sev of ALL_SEVERITIES) {
    bySeverityAnyRisk[sev] = computeBinaryMetrics(acc.bySeverityAnyRisk[sev]);
  }
  const byConfidence = {} as Record<AssessmentConfidence, BinaryClassificationMetrics>;
  for (const conf of ALL_CONFIDENCE_LEVELS) {
    byConfidence[conf] = computeBinaryMetrics(acc.byConfidence[conf]);
  }

  return {
    horizon,
    lens,
    operatingPoints: opMetrics,
    byFamilyAnyRisk,
    byFamilySpecificSignal,
    byOriginAnyRisk,
    bySeverityAnyRisk,
    absenceOnlyAnyRisk: computeBinaryMetrics(acc.absenceOnlyAnyRisk),
    byRiskBand: PREDICTED_RISK_BANDS.map((band) => {
      const b = acc.byRiskBand[band];
      const ci = wilsonCI(b.events, b.n);
      return { band, n: b.n, events: b.events, eventRate: ci?.point ?? null, eventRateCI: ci };
    }),
    byConfidence,
    byConditionBand: ALL_CONDITION_BANDS.map((band) => {
      const b = acc.byConditionBand[band];
      const ci = wilsonCI(b.events, b.n);
      return { band, n: b.n, events: b.events, eventRate: ci?.point ?? null, eventRateCI: ci };
    }),
    byClubType: {
      user_club: computeBinaryMetrics(acc.byClubType.user_club),
      ai_clubs: computeBinaryMetrics(acc.byClubType.ai_clubs),
    },
    byAgeGroup: {
      '<=22': computeBinaryMetrics(acc.byAgeGroup['<=22']),
      '23-27': computeBinaryMetrics(acc.byAgeGroup['23-27']),
      '28-31': computeBinaryMetrics(acc.byAgeGroup['28-31']),
      '32+': computeBinaryMetrics(acc.byAgeGroup['32+']),
    },
    byPositionGroup: {
      GOL: computeBinaryMetrics(acc.byPositionGroup.GOL),
      DEF: computeBinaryMetrics(acc.byPositionGroup.DEF),
      MEI: computeBinaryMetrics(acc.byPositionGroup.MEI),
      ATA: computeBinaryMetrics(acc.byPositionGroup.ATA),
    },
  };
}

interface HorizonAccumulator {
  medical: LensAccumulator;
  coach: LensAccumulator;
  divergence: Record<PredictionSnapshot['divergenceKind'], { n: number; events: number }>;
}

function createHorizonAccumulator(): HorizonAccumulator {
  return {
    medical: createLensAccumulator(),
    coach: createLensAccumulator(),
    divergence: {
      aligned: { n: 0, events: 0 },
      medical_more_cautious: { n: 0, events: 0 },
      coach_more_cautious: { n: 0, events: 0 },
      signal_only: { n: 0, events: 0 },
    },
  };
}

function finalizeHorizonAccumulator(horizon: HorizonId, acc: HorizonAccumulator) {
  return {
    medical: finalizeLensAccumulator(horizon, 'medical', acc.medical),
    coach: finalizeLensAccumulator(horizon, 'coach', acc.coach),
    divergence: (Object.keys(acc.divergence) as PredictionSnapshot['divergenceKind'][]).map(
      (kind) => {
        const d = acc.divergence[kind];
        const ci = wilsonCI(d.events, d.n);
        return { kind, n: d.n, events: d.events, eventRate: ci?.point ?? null, eventRateCI: ci };
      },
    ),
  };
}

// ---------------------------------------------------------------------------
// Core simulation & outcome extraction helpers
// ---------------------------------------------------------------------------

/**
 * Extracts strictly NEW injury events created during round `targetRound` of
 * season `targetSeason`, comparing pre-round history IDs against post-round
 * history & active injury records. Zero duplicate counting by injury ID.
 */
export function extractNewInjuriesForRound(
  beforePlayers: Record<string, Player>,
  afterPlayers: Record<string, Player>,
  targetSeason: number,
  targetRound: number,
  options?: { includeAdjacentNextRound?: boolean },
): NewInjuryEvent[] {
  const events: NewInjuryEvent[] = [];
  const acceptRound = (round: number): boolean =>
    round === targetRound ||
    (Boolean(options?.includeAdjacentNextRound) && round === targetRound + 1);

  for (const [playerId, after] of Object.entries(afterPlayers)) {
    const before = beforePlayers[playerId];
    if (!before || !after.clubId || after.squadLevel === 'youth') continue;

    const seenIds = new Set<string>();
    const prevHistory: InjuryHistoryEntry[] = Array.isArray(before.injuryHistory)
      ? before.injuryHistory
      : [];
    for (const h of prevHistory) {
      if (h?.id) seenIds.add(h.id);
    }
    if (before.activeInjury?.id) {
      seenIds.add(before.activeInjury.id);
    }

    const nextHistory: InjuryHistoryEntry[] = Array.isArray(after.injuryHistory)
      ? after.injuryHistory
      : [];
    for (const h of nextHistory) {
      if (
        h &&
        h.id &&
        !seenIds.has(h.id) &&
        h.season === targetSeason &&
        acceptRound(h.round)
      ) {
        seenIds.add(h.id);
        events.push({
          id: h.id,
          playerId,
          clubId: after.clubId,
          season: h.season,
          round: h.round,
          family: h.family,
          origin: h.origin ?? 'match',
          severity: h.severity,
          bodyArea: h.bodyArea,
          roundsMissed: h.roundsMissed,
          isRecurrence: Boolean(h.isRecurrence),
        });
      }
    }

    // Fallback check in case an active injury was attached without a history entry
    if (
      after.activeInjury &&
      after.activeInjury.id &&
      !seenIds.has(after.activeInjury.id) &&
      after.activeInjury.startedSeason === targetSeason &&
      acceptRound(after.activeInjury.startedRound)
    ) {
      seenIds.add(after.activeInjury.id);
      events.push({
        id: after.activeInjury.id,
        playerId,
        clubId: after.clubId,
        season: after.activeInjury.startedSeason,
        round: after.activeInjury.startedRound,
        family: after.activeInjury.family,
        origin: after.activeInjury.origin ?? 'match',
        severity: after.activeInjury.severity,
        bodyArea: after.activeInjury.bodyArea,
        roundsMissed: after.activeInjury.initialRounds,
        isRecurrence: Boolean(after.activeInjury.recurrenceOfInjuryId),
      });
    }
  }

  return events;
}

export function collectPreRoundSnapshots(
  state: GameState,
  seed: number,
  previousRoundMinutes: ReadonlyMap<string, number>,
  clubScope: 'all' | 'user',
): {
  snapshots: PredictionSnapshot[];
  excludedActiveInjuryCount: number;
  clubsEvaluated: Set<string>;
} {
  const snapshots: PredictionSnapshot[] = [];
  let excludedActiveInjuryCount = 0;
  const clubsEvaluated = new Set<string>();

  const season = state.season;
  const round = state.currentRound;
  const worldSeed = state.worldSeed ?? seed;
  const supportCache = new Map<string, MedicalStaffSupport>();
  const descriptorCache = new Map<string, ReturnType<typeof resolveStaffDescriptors>>();
  const aiCoachCache = new Map<string, ReturnType<typeof buildDeterministicOpponentCoach>>();

  for (const player of Object.values(state.players)) {
    if (!player.clubId || player.squadLevel === 'youth') continue;
    const club = state.clubs[player.clubId];
    if (!club) continue;
    if (clubScope === 'user' && player.clubId !== state.userClubId) continue;

    clubsEvaluated.add(club.id);

    // Strictly exclude players who already carry an active injury before round R
    if (player.activeInjury) {
      excludedActiveInjuryCount += 1;
      continue;
    }

    const isUserClub = club.id === state.userClubId;
    let coach;
    if (isUserClub) {
      coach = state.owner?.coach ?? null;
    } else {
      let cached = aiCoachCache.get(club.id);
      if (!cached) {
        cached = buildDeterministicOpponentCoach(club, season, worldSeed);
        aiCoachCache.set(club.id, cached);
      }
      coach = cached;
    }

    let support = supportCache.get(club.id);
    if (!support) {
      support = resolveClubMedicalSupport(state, club.id);
      supportCache.set(club.id, support);
    }
    let staffDescriptors = descriptorCache.get(club.id);
    if (!staffDescriptors) {
      staffDescriptors = resolveStaffDescriptors(support, state.owner?.staff);
      descriptorCache.set(club.id, staffDescriptors);
    }

    const recentMatchMinutes = previousRoundMinutes.get(player.id) ?? 0;

    const report = evaluatePlayerMedicalIntelligence({
      player,
      season,
      round,
      clubId: club.id,
      trainingLevel: support.trainingLevel,
      healthParkLevel: support.healthParkLevel,
      fitnessCoach: staffDescriptors.fitnessCoach,
      doctor: staffDescriptors.doctor,
      physio: staffDescriptors.physio,
      coach,
      recentMatchMinutes,
      worldSeed,
    });

    const medRiskOrd = RISK_ORDINAL[report.medicalAssessment.riskLevel];
    const coachRiskOrd = RISK_ORDINAL[report.coachAssessment.riskLevel];
    const medRecOrd = REC_ORDINAL[report.medicalAssessment.recommendation];
    const coachRecOrd = REC_ORDINAL[report.coachAssessment.recommendation];

    let divergenceKind: PredictionSnapshot['divergenceKind'] = 'aligned';
    if (report.divergence.hasDivergence) {
      if (medRiskOrd > coachRiskOrd || (medRiskOrd === coachRiskOrd && medRecOrd > coachRecOrd)) {
        divergenceKind = 'medical_more_cautious';
      } else if (
        coachRiskOrd > medRiskOrd ||
        (coachRiskOrd === medRiskOrd && coachRecOrd > medRecOrd)
      ) {
        divergenceKind = 'coach_more_cautious';
      } else {
        divergenceKind = 'signal_only';
      }
    }

    snapshots.push({
      seed,
      season,
      assessedRound: round,
      playerId: player.id,
      clubId: club.id,
      leagueId: club.leagueId,
      isUserClub,
      supportSource: support.isImplicitAIClub ? 'ai_implicit' : 'user_staff',
      hasFitnessCoach: support.fitnessCoachRating !== null,
      hasDoctor: support.doctorRating !== null,
      hasPhysio: support.physioRating !== null,
      fitnessCoachRating: support.fitnessCoachRating,
      doctorRating: support.doctorRating,
      physioRating: support.physioRating,
      trainingLevel: support.trainingLevel,
      healthParkLevel: support.healthParkLevel,
      age: player.age,
      positionGroup: positionGroupFor(player.position),
      recentMatchMinutes,
      medical: toLensSnapshot(report.medicalAssessment),
      coach: toLensSnapshot(report.coachAssessment),
      divergenceKind,
    });
  }

  return { snapshots, excludedActiveInjuryCount, clubsEvaluated };
}

function emptyCountMap<T extends string>(keys: readonly T[]): Record<T, number> {
  const out = {} as Record<T, number>;
  for (const k of keys) out[k] = 0;
  return out;
}

export function isNonOverlappingH3Round(round: number): boolean {
  return (round - 1) % 3 === 0;
}

// ---------------------------------------------------------------------------
// Main offline validation runner
// ---------------------------------------------------------------------------

export function runMedicalValidation(config: ValidationRunConfig): ValidationRunReport {
  const tStart = Date.now();
  const clubScope = config.clubScope ?? 'all';
  const userClubId = config.userClubId ?? 'flamengo';
  const maxRounds = Math.min(
    TOTAL_SEASON_ROUNDS,
    Math.max(1, config.maxRoundsPerSeason ?? TOTAL_SEASON_ROUNDS),
  );

  const globalH1 = createHorizonAccumulator();
  const globalH3 = createHorizonAccumulator();
  const globalH3NonOverlap = createHorizonAccumulator();

  const totalByFamily = emptyCountMap(ALL_FAMILIES);
  const totalByOrigin = emptyCountMap(ALL_ORIGINS);
  const totalBySeverity = emptyCountMap(ALL_SEVERITIES);
  let totalRecurrences = 0;
  let totalWithAbsence = 0;

  const allClubsSeen = new Set<string>();
  const allPlayersSeen = new Set<string>();
  let totalPredictions = 0;
  let totalExcludedActiveInjury = 0;
  let userClubWithFitnessCoachCount = 0;
  let userSeedSeasons = 0;
  let userWithDoctor = 0;
  let userWithPhysio = 0;
  const userHealthParkLevels = new Set<number>();
  const aiSupportSeen = new Set<string>();
  let aiWithFitnessCoach = 0;
  let aiWithDoctor = 0;
  let aiWithPhysio = 0;
  const aiCapacityBreakdown: ValidationRunReport['institutionalSupportSummary']['aiCapacityBreakdown'] = {
    Precária: 0,
    Básica: 0,
    Intermediária: 0,
    Estruturada: 0,
    Avançada: 0,
  };

  const seedSeasonSummaries: SeedSeasonSummary[] = [];

  for (const seed of config.seeds) {
    let state: GameState = createNewGameState(userClubId, undefined, { worldSeed: seed });

    for (let seasonIdx = 0; seasonIdx < config.seasonsPerSeed; seasonIdx++) {
      const seasonStartMs = Date.now();
      if (seasonIdx > 0) {
        state = startNextSeason(state);
      }
      const season = state.season;

      userSeedSeasons += 1;
      const userSupport = resolveClubMedicalSupport(state, state.userClubId);
      if (userSupport.fitnessCoachRating !== null) userClubWithFitnessCoachCount += 1;
      if (userSupport.doctorRating !== null) userWithDoctor += 1;
      if (userSupport.physioRating !== null) userWithPhysio += 1;
      userHealthParkLevels.add(userSupport.healthParkLevel);

      if (clubScope === 'all') {
        for (const club of Object.values(state.clubs)) {
          if (club.id === state.userClubId) continue;
          const aiKey = `${seed}:${season}:${club.id}`;
          if (aiSupportSeen.has(aiKey)) continue;
          aiSupportSeen.add(aiKey);
          const aiSupport = resolveClubMedicalSupport(state, club.id);
          if (aiSupport.fitnessCoachRating !== null) aiWithFitnessCoach += 1;
          if (aiSupport.doctorRating !== null) aiWithDoctor += 1;
          if (aiSupport.physioRating !== null) aiWithPhysio += 1;
          const cap = describeInstitutionalMedicalCapacity(aiSupport);
          aiCapacityBreakdown[cap.levelLabel] += 1;
        }
      }

      // Strictly past-round minutes map (0 before round 1)
      let prevRoundMinutes = new Map<string, number>();

      const seasonSnapshotsByRound = new Map<number, PredictionSnapshot[]>();
      const seasonInjuriesByPlayerRound = new Map<string, NewInjuryEvent[]>();
      const seasonByFamily = emptyCountMap(ALL_FAMILIES);
      const seasonByOrigin = emptyCountMap(ALL_ORIGINS);
      const seasonBySeverity = emptyCountMap(ALL_SEVERITIES);
      const seasonClubs = new Set<string>();
      const seasonPlayers = new Set<string>();
      let seasonPredictions = 0;
      let seasonExcluded = 0;
      let seasonTotalInjuries = 0;

      const sH1Med = createEmptyConfusion();
      const sH1Coach = createEmptyConfusion();
      const sH3Med = createEmptyConfusion();
      const sH3Coach = createEmptyConfusion();

      // Step 1-4: Advance round by round using the real seasonEngine
      for (let r = 1; r <= maxRounds; r++) {
        if (state.currentRound !== r) break;

        // Pre-round snapshot strictly BEFORE advancing round r
        const { snapshots, excludedActiveInjuryCount, clubsEvaluated } =
          collectPreRoundSnapshots(state, seed, prevRoundMinutes, clubScope);

        seasonSnapshotsByRound.set(r, snapshots);
        seasonExcluded += excludedActiveInjuryCount;
        totalExcludedActiveInjury += excludedActiveInjuryCount;
        seasonPredictions += snapshots.length;
        totalPredictions += snapshots.length;

        for (const cid of clubsEvaluated) {
          seasonClubs.add(cid);
          allClubsSeen.add(cid);
        }
        for (const snap of snapshots) {
          seasonPlayers.add(snap.playerId);
          allPlayersSeen.add(`${seed}:${snap.playerId}`);
        }

        // Capture pre-round players (shallow reference map of immutable Player objects)
        const beforePlayers = state.players;
        const beforeMinutes = new Map<string, number>();
        for (const [pid, p] of Object.entries(beforePlayers)) {
          if (p.clubId && p.squadLevel !== 'youth') {
            beforeMinutes.set(pid, p.seasonStats.minutes);
          }
        }

        // Advance REAL production round (matchSimulationEngine + injuryEngine + pro training)
        state = advanceRoundAndSimulateOthers(state);

        // Compute round-r match minutes strictly to feed into round r+1
        const thisRoundMinutes = new Map<string, number>();
        for (const [pid, mBefore] of beforeMinutes.entries()) {
          const pAfter = state.players[pid];
          if (!pAfter) continue;
          const delta = pAfter.seasonStats.minutes - mBefore;
          if (delta > 0) thisRoundMinutes.set(pid, delta);
        }
        prevRoundMinutes = thisRoundMinutes;

        // Extract brand-new injury events from round r transition
        // (includes post-round training injuries stamped with round = r + 1)
        const newEvents = extractNewInjuriesForRound(
          beforePlayers,
          state.players,
          season,
          r,
          { includeAdjacentNextRound: true },
        );
        for (const ev of newEvents) {
          if (clubScope === 'user' && ev.clubId !== state.userClubId) continue;
          seasonTotalInjuries += 1;
          seasonByFamily[ev.family] += 1;
          seasonByOrigin[ev.origin] += 1;
          seasonBySeverity[ev.severity] += 1;
          totalByFamily[ev.family] += 1;
          totalByOrigin[ev.origin] += 1;
          totalBySeverity[ev.severity] += 1;
          if (ev.isRecurrence) totalRecurrences += 1;
          if (ev.roundsMissed > 0) totalWithAbsence += 1;

          // Index by transition round `r` so pre-round snapshot `r` strictly precedes outcome
          const key = `${ev.playerId}:${r}`;
          const list = seasonInjuriesByPlayerRound.get(key);
          if (list) list.push(ev);
          else seasonInjuriesByPlayerRound.set(key, [ev]);
        }
      }

      // Step 5: Confront pre-round assessments with realized future events
      for (const [r, snaps] of seasonSnapshotsByRound.entries()) {
        const hasFullH3Window = r + 2 <= maxRounds;
        const isNonOverlapH3 = hasFullH3Window && isNonOverlappingH3Round(r);

        for (const snap of snaps) {
          const h1Events = seasonInjuriesByPlayerRound.get(`${snap.playerId}:${r}`) ?? [];
          recordIntoLensAccumulator(globalH1.medical, snap, snap.medical, h1Events);
          recordIntoLensAccumulator(globalH1.coach, snap, snap.coach, h1Events);
          globalH1.divergence[snap.divergenceKind].n += 1;
          if (h1Events.length > 0) globalH1.divergence[snap.divergenceKind].events += 1;

          recordConfusion(
            sH1Med,
            matchesOperatingPoint(snap.medical, 'risk_elevated_plus'),
            h1Events.length > 0,
          );
          recordConfusion(
            sH1Coach,
            matchesOperatingPoint(snap.coach, 'risk_elevated_plus'),
            h1Events.length > 0,
          );

          if (hasFullH3Window) {
            const h3Events: NewInjuryEvent[] = [
              ...(seasonInjuriesByPlayerRound.get(`${snap.playerId}:${r}`) ?? []),
              ...(seasonInjuriesByPlayerRound.get(`${snap.playerId}:${r + 1}`) ?? []),
              ...(seasonInjuriesByPlayerRound.get(`${snap.playerId}:${r + 2}`) ?? []),
            ];
            recordIntoLensAccumulator(globalH3.medical, snap, snap.medical, h3Events);
            recordIntoLensAccumulator(globalH3.coach, snap, snap.coach, h3Events);
            globalH3.divergence[snap.divergenceKind].n += 1;
            if (h3Events.length > 0) globalH3.divergence[snap.divergenceKind].events += 1;

            recordConfusion(
              sH3Med,
              matchesOperatingPoint(snap.medical, 'risk_elevated_plus'),
              h3Events.length > 0,
            );
            recordConfusion(
              sH3Coach,
              matchesOperatingPoint(snap.coach, 'risk_elevated_plus'),
              h3Events.length > 0,
            );

            if (isNonOverlapH3) {
              recordIntoLensAccumulator(
                globalH3NonOverlap.medical,
                snap,
                snap.medical,
                h3Events,
              );
              recordIntoLensAccumulator(
                globalH3NonOverlap.coach,
                snap,
                snap.coach,
                h3Events,
              );
              globalH3NonOverlap.divergence[snap.divergenceKind].n += 1;
              if (h3Events.length > 0) {
                globalH3NonOverlap.divergence[snap.divergenceKind].events += 1;
              }
            }
          }
        }
      }

      seedSeasonSummaries.push({
        seed,
        season,
        userClubId,
        clubsEvaluated: seasonClubs.size,
        uniquePlayersEvaluated: seasonPlayers.size,
        predictionsCount: seasonPredictions,
        excludedActiveInjuryCount: seasonExcluded,
        totalNewInjuries: seasonTotalInjuries,
        byFamily: seasonByFamily,
        byOrigin: seasonByOrigin,
        bySeverity: seasonBySeverity,
        h1MedicalPrimary: computeBinaryMetrics(sH1Med),
        h1CoachPrimary: computeBinaryMetrics(sH1Coach),
        h3MedicalPrimary: computeBinaryMetrics(sH3Med),
        h3CoachPrimary: computeBinaryMetrics(sH3Coach),
        durationMs: Date.now() - seasonStartMs,
      });
    }
  }

  // Cross-seed/season descriptive variability
  const pluck = (arr: (number | null)[]): number[] =>
    arr.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

  // Suppress unused import check while keeping mergeConfusions exported/available
  void (mergeConfusions as unknown);
  void (null as unknown as Fixture);

  return {
    generatedAt: new Date().toISOString(),
    config: { ...config, maxRoundsPerSeason: maxRounds, userClubId, clubScope },
    durationMs: Date.now() - tStart,
    totalClubsObserved: allClubsSeen.size,
    totalUniquePlayersObserved: allPlayersSeen.size,
    totalPredictions,
    totalExcludedActiveInjury,
    userClubWithFitnessCoachCount,
    institutionalSupportSummary: {
      userSeedSeasons,
      userWithFitnessCoach: userClubWithFitnessCoachCount,
      userWithDoctor,
      userWithPhysio,
      userHealthParkLevelsSeen: [...userHealthParkLevels].sort((a, b) => a - b),
      aiClubsObserved: aiSupportSeen.size,
      aiWithFitnessCoach,
      aiWithDoctor,
      aiWithPhysio,
      aiCapacityBreakdown,
    },
    totalNewInjuries:
      totalByFamily.muscular + totalByFamily.ligament_joint + totalByFamily.contusion,
    injuryDistribution: {
      byFamily: totalByFamily,
      byOrigin: totalByOrigin,
      bySeverity: totalBySeverity,
      recurrences: totalRecurrences,
      withAbsence: totalWithAbsence,
    },
    horizons: {
      H1: finalizeHorizonAccumulator('H1', globalH1),
      H3: finalizeHorizonAccumulator('H3', globalH3),
      H3_nonoverlap: finalizeHorizonAccumulator('H3_nonoverlap', globalH3NonOverlap),
    },
    seedSeasonSummaries,
    crossSeedVariability: {
      h1MedicalBaseRate: computeMeanAndSd(pluck(seedSeasonSummaries.map((s) => s.h1MedicalPrimary.baseRate))),
      h1MedicalRecall: computeMeanAndSd(pluck(seedSeasonSummaries.map((s) => s.h1MedicalPrimary.recall))),
      h1MedicalSpecificity: computeMeanAndSd(pluck(seedSeasonSummaries.map((s) => s.h1MedicalPrimary.specificity))),
      h1MedicalBalancedAcc: computeMeanAndSd(pluck(seedSeasonSummaries.map((s) => s.h1MedicalPrimary.balancedAccuracy))),
      h3MedicalBaseRate: computeMeanAndSd(pluck(seedSeasonSummaries.map((s) => s.h3MedicalPrimary.baseRate))),
      h3MedicalRecall: computeMeanAndSd(pluck(seedSeasonSummaries.map((s) => s.h3MedicalPrimary.recall))),
      h3MedicalSpecificity: computeMeanAndSd(pluck(seedSeasonSummaries.map((s) => s.h3MedicalPrimary.specificity))),
      h3MedicalBalancedAcc: computeMeanAndSd(pluck(seedSeasonSummaries.map((s) => s.h3MedicalPrimary.balancedAccuracy))),
    },
    notes: {
      internalScoreExported: false,
      brierScoreComputed: false,
      overlappingWindowNote:
        'Wilson 95% CIs assumem independência entre tentativas; em H1 e H3 sobrepostas há dependência longitudinal por jogador/clube. Use H3_nonoverlap e a variabilidade entre seeds/temporadas como referência conservadora.',
    },
  };
}

// ---------------------------------------------------------------------------
// Markdown report formatter
// ---------------------------------------------------------------------------

function metricsRow(label: string, m: BinaryClassificationMetrics): string {
  return `| ${label} | ${m.n} | ${m.positives} | ${formatPct(m.baseRate)} | ${m.predictedPositives} | ${formatPct(m.precision)} | ${formatPct(m.recall)} | ${formatPct(m.specificity)} | ${formatPct(m.fpr)} | ${formatPct(m.fnr)} | ${formatPct(m.balancedAccuracy)} | ${formatRatio(m.lift)} | ${m.sampleStatus} |`;
}

export function formatValidationReportMarkdown(report: ValidationRunReport): string {
  const lines: string[] = [];
  const header = `| Corte | N | Lesões | Taxa base | Alertas | Precision | Recall | Spec. | FPR | FNR | Bal. Acc | Lift | Amostra |`;
  const sep = `|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|`;

  lines.push(`# Validação Estatística — Inteligência Médica (${report.config.groupLabel.toUpperCase()})`);
  lines.push('');
  lines.push(`- **Seeds:** \`${report.config.seeds.join(', ')}\` (${report.config.seeds.length} seeds × ${report.config.seasonsPerSeed} temp., ${report.config.maxRoundsPerSeason} rodadas/temp.)`);
  lines.push(`- **Escopo de clubes:** \`${report.config.clubScope}\` (${report.totalClubsObserved} clubes, clube do usuário: \`${report.config.userClubId}\`)`);
  const sup = report.institutionalSupportSummary;
  lines.push(`- **Suporte médico (Etapa 7.6, via \`resolveClubMedicalSupport\`):** Usuário (${sup.userSeedSeasons} temp.-seed): PF ${sup.userWithFitnessCoach}, Médico ${sup.userWithDoctor}, Fisio ${sup.userWithPhysio}, Parque de Saúde níveis [${sup.userHealthParkLevelsSeen.join(', ')}] | Clubes IA implícitos (${sup.aiClubsObserved} clube-temp.-seed): PF ${sup.aiWithFitnessCoach}, Médico ${sup.aiWithDoctor}, Fisio ${sup.aiWithPhysio} (Avançada=${sup.aiCapacityBreakdown.Avançada}, Estruturada=${sup.aiCapacityBreakdown.Estruturada}, Intermediária=${sup.aiCapacityBreakdown.Intermediária}, Básica=${sup.aiCapacityBreakdown.Básica}, Precária=${sup.aiCapacityBreakdown.Precária})`);
  lines.push(`- **Amostra:** ${report.totalUniquePlayersObserved} jogadores-seed únicos | ${report.totalPredictions} previsões elegíveis | ${report.totalExcludedActiveInjury} exclusões por lesão ativa`);
  lines.push(`- **Lesões novas registradas:** ${report.totalNewInjuries} (Muscular: ${report.injuryDistribution.byFamily.muscular}, Articular/Lig.: ${report.injuryDistribution.byFamily.ligament_joint}, Contusão: ${report.injuryDistribution.byFamily.contusion}; Partida: ${report.injuryDistribution.byOrigin.match}, Treino: ${report.injuryDistribution.byOrigin.training}; Com ausência: ${report.injuryDistribution.withAbsence}, Recorrências: ${report.injuryDistribution.recurrences})`);
  lines.push(`- **Gravidade:** discomfort=${report.injuryDistribution.bySeverity.discomfort}, monitoring=${report.injuryDistribution.bySeverity.monitoring}, incapacitating=${report.injuryDistribution.bySeverity.incapacitating}, long_term=${report.injuryDistribution.bySeverity.long_term}`);
  lines.push(`- **Tempo de execução:** ${(report.durationMs / 1000).toFixed(2)}s`);
  lines.push('');
  lines.push(`> ${report.notes.overlappingWindowNote}`);
  lines.push(`> Nota: o score interno 0–100 não é exportado por \`medicalIntelligenceEngine.ts\`, portanto a validação avalia diretamente os níveis públicos (\`riskLevel\`, \`recommendation\`, \`confidence\`, \`suspectedSignals\`). Nenhum Brier Score foi calculado.`);
  lines.push('');

  for (const hKey of ['H1', 'H3', 'H3_nonoverlap'] as HorizonId[]) {
    const h = report.horizons[hKey];
    const hTitle =
      hKey === 'H1'
        ? 'Horizonte H1 — Próxima Rodada'
        : hKey === 'H3'
          ? 'Horizonte H3 — Próximas 3 Rodadas (janelas completas)'
          : 'Horizonte H3 Não-Sobreposto — Sensibilidade (R = 1, 4, 7, ...)';

    lines.push(`## ${hTitle}`);
    lines.push('');
    lines.push('### Pontos de operação pré-definidos (Médico vs. Treinador)');
    lines.push(header);
    lines.push(sep);
    for (const op of Object.keys(OPERATING_POINT_LABELS) as OperatingPointId[]) {
      lines.push(metricsRow(`DM · ${OPERATING_POINT_LABELS[op]}`, h.medical.operatingPoints[op]));
      lines.push(metricsRow(`Trein. · ${OPERATING_POINT_LABELS[op]}`, h.coach.operatingPoints[op]));
    }
    lines.push('');

    lines.push('### Taxa de lesão por faixa de risco (Médico vs. Treinador)');
    lines.push('| Lente | Faixa | N | Eventos | Taxa observada (IC Wilson 95%*) |');
    lines.push('|---|---|---:|---:|---|');
    for (const b of h.medical.byRiskBand) {
      lines.push(`| DM | ${b.band} | ${b.n} | ${b.events} | ${formatCI(b.eventRateCI)} |`);
    }
    for (const b of h.coach.byRiskBand) {
      lines.push(`| Trein. | ${b.band} | ${b.n} | ${b.events} | ${formatCI(b.eventRateCI)} |`);
    }
    lines.push('');

    lines.push('### Por família (alerta geral `elevado+` vs. sinal específico da família)');
    lines.push(header);
    lines.push(sep);
    for (const fam of ALL_FAMILIES) {
      lines.push(metricsRow(`DM · ${fam} (geral)`, h.medical.byFamilyAnyRisk[fam]));
      lines.push(metricsRow(`DM · ${fam} (sinal)`, h.medical.byFamilySpecificSignal[fam]));
      lines.push(metricsRow(`Trein. · ${fam} (geral)`, h.coach.byFamilyAnyRisk[fam]));
      lines.push(metricsRow(`Trein. · ${fam} (sinal)`, h.coach.byFamilySpecificSignal[fam]));
    }
    lines.push('');

    lines.push('### Por origem e ausência (alerta `elevado+`)');
    lines.push(header);
    lines.push(sep);
    for (const orig of ALL_ORIGINS) {
      lines.push(metricsRow(`DM · origem:${orig}`, h.medical.byOriginAnyRisk[orig]));
      lines.push(metricsRow(`Trein. · origem:${orig}`, h.coach.byOriginAnyRisk[orig]));
    }
    lines.push(metricsRow('DM · com ausência (>0r)', h.medical.absenceOnlyAnyRisk));
    lines.push(metricsRow('Trein. · com ausência (>0r)', h.coach.absenceOnlyAnyRisk));
    lines.push('');

    lines.push('### Por confiança, clube (DM) e divergência');
    lines.push(header);
    lines.push(sep);
    for (const conf of ALL_CONFIDENCE_LEVELS) {
      lines.push(metricsRow(`DM · conf:${conf}`, h.medical.byConfidence[conf]));
      lines.push(metricsRow(`Trein. · conf:${conf}`, h.coach.byConfidence[conf]));
    }
    lines.push(metricsRow('DM · clube do usuário', h.medical.byClubType.user_club));
    lines.push(metricsRow('DM · clubes de IA', h.medical.byClubType.ai_clubs));
    lines.push('');

    lines.push('| Divergência DM vs. Treinador | N | Eventos | Taxa observada (IC Wilson 95%*) |');
    lines.push('|---|---:|---:|---|');
    for (const d of h.divergence) {
      lines.push(`| ${d.kind} | ${d.n} | ${d.events} | ${formatCI(d.eventRateCI)} |`);
    }
    lines.push('');
  }

  lines.push('## Resumo por Seed e Temporada (primário `elevado+`)');
  lines.push('| Seed | Temp. | Jogadores | Previsões | Lesões | Match/Trein. | H1 DM Rec/Spec/BA | H3 DM Rec/Spec/BA | Tempo (s) |');
  lines.push('|---:|---:|---:|---:|---:|---|---|---|---:|');
  for (const s of report.seedSeasonSummaries) {
    lines.push(
      `| ${s.seed} | ${s.season} | ${s.uniquePlayersEvaluated} | ${s.predictionsCount} | ${s.totalNewInjuries} | ${s.byOrigin.match}/${s.byOrigin.training} | ${formatPct(s.h1MedicalPrimary.recall, 1)} / ${formatPct(s.h1MedicalPrimary.specificity, 1)} / ${formatPct(s.h1MedicalPrimary.balancedAccuracy, 1)} | ${formatPct(s.h3MedicalPrimary.recall, 1)} / ${formatPct(s.h3MedicalPrimary.specificity, 1)} / ${formatPct(s.h3MedicalPrimary.balancedAccuracy, 1)} | ${(s.durationMs / 1000).toFixed(1)} |`,
    );
  }
  lines.push('');

  return lines.join('\n');
}
