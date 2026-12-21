import type {
  ActivePlayerInjury,
  ClubEmployee,
  ClubStaffCoach,
  InjuryFamily,
  InjuryHistoryEntry,
  InjuryOrigin,
  InjurySeverity,
  Player,
} from '../types/game';
import {
  ensureCoachCompetencies,
  ensureCoachPersonalityTraits,
} from './coachDecisionInfrastructure';
import {
  computeClinicalMinimumRounds,
  computeClinicalRecoveryRate,
  computeRecurrenceMultiplier,
  ensurePlayerPhysicalProfile,
  ROUNDS_PER_SEASON_INDEX,
} from './injuryEngine';
import { createMatchRng, deriveMatchSeed } from './matchSeed';

// ---------------------------------------------------------------------------
// Public Types (read-only view-models; zero persisted state changes)
// ---------------------------------------------------------------------------

export type MedicalIntelligenceLens = 'medical' | 'coach';

export type PerceivedConditionBand =
  | 'otima'
  | 'adequada'
  | 'desgaste_leve'
  | 'sobrecarga'
  | 'critica'
  | 'lesionado';

export type PerceivedRiskLevel =
  | 'baixo'
  | 'moderado'
  | 'elevado'
  | 'alto'
  | 'confirmado';

export type AssessmentConfidence = 'baixa' | 'media' | 'alta';

export type MedicalSignalKind =
  | 'wear'
  | 'family_vulnerability'
  | 'recurrence_watch';

export type AdvisoryRecommendation =
  | 'liberado'
  | 'observar'
  | 'restringir_carga'
  | 'preservar'
  | 'avaliacao_dm'
  | 'tratamento_dm';

export interface MedicalSignal {
  kind: MedicalSignalKind;
  family?: InjuryFamily;
  label: string;
  certainty: AssessmentConfidence;
}

export interface EstimatedReturnWindow {
  minRounds: number;
  maxRounds: number;
  uncertainty: AssessmentConfidence;
  label: string;
}

export interface ConfirmedInjuryFact {
  isFact: true;
  family: InjuryFamily;
  severity: InjurySeverity;
  bodyArea: string;
  label: string;
  origin?: InjuryOrigin;
  unavailableForMatch: boolean;
  estimatedReturn: EstimatedReturnWindow | null;
}

export interface MedicalIntelligenceAssessment {
  lens: MedicalIntelligenceLens;
  assessedSeason: number;
  assessedRound: number;
  conditionBand: PerceivedConditionBand;
  riskLevel: PerceivedRiskLevel;
  confidence: AssessmentConfidence;
  suspectedSignals: MedicalSignal[];
  confirmedInjury: ConfirmedInjuryFact | null;
  recommendation: AdvisoryRecommendation;
  rationale: string;
  staffContextLabel: string;
  advisoryOnly: true;
}

export type DivergenceLevel = 'alinhada' | 'leve' | 'moderada' | 'significativa';

export interface MedicalAssessmentDivergence {
  hasDivergence: boolean;
  level: DivergenceLevel;
  riskGapSteps: number;
  recommendationDiffers: boolean;
  summary: string;
}

export interface PlayerMedicalIntelligenceReport {
  playerId: string;
  clubId: string;
  season: number;
  round: number;
  medicalAssessment: MedicalIntelligenceAssessment;
  coachAssessment: MedicalIntelligenceAssessment;
  divergence: MedicalAssessmentDivergence;
  advisoryOnly: true;
}

export interface MedicalIntelligenceInput {
  player: Player;
  season: number;
  round: number;
  clubId: string;
  /** Club training facility level (1-5). Defaults to 2 for legacy compatibility. */
  trainingLevel?: number;
  /** Town healthPark project level (0-5). Defaults to 0. */
  healthParkLevel?: number;
  /** Club's senior Preparador Físico employee, when hired. */
  fitnessCoach?: Pick<ClubEmployee, 'name' | 'rating' | 'trust' | 'specialty'> | null;
  /** Club's Médico do Clube employee, when hired. */
  doctor?: Pick<ClubEmployee, 'name' | 'rating' | 'trust' | 'specialty'> | null;
  /** Club's Fisioterapeuta employee, when hired. */
  physio?: Pick<ClubEmployee, 'name' | 'rating' | 'trust' | 'specialty'> | null;
  /** Club's head coach (partial safe for legacy saves without competencies/traits). */
  coach?: Partial<ClubStaffCoach> | null;
  /** Current-round match minutes (0-120). Do NOT pass cumulative season minutes. */
  recentMatchMinutes?: number;
  /** Optional rounds-per-season index for recurrence calculation. */
  roundsPerSeason?: number;
  /** Optional deterministic worldSeed namespace. */
  worldSeed?: number;
  /**
   * Guard against double perception noise during live matches.
   * When true, skips stochastic perception noise and returns a baseline read-only view.
   */
  isInMatchPerceivedContext?: boolean;
}

// ---------------------------------------------------------------------------
// Internal constants & pure helpers
// ---------------------------------------------------------------------------

const DEFAULT_WORLD_SEED = 2026;
const DEFAULT_TRAINING_LEVEL = 2;
const DEFAULT_FITNESS = 80;
const DEFAULT_AGE = 25;

const FAMILY_DEFAULT_AREAS: Record<InjuryFamily, string[]> = {
  muscular: ['posterior_coxa', 'panturrilha', 'adutor', 'quadriceps'],
  ligament_joint: ['joelho', 'tornozelo', 'ombro'],
  contusion: ['tornozelo', 'joelho', 'costela', 'coxa'],
};

const FAMILY_SUSPICION_LABELS: Record<InjuryFamily, string> = {
  muscular: 'Sinais de vulnerabilidade muscular',
  ligament_joint: 'Sinais de instabilidade articular ou ligamentar',
  contusion: 'Suspeita de menor resistência a impacto',
};

const FAMILY_RECURRENCE_LABELS: Record<InjuryFamily, string> = {
  muscular: 'Atenção a possível recorrência muscular',
  ligament_joint: 'Atenção a possível recorrência articular ou ligamentar',
  contusion: 'Atenção a impacto recente na mesma região',
};

const RISK_ORDINAL: Record<PerceivedRiskLevel, number> = {
  baixo: 0,
  moderado: 1,
  elevado: 2,
  alto: 3,
  confirmado: 4,
};

const RECOMMENDATION_ORDINAL: Record<AdvisoryRecommendation, number> = {
  liberado: 0,
  observar: 1,
  restringir_carga: 2,
  preservar: 3,
  avaliacao_dm: 4,
  tratamento_dm: 5,
};

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function toAbsoluteRound(
  season: number,
  round: number,
  roundsPerSeason: number = ROUNDS_PER_SEASON_INDEX,
): number {
  return Math.max(0, season - 1) * roundsPerSeason + Math.max(0, round);
}

function createLensRng(
  season: number,
  round: number,
  clubId: string,
  playerId: string,
  lens: MedicalIntelligenceLens,
  worldSeed: number,
): () => number {
  const safeSeason = Number.isFinite(season) ? Math.floor(season) : 1;
  const safeRound = Number.isFinite(round) ? Math.floor(round) : 1;
  const key = `med_intel:v1:${clubId || 'unknown'}:${playerId || 'unknown'}:${safeRound}:${lens}`;
  return createMatchRng(deriveMatchSeed(key, safeSeason, worldSeed));
}

function confidenceFromPrecision(precision: number): AssessmentConfidence {
  if (precision >= 0.72) return 'alta';
  if (precision >= 0.45) return 'media';
  return 'baixa';
}

function uncertaintyFromPrecision(precision: number): AssessmentConfidence {
  // High precision -> low uncertainty; low precision -> high uncertainty
  if (precision >= 0.72) return 'baixa';
  if (precision >= 0.45) return 'media';
  return 'alta';
}

function conditionBandFromFitness(
  perceivedFitness: number,
  hasUnavailableInjury: boolean,
): PerceivedConditionBand {
  if (hasUnavailableInjury) return 'lesionado';
  if (perceivedFitness >= 86) return 'otima';
  if (perceivedFitness >= 74) return 'adequada';
  if (perceivedFitness >= 62) return 'desgaste_leve';
  if (perceivedFitness >= 48) return 'sobrecarga';
  return 'critica';
}

function riskLevelFromScore(score: number): Exclude<PerceivedRiskLevel, 'confirmado'> {
  if (score >= 70) return 'alto';
  if (score >= 50) return 'elevado';
  if (score >= 30) return 'moderado';
  return 'baixo';
}

function nonlinearFitnessLoad(trueFitness: number): number {
  // Mirrors non-linear fatigue breakpoints in injuryEngine.ts
  // (evaluateMuscularInjury: 82/70/55; evaluateLigamentJointInjury: 78/65).
  if (trueFitness >= 88) return clamp((100 - trueFitness) * 0.5, 0, 6);
  if (trueFitness >= 82) return 6 + ((88 - trueFitness) / 6) * 9;
  if (trueFitness >= 70) return 15 + ((82 - trueFitness) / 12) * 27;
  if (trueFitness >= 55) return 42 + ((70 - trueFitness) / 15) * 36;
  return clamp(78 + ((55 - trueFitness) / 20) * 22, 78, 100);
}

// ---------------------------------------------------------------------------
// Internal ground-truth analysis (never exported or exposed numerically)
// ---------------------------------------------------------------------------

interface InternalFamilyRisk {
  family: InjuryFamily;
  vulnerabilityScore: number; // 0..100
  recurrenceMultiplier: number; // 1.0..2.3
}

interface InternalPhysicalSnapshot {
  trueFitness: number;
  recentMatchMinutes: number;
  fatigueStress: number;
  overallRiskScore: number; // 0..100
  dominantFamily: InjuryFamily;
  familyRisks: Record<InjuryFamily, InternalFamilyRisk>;
  hasRecurrenceRisk: boolean;
  highestRecurrenceFamily: InjuryFamily | null;
  activeInjury: ActivePlayerInjury | null;
  hasConfirmedInjury: boolean;
  isUnavailable: boolean;
}

function getCandidateAreasForFamily(
  history: InjuryHistoryEntry[] | undefined,
  family: InjuryFamily,
): string[] {
  const areas = new Set<string>(FAMILY_DEFAULT_AREAS[family]);
  if (Array.isArray(history)) {
    for (const entry of history) {
      if (entry && entry.family === family && typeof entry.bodyArea === 'string' && entry.bodyArea.trim()) {
        areas.add(entry.bodyArea);
      }
    }
  }
  return Array.from(areas);
}

function computeMaxRecurrenceForFamily(
  history: InjuryHistoryEntry[] | undefined,
  family: InjuryFamily,
  season: number,
  round: number,
  fitness: number,
  roundsPerSeason: number,
): number {
  if (!Array.isArray(history) || history.length === 0) return 1.0;
  let maxMult = 1.0;
  for (const area of getCandidateAreasForFamily(history, family)) {
    const { multiplier } = computeRecurrenceMultiplier(
      history,
      family,
      area,
      season,
      round,
      fitness,
      roundsPerSeason,
    );
    if (multiplier > maxMult) maxMult = multiplier;
  }
  return maxMult;
}

function analyzeInternalPhysicalSnapshot(
  input: MedicalIntelligenceInput,
): InternalPhysicalSnapshot {
  const { player, season, round } = input;
  const safeSeason = Number.isFinite(season) ? Math.floor(season) : 1;
  const safeRound = Number.isFinite(round) ? Math.floor(round) : 1;
  const roundsPerSeason =
    Number.isFinite(input.roundsPerSeason) && (input.roundsPerSeason as number) > 0
      ? (input.roundsPerSeason as number)
      : ROUNDS_PER_SEASON_INDEX;

  // Read-only call: ensurePlayerPhysicalProfile returns a new object and does not mutate player
  const profile = ensurePlayerPhysicalProfile({
    id: player.id,
    age: Number.isFinite(player.age) ? player.age : DEFAULT_AGE,
    position: player.position,
    specialTraits: player.specialTraits,
    physicalProfile: player.physicalProfile,
  });

  const trueFitness = Number.isFinite(player.fitness)
    ? clamp(player.fitness, 0, 100)
    : DEFAULT_FITNESS;
  const recentMatchMinutes = Number.isFinite(input.recentMatchMinutes)
    ? clamp(input.recentMatchMinutes as number, 0, 120)
    : 0;
  const age = Number.isFinite(player.age) ? clamp(player.age, 15, 45) : DEFAULT_AGE;
  // Reduced ageWear to avoid excessive double-counting (ensurePlayerPhysicalProfile
  // already penalizes injuryProneness above age 30 and muscleRecovery above age 31).
  const ageWear = age > 30 ? (age - 30) * 0.6 : 0;
  const strength =
    player.attributes && Number.isFinite(player.attributes.strength)
      ? clamp(player.attributes.strength, 0, 100)
      : 65;

  // Non-linear current-round exposure + low fitness (never confuses season total minutes with weekly load)
  const fatigueStress = clamp(
    nonlinearFitnessLoad(trueFitness) + Math.max(0, recentMatchMinutes - 45) * 0.22,
    0,
    100,
  );

  const history = Array.isArray(player.injuryHistory) ? player.injuryHistory : undefined;
  const muscRecMult = computeMaxRecurrenceForFamily(
    history,
    'muscular',
    safeSeason,
    safeRound,
    trueFitness,
    roundsPerSeason,
  );
  const jointRecMult = computeMaxRecurrenceForFamily(
    history,
    'ligament_joint',
    safeSeason,
    safeRound,
    trueFitness,
    roundsPerSeason,
  );
  const contRecMult = computeMaxRecurrenceForFamily(
    history,
    'contusion',
    safeSeason,
    safeRound,
    trueFitness,
    roundsPerSeason,
  );

  const muscRecBoost = (muscRecMult - 1.0) * 36;
  const jointRecBoost = (jointRecMult - 1.0) * 36;
  const contRecBoost = (contRecMult - 1.0) * 28;

  // All 4 hidden physicalProfile attributes are preserved; weights reflect real engine drivers:
  // - muscleRecovery acts sharply below 55 in match muscular injuries and smoothly in training
  const recoveryVuln =
    profile.muscleRecovery < 55
      ? 55 + ((55 - profile.muscleRecovery) / 30) * 45
      : ((100 - profile.muscleRecovery) / 45) * 55;
  const muscularScore = clamp(
    fatigueStress * 0.58 +
      recoveryVuln * 0.18 +
      profile.injuryProneness * 0.18 +
      muscRecBoost +
      ageWear * 0.35,
    0,
    100,
  );
  // - ligament/joint injuries in matches respond strongly to fatigue (<65: 1.55x) alongside jointStability
  const jointScore = clamp(
    fatigueStress * 0.42 +
      (100 - profile.jointStability) * 0.3 +
      profile.injuryProneness * 0.2 +
      jointRecBoost +
      ageWear * 0.25,
    0,
    100,
  );
  // - contact contusions in matches use attributes.strength (strengthShield); impactResistance acts in training
  const contusionScore = clamp(
    (100 - profile.impactResistance) * 0.34 +
      (100 - strength) * 0.22 +
      profile.injuryProneness * 0.18 +
      fatigueStress * 0.14 +
      contRecBoost,
    0,
    100,
  );

  const familyRisks: Record<InjuryFamily, InternalFamilyRisk> = {
    muscular: {
      family: 'muscular',
      vulnerabilityScore: muscularScore,
      recurrenceMultiplier: muscRecMult,
    },
    ligament_joint: {
      family: 'ligament_joint',
      vulnerabilityScore: jointScore,
      recurrenceMultiplier: jointRecMult,
    },
    contusion: {
      family: 'contusion',
      vulnerabilityScore: contusionScore,
      recurrenceMultiplier: contRecMult,
    },
  };

  const orderedFamilies = Object.values(familyRisks).sort(
    (a, b) => b.vulnerabilityScore - a.vulnerabilityScore,
  );
  const dominantFamily = orderedFamilies[0].family;
  const maxFamilyScore = orderedFamilies[0].vulnerabilityScore;

  const maxRecurrence = Math.max(muscRecMult, jointRecMult, contRecMult);
  let highestRecurrenceFamily: InjuryFamily | null = null;
  if (maxRecurrence > 1.05) {
    if (muscRecMult >= jointRecMult && muscRecMult >= contRecMult) {
      highestRecurrenceFamily = 'muscular';
    } else if (jointRecMult >= contRecMult) {
      highestRecurrenceFamily = 'ligament_joint';
    } else {
      highestRecurrenceFamily = 'contusion';
    }
  }

  // Goalkeepers suffer substantially fewer match injuries (gkMult = 0.32 in matches, 0.72 in training)
  const gkFactor = player.position === 'GOL' ? 0.62 : 1.0;

  const overallRiskScore = clamp(
    (fatigueStress * 0.62 +
      maxFamilyScore * 0.22 +
      profile.injuryProneness * 0.1 +
      (maxRecurrence - 1.0) * 16) *
      gkFactor,
    0,
    100,
  );

  const activeInjury =
    player.activeInjury && typeof player.activeInjury === 'object'
      ? player.activeInjury
      : null;
  const hasConfirmedInjury = activeInjury !== null;
  const isUnavailable = Boolean(
    activeInjury &&
      (activeInjury.unavailableForMatch || activeInjury.roundsRemaining > 0),
  );

  return {
    trueFitness,
    recentMatchMinutes,
    fatigueStress,
    overallRiskScore,
    dominantFamily,
    familyRisks,
    hasRecurrenceRisk: highestRecurrenceFamily !== null,
    highestRecurrenceFamily,
    activeInjury,
    hasConfirmedInjury,
    isUnavailable,
  };
}

// ---------------------------------------------------------------------------
// Confirmed active injury fact & return window estimation
// ---------------------------------------------------------------------------

function estimateExactClinicalRoundsToReturn(
  injury: ActivePlayerInjury,
  player: Player,
  season: number,
  round: number,
  trainingLevel: number,
  hasFitnessCoach: boolean,
  roundsPerSeason: number,
  support?: {
    fitnessCoachRating?: number | null;
    doctorRating?: number | null;
    physioRating?: number | null;
    healthParkLevel?: number;
  },
): number {
  const initialRemaining = Math.max(0, Math.round(injury.roundsRemaining));
  if (initialRemaining <= 0) return 0;

  const rate = computeClinicalRecoveryRate(
    player,
    injury.family,
    trainingLevel,
    hasFitnessCoach,
    support,
  );
  const initialRounds = Math.max(1, injury.initialRounds);
  const minElapsedRounds = computeClinicalMinimumRounds(initialRounds);
  const startAbs = toAbsoluteRound(
    injury.startedSeason,
    injury.startedRound,
    roundsPerSeason,
  );
  const currentAbs = toAbsoluteRound(season, round, roundsPerSeason);

  let rem = initialRemaining;
  let bank =
    typeof injury.recoveryProgress === 'number' &&
    Number.isFinite(injury.recoveryProgress)
      ? Math.max(0, injury.recoveryProgress)
      : 0;

  for (let step = 1; step <= 40; step++) {
    bank += rate;
    const dec = Math.min(2, Math.floor(bank));
    bank = Math.max(0, bank - dec);
    rem = Math.max(0, rem - dec);

    const elapsedAfterStep = Math.max(0, currentAbs + step - startAbs);
    if (rem === 0 && elapsedAfterStep < minElapsedRounds) {
      rem = 1;
      bank = Math.min(bank, 0.99);
    }
    if (rem === 0) return step;
  }
  return rem;
}

function buildConfirmedInjuryFact(
  injury: ActivePlayerInjury,
  input: MedicalIntelligenceInput,
  precision: number,
  rng: () => number,
  skipNoise: boolean,
): ConfirmedInjuryFact {
  const trainingLevel = Number.isFinite(input.trainingLevel)
    ? clamp(input.trainingLevel as number, 1, 5)
    : DEFAULT_TRAINING_LEVEL;
  const hasFitnessCoach = Boolean(input.fitnessCoach);
  const healthParkLevel = Number.isFinite(input.healthParkLevel)
    ? clamp(Math.round(input.healthParkLevel as number), 0, 5)
    : 0;
  const fitnessCoachRating =
    input.fitnessCoach && Number.isFinite(input.fitnessCoach.rating)
      ? clamp(input.fitnessCoach.rating, 50, 99)
      : null;
  const doctorRating =
    input.doctor && Number.isFinite(input.doctor.rating)
      ? clamp(input.doctor.rating, 50, 99)
      : null;
  const physioRating =
    input.physio && Number.isFinite(input.physio.rating)
      ? clamp(input.physio.rating, 50, 99)
      : null;
  const roundsPerSeason =
    Number.isFinite(input.roundsPerSeason) && (input.roundsPerSeason as number) > 0
      ? (input.roundsPerSeason as number)
      : ROUNDS_PER_SEASON_INDEX;

  const unavailableForMatch = Boolean(
    injury.unavailableForMatch || injury.roundsRemaining > 0,
  );

  let estimatedReturn: EstimatedReturnWindow | null = null;
  if (injury.roundsRemaining > 0) {
    const baselineRounds = estimateExactClinicalRoundsToReturn(
      injury,
      input.player,
      input.season,
      input.round,
      trainingLevel,
      hasFitnessCoach,
      roundsPerSeason,
      {
        fitnessCoachRating,
        doctorRating,
        physioRating,
        healthParkLevel,
      },
    );

    const uncertainty = uncertaintyFromPrecision(precision);
    const halfSpread =
      uncertainty === 'baixa'
        ? baselineRounds >= 5
          ? 1
          : 0
        : uncertainty === 'media'
          ? 1
          : baselineRounds >= 4
            ? 2
            : 1;

    // Imperfect estimation can slightly shift the estimated center when precision is low
    const centerBias = skipNoise
      ? 0
      : Math.round((rng() * 2 - 1) * (1 - precision) * 1.4);
    const center = Math.max(1, baselineRounds + centerBias);
    const minRounds = Math.max(1, center - halfSpread);
    const maxRounds = Math.max(minRounds, center + halfSpread);

    const label =
      minRounds === maxRounds
        ? `Retorno estimado em cerca de ${minRounds} ${minRounds === 1 ? 'rodada' : 'rodadas'}`
        : `Retorno estimado entre ${minRounds} e ${maxRounds} rodadas`;

    estimatedReturn = {
      minRounds,
      maxRounds,
      uncertainty,
      label,
    };
  }

  return {
    isFact: true,
    family: injury.family,
    severity: injury.severity,
    bodyArea: injury.bodyArea,
    label: injury.label,
    origin: injury.origin,
    unavailableForMatch,
    estimatedReturn,
  };
}

// ---------------------------------------------------------------------------
// Lens precision, coach normalization & recommendation builders
// ---------------------------------------------------------------------------

function resolveMedicalPrecision(input: MedicalIntelligenceInput): {
  precision: number;
  staffContextLabel: string;
} {
  const trainingLevel = Number.isFinite(input.trainingLevel)
    ? clamp(Math.round(input.trainingLevel as number), 1, 5)
    : DEFAULT_TRAINING_LEVEL;
  const healthParkLevel = Number.isFinite(input.healthParkLevel)
    ? clamp(Math.round(input.healthParkLevel as number), 0, 5)
    : 0;
  const fitnessRating =
    input.fitnessCoach && Number.isFinite(input.fitnessCoach.rating)
      ? clamp(input.fitnessCoach.rating, 50, 99)
      : null;
  const doctorRating =
    input.doctor && Number.isFinite(input.doctor.rating)
      ? clamp(input.doctor.rating, 50, 99)
      : null;
  const physioRating =
    input.physio && Number.isFinite(input.physio.rating)
      ? clamp(input.physio.rating, 50, 99)
      : null;

  const facilityScore = 0.16 + (trainingLevel - 1) * 0.065; // 0.16..0.42
  const healthParkBonus = healthParkLevel * 0.025; // 0.00..0.125
  const fitnessScore =
    fitnessRating !== null ? 0.1 + ((fitnessRating - 50) / 49) * 0.14 : 0; // 0.10..0.24
  const doctorScore =
    doctorRating !== null ? 0.12 + ((doctorRating - 50) / 49) * 0.18 : 0; // 0.12..0.30
  const physioScore =
    physioRating !== null ? 0.03 + ((physioRating - 50) / 49) * 0.05 : 0; // 0.03..0.08

  // Strictly capped below 1.0 so advisory evaluation is never infallible
  const precision = clamp(
    facilityScore + healthParkBonus + fitnessScore + doctorScore + physioScore,
    0.2,
    0.94,
  );

  const activeRoles: string[] = [];
  if (doctorRating !== null) activeRoles.push('médico');
  if (physioRating !== null) activeRoles.push('fisioterapeuta');
  if (fitnessRating !== null) activeRoles.push('preparador físico');

  let staffContextLabel: string;
  if (activeRoles.length === 0) {
    staffContextLabel = 'Avaliação básica (sem equipe de saúde dedicada)';
  } else if (activeRoles.length === 3 && precision >= 0.72) {
    staffContextLabel = 'Departamento médico completo e estrutura avançada';
  } else if (precision >= 0.65) {
    staffContextLabel = `Suporte de ${activeRoles.join(', ')} com boa estrutura`;
  } else if (precision >= 0.42) {
    staffContextLabel = `Suporte de ${activeRoles.join(', ')} em estrutura intermediária`;
  } else {
    staffContextLabel = `Suporte de ${activeRoles.join(', ')} com estrutura limitada`;
  }

  return { precision, staffContextLabel };
}

function resolveCoachLensProfile(
  coach: Partial<ClubStaffCoach> | null | undefined,
  clubId: string,
): {
  precision: number;
  riskAppetite: number;
  demandingness: number;
  staffContextLabel: string;
} {
  const baseCoach: ClubStaffCoach = {
    name:
      typeof coach?.name === 'string' && coach.name.trim()
        ? coach.name
        : `Treinador (${clubId || 'clube'})`,
    style: coach?.style ?? 'Equilibrado',
    rating: Number.isFinite(coach?.rating) ? (coach!.rating as number) : 68,
    preferredFormation: coach?.preferredFormation ?? '4-3-3',
    weeklyWage: Number.isFinite(coach?.weeklyWage) ? (coach!.weeklyWage as number) : 0,
    isInterim: Boolean(coach?.isInterim),
    competencies: coach?.competencies ? { ...coach.competencies } : undefined,
    personalityTraits: coach?.personalityTraits
      ? { ...coach.personalityTraits }
      : undefined,
  };

  // Non-mutating copy passed into infrastructure helpers
  const withComp = ensureCoachCompetencies(baseCoach);
  const full = ensureCoachPersonalityTraits(withComp);
  const comp = full.competencies!;
  const traits = full.personalityTraits!;

  const perceptionNorm = clamp((comp.perception - 40) / 59, 0, 1);
  const judgmentNorm = clamp((comp.judgment - 40) / 59, 0, 1);
  const precision = clamp(0.24 + perceptionNorm * 0.48 + judgmentNorm * 0.16, 0.22, 0.88);

  const staffContextLabel = full.isInterim
    ? 'Treinador interino'
    : 'Treinador principal';

  return {
    precision,
    riskAppetite: clamp(traits.riskAppetite, 1, 100),
    demandingness: clamp(traits.demandingness, 1, 100),
    staffContextLabel,
  };
}

function chooseRecommendation(params: {
  lens: MedicalIntelligenceLens;
  confirmedInjury: ConfirmedInjuryFact | null;
  riskLevel: PerceivedRiskLevel;
  signals: MedicalSignal[];
  riskAppetite?: number;
  demandingness?: number;
}): AdvisoryRecommendation {
  const { lens, confirmedInjury, riskLevel, signals, riskAppetite = 50, demandingness = 50 } = params;

  if (confirmedInjury) {
    if (confirmedInjury.unavailableForMatch) {
      return 'tratamento_dm';
    }
    // Confirmed discomfort (roundsRemaining === 0)
    if (lens === 'medical') {
      return 'restringir_carga';
    }
    return riskAppetite >= 70 && demandingness >= 65 ? 'observar' : 'restringir_carga';
  }

  if (lens === 'medical') {
    if (riskLevel === 'alto') return 'avaliacao_dm';
    if (riskLevel === 'elevado') return 'preservar';
    if (riskLevel === 'moderado') return 'restringir_carga';
    return signals.length > 0 ? 'observar' : 'liberado';
  }

  // Coach lens: personality shapes caution vs push tolerance
  const pushesHard = riskAppetite >= 66 || demandingness >= 68;
  const cautious = riskAppetite <= 36 && demandingness <= 55;

  if (riskLevel === 'alto') {
    return pushesHard ? 'restringir_carga' : 'preservar';
  }
  if (riskLevel === 'elevado') {
    if (pushesHard) return 'restringir_carga';
    return 'preservar';
  }
  if (riskLevel === 'moderado') {
    if (cautious) return 'preservar';
    if (pushesHard) return 'observar';
    return 'restringir_carga';
  }
  return cautious && signals.length > 0 ? 'restringir_carga' : signals.length > 0 ? 'observar' : 'liberado';
}

function buildRationale(params: {
  lens: MedicalIntelligenceLens;
  confirmedInjury: ConfirmedInjuryFact | null;
  conditionBand: PerceivedConditionBand;
  riskLevel: PerceivedRiskLevel;
  confidence: AssessmentConfidence;
  signals: MedicalSignal[];
  recommendation: AdvisoryRecommendation;
}): string {
  const actor = params.lens === 'medical' ? 'Avaliação médica' : 'Percepção do treinador';

  if (params.confirmedInjury) {
    const returnText = params.confirmedInjury.estimatedReturn
      ? ` ${params.confirmedInjury.estimatedReturn.label}.`
      : ' Jogador segue em monitoramento de desconforto confirmado.';
    return `${actor}: lesão confirmada (${params.confirmedInjury.label}).${returnText}`;
  }

  const primarySignal = params.signals[0];
  if (params.riskLevel === 'baixo' && !primarySignal) {
    return `${actor}: condição ${formatCondition(params.conditionBand)} e risco estimado baixo (confiança ${params.confidence}).`;
  }

  const signalPart = primarySignal ? ` Destaque: ${primarySignal.label.toLowerCase()}.` : '';
  return `${actor}: condição ${formatCondition(params.conditionBand)}, risco ${params.riskLevel} (confiança ${params.confidence}).${signalPart} Recomendação: ${formatRecommendation(params.recommendation)}.`;
}

function formatCondition(band: PerceivedConditionBand): string {
  switch (band) {
    case 'otima':
      return 'ótima';
    case 'adequada':
      return 'adequada';
    case 'desgaste_leve':
      return 'de desgaste leve';
    case 'sobrecarga':
      return 'de sobrecarga';
    case 'critica':
      return 'crítica';
    case 'lesionado':
      return 'de lesão confirmada';
  }
}

function formatRecommendation(rec: AdvisoryRecommendation): string {
  switch (rec) {
    case 'liberado':
      return 'liberado';
    case 'observar':
      return 'observar evolução';
    case 'restringir_carga':
      return 'restringir carga';
    case 'preservar':
      return 'preservar';
    case 'avaliacao_dm':
      return 'avaliação aprofundada do DM';
    case 'tratamento_dm':
      return 'manter em tratamento';
  }
}

// ---------------------------------------------------------------------------
// Core lens evaluator
// ---------------------------------------------------------------------------

function buildLensAssessment(
  input: MedicalIntelligenceInput,
  snapshot: InternalPhysicalSnapshot,
  lens: MedicalIntelligenceLens,
): MedicalIntelligenceAssessment {
  const safeSeason = Number.isFinite(input.season) ? Math.floor(input.season) : 1;
  const safeRound = Number.isFinite(input.round) ? Math.floor(input.round) : 1;
  const worldSeed = Number.isFinite(input.worldSeed)
    ? (input.worldSeed as number)
    : DEFAULT_WORLD_SEED;
  const skipNoise = Boolean(input.isInMatchPerceivedContext);

  const rng = createLensRng(safeSeason, safeRound, input.clubId, input.player.id, lens, worldSeed);

  let precision: number;
  let staffContextLabel: string;
  let personalityBias = 0;
  let riskAppetite = 50;
  let demandingness = 50;

  if (lens === 'medical') {
    const resolved = resolveMedicalPrecision(input);
    precision = resolved.precision;
    staffContextLabel = resolved.staffContextLabel;
  } else {
    const resolved = resolveCoachLensProfile(input.coach, input.clubId);
    precision = resolved.precision;
    staffContextLabel = resolved.staffContextLabel;
    riskAppetite = resolved.riskAppetite;
    demandingness = resolved.demandingness;
    // Risk-seeking / demanding coaches slightly under-read subtle wear; cautious coaches slightly over-read
    personalityBias = clamp(
      ((50 - riskAppetite) / 50) * 9 + ((50 - demandingness) / 50) * 7,
      -16,
      16,
    );
  }

  const confidence = confidenceFromPrecision(precision);

  // Confirmed active injuries remain objective facts, never downgraded to suspicions
  const confirmedInjury = snapshot.activeInjury
    ? buildConfirmedInjuryFact(snapshot.activeInjury, input, precision, rng, skipNoise)
    : null;

  if (confirmedInjury) {
    const conditionBand: PerceivedConditionBand = confirmedInjury.unavailableForMatch
      ? 'lesionado'
      : conditionBandFromFitness(snapshot.trueFitness, false);
    const recommendation = chooseRecommendation({
      lens,
      confirmedInjury,
      riskLevel: 'confirmado',
      signals: [],
      riskAppetite,
      demandingness,
    });
    const rationale = buildRationale({
      lens,
      confirmedInjury,
      conditionBand,
      riskLevel: 'confirmado',
      confidence,
      signals: [],
      recommendation,
    });

    return {
      lens,
      assessedSeason: safeSeason,
      assessedRound: safeRound,
      conditionBand,
      riskLevel: 'confirmado',
      confidence,
      suspectedSignals: [],
      confirmedInjury,
      recommendation,
      rationale,
      staffContextLabel,
      advisoryOnly: true,
    };
  }

  // Consume deterministic draws for centered bell-shaped perception noise.
  // Replaces the previous artificial binary FP/FN score jump that inverted
  // ordering at low precision (Etapa 7.3D.2/7.3D.3).
  const fitnessNoiseRollA = rng();
  const fitnessNoiseRollB = rng();
  const riskNoiseRollA = rng();
  const riskNoiseRollB = rng();
  const falseAlarmSignalRoll = rng();
  const signalPickRoll = rng();
  const familyDetectRoll = rng();
  const recurrenceDetectRoll = rng();

  const fitnessHalfWidth = skipNoise ? 0 : (1 - precision) * 14;
  const riskHalfWidth = skipNoise ? 0 : (1 - precision) * 24;

  const perceivedFitness = clamp(
    snapshot.trueFitness +
      (fitnessNoiseRollA + fitnessNoiseRollB - 1) * fitnessHalfWidth +
      personalityBias * 0.25,
    0,
    100,
  );
  const perceivedRiskScore = clamp(
    snapshot.overallRiskScore +
      (riskNoiseRollA + riskNoiseRollB - 1) * riskHalfWidth +
      personalityBias,
    0,
    100,
  );

  // Subtle organic signal uncertainty (never hijacks perceivedRiskScore across bands)
  const isTrueLowRisk = snapshot.overallRiskScore < 28;
  const subtleFalseAlarmProb =
    lens === 'medical'
      ? clamp((1 - precision) * 0.2, 0.01, 0.16)
      : clamp((1 - precision) * 0.22 + (riskAppetite < 35 ? 0.06 : 0), 0.02, 0.22);

  const suspectedSignals: MedicalSignal[] = [];

  // Check wear signal
  if (snapshot.fatigueStress >= 24 || perceivedFitness < 66) {
    suspectedSignals.push({
      kind: 'wear',
      label: 'Sinais de desgaste físico acumulado',
      certainty: confidence,
    });
  }

  // Check dominant family vulnerability signal (coach detects hidden structural risk less reliably)
  const domRisk = snapshot.familyRisks[snapshot.dominantFamily];
  const familyThreshold = lens === 'medical' ? 32 : 40;
  const familyDetectProb = skipNoise
    ? 1
    : clamp(
        lens === 'medical' ? 0.42 + precision * 0.56 : 0.28 + precision * 0.52,
        0.25,
        0.98,
      );
  if (
    domRisk.vulnerabilityScore >= familyThreshold &&
    familyDetectRoll < familyDetectProb
  ) {
    suspectedSignals.push({
      kind: 'family_vulnerability',
      family: domRisk.family,
      label: FAMILY_SUSPICION_LABELS[domRisk.family],
      certainty: confidence,
    });
  }

  // Check recurrence watch signal
  if (snapshot.hasRecurrenceRisk && snapshot.highestRecurrenceFamily) {
    const recDetectProb = skipNoise
      ? 1
      : clamp(
          lens === 'medical' ? 0.5 + precision * 0.48 : 0.32 + precision * 0.48,
          0.3,
          0.98,
        );
    if (recurrenceDetectRoll < recDetectProb) {
      suspectedSignals.push({
        kind: 'recurrence_watch',
        family: snapshot.highestRecurrenceFamily,
        label: FAMILY_RECURRENCE_LABELS[snapshot.highestRecurrenceFamily],
        certainty: confidence,
      });
    }
  }

  // Low-certainty spurious observation signal on healthy players when precision is low
  // (preserves organic imperfect observation without artificially spiking riskLevel)
  if (!skipNoise && isTrueLowRisk && falseAlarmSignalRoll < subtleFalseAlarmProb) {
    const spuriousKind: MedicalSignal =
      signalPickRoll < 0.45
        ? {
            kind: 'wear',
            label: 'Sinais aparentes de desgaste físico',
            certainty: confidence === 'alta' ? 'media' : 'baixa',
          }
        : signalPickRoll < 0.78
          ? {
              kind: 'family_vulnerability',
              family: 'muscular',
              label: FAMILY_SUSPICION_LABELS.muscular,
              certainty: confidence === 'alta' ? 'media' : 'baixa',
            }
          : {
              kind: 'family_vulnerability',
              family: 'ligament_joint',
              label: FAMILY_SUSPICION_LABELS.ligament_joint,
              certainty: confidence === 'alta' ? 'media' : 'baixa',
            };
    if (
      !suspectedSignals.some(
        (s) => s.kind === spuriousKind.kind && s.family === spuriousKind.family,
      )
    ) {
      suspectedSignals.push(spuriousKind);
    }
  }

  const conditionBand = conditionBandFromFitness(perceivedFitness, false);
  const riskLevel = riskLevelFromScore(perceivedRiskScore);
  const recommendation = chooseRecommendation({
    lens,
    confirmedInjury: null,
    riskLevel,
    signals: suspectedSignals,
    riskAppetite,
    demandingness,
  });
  const rationale = buildRationale({
    lens,
    confirmedInjury: null,
    conditionBand,
    riskLevel,
    confidence,
    signals: suspectedSignals,
    recommendation,
  });

  return {
    lens,
    assessedSeason: safeSeason,
    assessedRound: safeRound,
    conditionBand,
    riskLevel,
    confidence,
    suspectedSignals,
    confirmedInjury: null,
    recommendation,
    rationale,
    staffContextLabel,
    advisoryOnly: true,
  };
}

// ---------------------------------------------------------------------------
// Divergence comparison
// ---------------------------------------------------------------------------

function computeDivergence(
  medical: MedicalIntelligenceAssessment,
  coach: MedicalIntelligenceAssessment,
): MedicalAssessmentDivergence {
  const medRiskOrd = RISK_ORDINAL[medical.riskLevel];
  const coachRiskOrd = RISK_ORDINAL[coach.riskLevel];
  const riskGapSteps = Math.abs(medRiskOrd - coachRiskOrd);
  const recommendationDiffers = medical.recommendation !== coach.recommendation;

  const medSignalKeys = new Set(
    medical.suspectedSignals.map((s) => `${s.kind}:${s.family ?? 'none'}`),
  );
  const coachSignalKeys = new Set(
    coach.suspectedSignals.map((s) => `${s.kind}:${s.family ?? 'none'}`),
  );
  const signalSetDiffers =
    medSignalKeys.size !== coachSignalKeys.size ||
    Array.from(medSignalKeys).some((k) => !coachSignalKeys.has(k));

  const hasDivergence =
    riskGapSteps > 0 || recommendationDiffers || signalSetDiffers;

  const recGap = Math.abs(
    RECOMMENDATION_ORDINAL[medical.recommendation] -
      RECOMMENDATION_ORDINAL[coach.recommendation],
  );

  let level: DivergenceLevel = 'alinhada';
  if (riskGapSteps >= 2 || recGap >= 2) {
    level = 'significativa';
  } else if (riskGapSteps === 1 || recommendationDiffers) {
    level = 'moderada';
  } else if (signalSetDiffers) {
    level = 'leve';
  }

  let summary: string;
  if (!hasDivergence) {
    summary = 'Avaliação médica e percepção do treinador alinhadas.';
  } else if (medRiskOrd > coachRiskOrd || RECOMMENDATION_ORDINAL[medical.recommendation] > RECOMMENDATION_ORDINAL[coach.recommendation]) {
    summary = 'Avaliação médica mais cautelosa do que a percepção do treinador.';
  } else if (coachRiskOrd > medRiskOrd || RECOMMENDATION_ORDINAL[coach.recommendation] > RECOMMENDATION_ORDINAL[medical.recommendation]) {
    summary = 'Treinador demonstra maior preocupação física do que a avaliação médica.';
  } else {
    summary = 'Concordância no nível de risco, mas com leitura distinta dos sinais.';
  }

  return {
    hasDivergence,
    level,
    riskGapSteps,
    recommendationDiffers,
    summary,
  };
}

// ---------------------------------------------------------------------------
// Public API (pure read-only functions; zero mutation, zero persistent cache)
// ---------------------------------------------------------------------------

/**
 * Produces only the medical / fitness-staff assessment (`medicalAssessment`)
 * for a player in a given season and round.
 */
export function evaluateMedicalAssessment(
  input: MedicalIntelligenceInput,
): MedicalIntelligenceAssessment {
  const snapshot = analyzeInternalPhysicalSnapshot(input);
  return buildLensAssessment(input, snapshot, 'medical');
}

/**
 * Produces only the head coach's perception assessment (`coachAssessment`)
 * for a player in a given season and round.
 */
export function evaluateCoachAssessment(
  input: MedicalIntelligenceInput,
): MedicalIntelligenceAssessment {
  const snapshot = analyzeInternalPhysicalSnapshot(input);
  return buildLensAssessment(input, snapshot, 'coach');
}

/**
 * Evaluates both independent lenses (`medicalAssessment` and `coachAssessment`)
 * and summarizes any divergence between them. Pure and deterministic by
 * (worldSeed, season, round, clubId, playerId, lens).
 */
export function evaluatePlayerMedicalIntelligence(
  input: MedicalIntelligenceInput,
): PlayerMedicalIntelligenceReport {
  const safeSeason = Number.isFinite(input.season) ? Math.floor(input.season) : 1;
  const safeRound = Number.isFinite(input.round) ? Math.floor(input.round) : 1;
  const snapshot = analyzeInternalPhysicalSnapshot(input);
  const medicalAssessment = buildLensAssessment(input, snapshot, 'medical');
  const coachAssessment = buildLensAssessment(input, snapshot, 'coach');
  const divergence = computeDivergence(medicalAssessment, coachAssessment);

  return {
    playerId: input.player.id,
    clubId: input.clubId,
    season: safeSeason,
    round: safeRound,
    medicalAssessment,
    coachAssessment,
    divergence,
    advisoryOnly: true,
  };
}
