/**
 * Long-term read-only statistical medical audit runner (Etapa 7.8A).
 *
 * Strictly read-only over production engines — does NOT modify any engine
 * code, injury probabilities, lineup/substitution rules, saves, or RNG streams.
 *
 * Reuses canonical production APIs:
 * - `createNewGameState`, `advanceRoundAndSimulateOthers`, `startNextSeason`
 * - `resolveClubMedicalSupport`, `describeInstitutionalMedicalCapacity`
 * - `computeWeeklyStaffPayroll`
 * - `assessPlayerReturnToPlay`
 * - `extractRecentLoadExposureFromFixtures`, `assessPlayerPhysicalLoad`
 * - `extractNewInjuriesForRound` (from `medicalValidationHarness.ts`)
 *
 * Methodological safeguards:
 * - Never classifies AI clubs as having zero medical support.
 * - Never duplicates medical support formulas.
 * - Never computes Brier Score or treats ordinal medical scores as probabilities.
 * - Controls exposure strictly by real match minutes played.
 * - Flags strata with small sample sizes explicitly (`n < 30` or `events < 10`).
 * - Notes longitudinal dependence on all CIs across repeated player/round measures.
 */

import type {
  Fixture,
  GameState,
  InjuryFamily,
  InjuryHistoryEntry,
  InjuryOrigin,
  InjurySeverity,
  ReturnManagementPerception,
} from '../../types/game';
import {
  ROUNDS_PER_SEASON_INDEX,
  describeInstitutionalMedicalCapacity,
  resolveClubMedicalSupport,
  type InstitutionalMedicalCapacitySummary,
  type MedicalStaffSupport,
} from '../injuryEngine';
import {
  assessPlayerPhysicalLoad,
  extractRecentLoadExposureFromFixtures,
  type PhysicalLoadLevel,
} from '../physicalLoadEngine';
import {
  assessPlayerReturnToPlay,
  type SportClearanceStatus,
} from '../returnToPlayEngine';
import {
  TOTAL_SEASON_ROUNDS,
  advanceRoundAndSimulateOthers,
  createNewGameState,
  startNextSeason,
} from '../seasonEngine';
import { computeWeeklyStaffPayroll } from '../staffMarketEngine';
import {
  ALL_FAMILIES,
  ALL_ORIGINS,
  ALL_SEVERITIES,
  extractNewInjuriesForRound,
  type NewInjuryEvent,
} from './medicalValidationHarness';
import { formatCI, formatPct, wilsonCI, type WilsonCI } from './medicalValidationMetrics';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SampleFlag = 'ok' | 'baixa_amostra' | 'muito_baixa';

export interface AuditScenario {
  userClubId: string;
  seeds: readonly number[];
  seasonsPerSeed: number;
  maxRoundsPerSeason?: number;
}

export interface AuditConfig {
  label: string;
  scenarios: readonly AuditScenario[];
  /** Include all clubs from each simulated world (default: true). */
  includeAIClubs?: boolean;
}

export interface DistributionSummary {
  n: number;
  mean: number | null;
  median: number | null;
  p90: number | null;
  min: number | null;
  max: number | null;
  sd: number | null;
}

export interface RatePer1000CI {
  ratePer1000: number | null;
  low: number | null;
  high: number | null;
}

export interface ExposureStratumStats {
  key: string;
  clubSeasons: number;
  playerSeasons: number;
  minutesExposed: number;
  injuries: number;
  matchInjuries: number;
  trainingInjuries: number;
  recurrences: number;
  withAbsence: number;
  byFamily: Record<InjuryFamily, number>;
  bySeverity: Record<InjurySeverity, number>;
  injuriesPerPlayerSeason: number | null;
  injuriesPer1000Min: number | null;
  injuriesPer1000MinCI: RatePer1000CI;
  matchInjuriesPer1000Min: number | null;
  matchInjuriesPer1000MinCI: RatePer1000CI;
  recurrenceRate: WilsonCI | null;
  recoveryRounds: DistributionSummary;
  sampleFlag: SampleFlag;
}

export interface RecurrenceAreaStat {
  family: InjuryFamily;
  bodyArea: string;
  total: number;
  recurrences: number;
  rateCI: WilsonCI | null;
  sampleFlag: SampleFlag;
}

export interface SubstitutionBreakdown {
  totalExecutedSubs: number;
  preventiveMedicalSubs: number;
  preventiveFitnessSubs: number;
  preventiveYellowSubs: number;
  tacticalOrOtherSubs: number;
  injuryForcedSubs: number;
  earlyFrictionSubs: number;
  fixturesWithCoachMemory: number;
  totalFixtureTeamSlots: number;
  sampleFlag: SampleFlag;
}

export interface GradualReturnSlice {
  appearances: number;
  minutes: DistributionSummary;
  recommendedMinutes: DistributionSummary;
  exceededRecommendedMaxMinutes: number;
  exceededRecommendedRateCI: WilsonCI | null;
  sampleFlag: SampleFlag;
}

export interface GradualReturnStats {
  totalClearancesTracked: number;
  totalFullClearancesReached: number;
  clinicalToFullRounds: DistributionSummary;
  reconditioningRounds: DistributionSummary;
  gradualReturnAppearances: number;
  gradualReturnMinutes: DistributionSummary;
  exceededRecommendedMaxMinutes: number;
  exceededRecommendedRateCI: WilsonCI | null;
  sampleFlag: SampleFlag;
  byOwnership: {
    userClub: GradualReturnSlice;
    aiClubs: GradualReturnSlice;
  };
  byRole: {
    starters: GradualReturnSlice;
    bench: GradualReturnSlice;
  };
}

export interface LoadManagementStats {
  byLoadLevelCounts: Record<PhysicalLoadLevel, number>;
  highLoadPlayerRounds: number;
  normalLoadPlayerRounds: number;
  highLoadPlayedCount: number;
  highLoadPlayRateCI: WilsonCI | null;
  highLoadMinutesWhenPlayed: DistributionSummary;
  normalLoadPlayedCount: number;
  normalLoadPlayRateCI: WilsonCI | null;
  normalLoadMinutesWhenPlayed: DistributionSummary;
  regularStarterRoundsOrdinary: number;
  regularStarterRestedOrdinary: number;
  regularStarterRestRateOrdinaryCI: WilsonCI | null;
  regularStarterRoundsImportant: number;
  regularStarterRestedImportant: number;
  regularStarterRestRateImportantCI: WilsonCI | null;
  sampleFlag: SampleFlag;
}

export interface StaffPayrollSnapshot {
  userClubId: string;
  leagueId: string;
  seed: number;
  season: number;
  roundsObserved: number;
  weeklyCoachWage: number;
  weeklyEmployeesWage: number;
  weeklyDirectorFallbackWage: number;
  weeklyTotalStaffPayroll: number;
  weeklyMedicalOnlyWage: number;
  medicalShareOfStaffPayroll: number | null;
  cumulativeSeasonStaffPayroll: number;
  cumulativeSeasonMedicalPayroll: number;
  hasFitnessCoach: boolean;
  hasDoctor: boolean;
  hasPhysio: boolean;
  fitnessCoachRating: number | null;
  doctorRating: number | null;
  physioRating: number | null;
  trainingLevel: number;
  healthParkLevel: number;
}

export interface BehaviorDimensionStats {
  playerRoundsObserved: number;
  values: DistributionSummary;
  countGe15: number;
  countGe25: number;
  countGe50: number;
  pctGe25CI: WilsonCI | null;
  pctGe50CI: WilsonCI | null;
}

export interface BehaviorPersonalityStratum {
  key: string;
  playerRoundsWithMedPsych: number;
  activeFearGe15PctCI: WilsonCI | null;
  activeAnxietyGe15PctCI: WilsonCI | null;
  activeFrustrationGe15PctCI: WilsonCI | null;
  meanFear: number | null;
  meanAnxiety: number | null;
  meanFrustration: number | null;
  meanPhysicalConfidence: number | null;
  meanMorale: number | null;
  sampleFlag: SampleFlag;
}

export interface BehaviorAuditSummary {
  totalPlayerRoundsObserved: number;
  playerRoundsWithMedicalPsychology: number;
  uniquePlayersWithMedicalPsychology: number;
  reinjuryFear: BehaviorDimensionStats;
  returnAnxiety: BehaviorDimensionStats;
  absenceFrustration: BehaviorDimensionStats;
  physicalConfidence: BehaviorDimensionStats;
  physicalConfidenceDeltaFromFirstSeen: DistributionSummary;
  moraleWhileInjured: DistributionSummary;
  moraleWhilePostInjuryPsych: DistributionSummary;
  moraleWhileHealthyBaseline: DistributionSummary;
  returnManagementPerceptionCounts: Record<ReturnManagementPerception, number>;
  topStatusTags: Array<{ tag: string; count: number }>;
  byPersonality: {
    resilience: BehaviorPersonalityStratum[];
    ambition: BehaviorPersonalityStratum[];
    composure: BehaviorPersonalityStratum[];
    traits: BehaviorPersonalityStratum[];
  };
  healthMemories: {
    totalInstancesEndOfSeason: number;
    uniqueMemoryIds: number;
    duplicateIdCount: number;
    bySentiment: Record<string, number>;
    avgImpactAbs: number | null;
  };
  sampleFlag: SampleFlag;
}

export interface ScenarioSeedSummary {
  userClubId: string;
  userLeagueId: string;
  seed: number;
  season: number;
  roundsPlayed: number;
  clubsObserved: number;
  playerSeasons: number;
  totalMinutes: number;
  totalInjuries: number;
  matchInjuries: number;
  trainingInjuries: number;
  injuriesPer1000Min: number | null;
  recurrences: number;
  durationMs: number;
}

export interface LongTermMedicalAuditReport {
  generatedAt: string;
  config: AuditConfig;
  durationMs: number;
  totals: {
    scenarioRuns: number;
    clubSeasons: number;
    playerSeasons: number;
    totalMinutesExposed: number;
    totalNewInjuries: number;
    uniquePlayersInjured: number;
    matchInjuries: number;
    trainingInjuries: number;
    recurrences: number;
    withAbsence: number;
    injuriesPerPlayerSeason: number | null;
    injuriesPer1000Min: number | null;
    injuriesPer1000MinCI: RatePer1000CI;
    matchInjuriesPer1000Min: number | null;
    matchInjuriesPer1000MinCI: RatePer1000CI;
    byFamily: Record<InjuryFamily, number>;
    bySeverity: Record<InjurySeverity, number>;
    roundsMissedAll: DistributionSummary;
    roundsMissedWithAbsence: DistributionSummary;
    sampleFlag: SampleFlag;
  };
  byDivision: ExposureStratumStats[];
  byFamilyExposure: Array<{
    family: InjuryFamily;
    injuries: number;
    matchInjuries: number;
    trainingInjuries: number;
    perPlayerSeason: number | null;
    per1000Min: number | null;
    per1000MinCI: RatePer1000CI;
    recurrences: number;
    recurrenceRateCI: WilsonCI | null;
    roundsMissed: DistributionSummary;
    sampleFlag: SampleFlag;
  }>;
  byOriginAndSeverity: Array<{
    origin: InjuryOrigin;
    severity: InjurySeverity;
    count: number;
    shareOfTotalCI: WilsonCI | null;
    roundsMissed: DistributionSummary;
    sampleFlag: SampleFlag;
  }>;
  recovery: {
    clearedInjuriesObserved: number;
    clinicalRoundsMissedByFamily: Record<InjuryFamily, DistributionSummary>;
    clinicalElapsedRoundsByFamily: Record<InjuryFamily, DistributionSummary>;
    clinicalRoundsMissedBySeverity: Record<InjurySeverity, DistributionSummary>;
    gradualReturn: GradualReturnStats;
    recurrenceByBodyArea: RecurrenceAreaStat[];
  };
  squadManagement: {
    userClubSubstitutions: SubstitutionBreakdown;
    aiClubSubstitutions: SubstitutionBreakdown;
    userClubLoad: LoadManagementStats;
    aiClubLoadSampled: LoadManagementStats;
    loadSamplingNote: string;
  };
  institutional: {
    byTrainingLevel: ExposureStratumStats[];
    byHealthParkLevel: ExposureStratumStats[];
    byFitnessCoachTier: ExposureStratumStats[];
    byDoctorTier: ExposureStratumStats[];
    byPhysioTier: ExposureStratumStats[];
    byCapacityLabel: ExposureStratumStats[];
    byClubOwnership: ExposureStratumStats[];
    staffPayrollUserRuns: StaffPayrollSnapshot[];
    aiPayrollNote: string;
  };
  behavior: BehaviorAuditSummary;
  perSeedSummaries: ScenarioSeedSummary[];
  methodologyNotes: {
    brierScoreComputed: false;
    usesCanonicalResolveClubMedicalSupport: true;
    usesCanonicalComputeWeeklyStaffPayroll: true;
    longitudinalDependenceWarning: string;
    nonCausalWarning: string;
    computationalLimitsNote: string;
  };
}

// ---------------------------------------------------------------------------
// Statistical helpers
// ---------------------------------------------------------------------------

function toAbsRound(season: number, round: number): number {
  return Math.max(0, season) * ROUNDS_PER_SEASON_INDEX + Math.max(0, round);
}

function classifySampleFlag(n: number, events: number): SampleFlag {
  if (n < 15 || events < 5) return 'muito_baixa';
  if (n < 30 || events < 10) return 'baixa_amostra';
  return 'ok';
}

export function computeDistribution(values: readonly number[]): DistributionSummary {
  const clean = values.filter((v) => Number.isFinite(v));
  const n = clean.length;
  if (n === 0) {
    return { n: 0, mean: null, median: null, p90: null, min: null, max: null, sd: null };
  }
  const sorted = [...clean].sort((a, b) => a - b);
  const mean = sorted.reduce((s, v) => s + v, 0) / n;
  const variance =
    n > 1 ? sorted.reduce((s, v) => s + (v - mean) * (v - mean), 0) / (n - 1) : 0;
  const mid = Math.floor(n / 2);
  const median = n % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const p90Idx = Math.min(n - 1, Math.max(0, Math.ceil(0.9 * n) - 1));
  return {
    n,
    mean,
    median,
    p90: sorted[p90Idx],
    min: sorted[0],
    max: sorted[n - 1],
    sd: Math.sqrt(variance),
  };
}

/**
 * Approximate 95% Poisson rate CI (Byar approximation) scaled per 1,000 minutes.
 * Assumes independent events; longitudinal dependence inside players/clubs
 * can make true intervals wider.
 */
export function poissonRatePer1000CI(events: number, minutes: number): RatePer1000CI {
  if (!Number.isFinite(events) || !Number.isFinite(minutes) || minutes <= 0 || events < 0) {
    return { ratePer1000: null, low: null, high: null };
  }
  const scale = 1000 / minutes;
  const point = events * scale;
  if (events === 0) {
    // Exact upper bound for k=0 at 95%: -ln(0.05) ≈ 2.9957 (or 3.689 two-sided)
    return { ratePer1000: 0, low: 0, high: 3.6889 * scale };
  }
  const z = 1.959963984540054;
  const lowCount =
    events * Math.pow(1 - 1 / (9 * events) - z / (3 * Math.sqrt(events)), 3);
  const highCount =
    (events + 1) *
    Math.pow(1 - 1 / (9 * (events + 1)) + z / (3 * Math.sqrt(events + 1)), 3);
  return {
    ratePer1000: point,
    low: Math.max(0, lowCount * scale),
    high: highCount * scale,
  };
}

function ratingTier(rating: number | null): string {
  if (rating === null) return 'ausente';
  if (rating < 65) return '50-64';
  if (rating < 75) return '65-74';
  return '75+';
}

function traitBand(value: number): string {
  if (value < 55) return '<55';
  if (value < 70) return '55-69';
  return '>=70';
}

// ---------------------------------------------------------------------------
// Accumulators
// ---------------------------------------------------------------------------

interface ExposureBucket {
  key: string;
  clubSeasonIds: Set<string>;
  playerSeasonIds: Set<string>;
  minutesExposed: number;
  injuries: number;
  matchInjuries: number;
  trainingInjuries: number;
  recurrences: number;
  withAbsence: number;
  byFamily: Record<InjuryFamily, number>;
  bySeverity: Record<InjurySeverity, number>;
  recoveryRounds: number[];
}

function getOrCreateBucket(map: Map<string, ExposureBucket>, key: string): ExposureBucket {
  let b = map.get(key);
  if (!b) {
    b = {
      key,
      clubSeasonIds: new Set(),
      playerSeasonIds: new Set(),
      minutesExposed: 0,
      injuries: 0,
      matchInjuries: 0,
      trainingInjuries: 0,
      recurrences: 0,
      withAbsence: 0,
      byFamily: { muscular: 0, ligament_joint: 0, contusion: 0 },
      bySeverity: { discomfort: 0, monitoring: 0, incapacitating: 0, long_term: 0 },
      recoveryRounds: [],
    };
    map.set(key, b);
  }
  return b;
}

function finalizeBuckets(map: Map<string, ExposureBucket>): ExposureStratumStats[] {
  return [...map.values()]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((b) => {
      const playerSeasons = b.playerSeasonIds.size;
      const per1000CI = poissonRatePer1000CI(b.injuries, b.minutesExposed);
      const matchPer1000CI = poissonRatePer1000CI(b.matchInjuries, b.minutesExposed);
      return {
        key: b.key,
        clubSeasons: b.clubSeasonIds.size,
        playerSeasons,
        minutesExposed: b.minutesExposed,
        injuries: b.injuries,
        matchInjuries: b.matchInjuries,
        trainingInjuries: b.trainingInjuries,
        recurrences: b.recurrences,
        withAbsence: b.withAbsence,
        byFamily: b.byFamily,
        bySeverity: b.bySeverity,
        injuriesPerPlayerSeason: playerSeasons > 0 ? b.injuries / playerSeasons : null,
        injuriesPer1000Min: per1000CI.ratePer1000,
        injuriesPer1000MinCI: per1000CI,
        matchInjuriesPer1000Min: matchPer1000CI.ratePer1000,
        matchInjuriesPer1000MinCI: matchPer1000CI,
        recurrenceRate: wilsonCI(b.recurrences, b.injuries),
        recoveryRounds: computeDistribution(b.recoveryRounds),
        sampleFlag: classifySampleFlag(playerSeasons, b.injuries),
      };
    });
}

interface SubAcc {
  totalExecutedSubs: number;
  preventiveMedicalSubs: number;
  preventiveFitnessSubs: number;
  preventiveYellowSubs: number;
  tacticalOrOtherSubs: number;
  injuryForcedSubs: number;
  earlyFrictionSubs: number;
  fixturesWithCoachMemory: number;
  totalFixtureTeamSlots: number;
}

function createSubAcc(): SubAcc {
  return {
    totalExecutedSubs: 0,
    preventiveMedicalSubs: 0,
    preventiveFitnessSubs: 0,
    preventiveYellowSubs: 0,
    tacticalOrOtherSubs: 0,
    injuryForcedSubs: 0,
    earlyFrictionSubs: 0,
    fixturesWithCoachMemory: 0,
    totalFixtureTeamSlots: 0,
  };
}

function finalizeSubAcc(a: SubAcc): SubstitutionBreakdown {
  return {
    ...a,
    sampleFlag: classifySampleFlag(a.totalFixtureTeamSlots, a.totalExecutedSubs),
  };
}

interface LoadAcc {
  byLoadLevelCounts: Record<PhysicalLoadLevel, number>;
  highLoadPlayerRounds: number;
  normalLoadPlayerRounds: number;
  highLoadPlayedCount: number;
  highLoadMinutesWhenPlayed: number[];
  normalLoadPlayedCount: number;
  normalLoadMinutesWhenPlayed: number[];
  regularStarterRoundsOrdinary: number;
  regularStarterRestedOrdinary: number;
  regularStarterRoundsImportant: number;
  regularStarterRestedImportant: number;
}

function createLoadAcc(): LoadAcc {
  return {
    byLoadLevelCounts: { normal: 0, atencao: 0, elevado: 0, critico: 0 },
    highLoadPlayerRounds: 0,
    normalLoadPlayerRounds: 0,
    highLoadPlayedCount: 0,
    highLoadMinutesWhenPlayed: [],
    normalLoadPlayedCount: 0,
    normalLoadMinutesWhenPlayed: [],
    regularStarterRoundsOrdinary: 0,
    regularStarterRestedOrdinary: 0,
    regularStarterRoundsImportant: 0,
    regularStarterRestedImportant: 0,
  };
}

function finalizeLoadAcc(a: LoadAcc): LoadManagementStats {
  return {
    byLoadLevelCounts: a.byLoadLevelCounts,
    highLoadPlayerRounds: a.highLoadPlayerRounds,
    normalLoadPlayerRounds: a.normalLoadPlayerRounds,
    highLoadPlayedCount: a.highLoadPlayedCount,
    highLoadPlayRateCI: wilsonCI(a.highLoadPlayedCount, a.highLoadPlayerRounds),
    highLoadMinutesWhenPlayed: computeDistribution(a.highLoadMinutesWhenPlayed),
    normalLoadPlayedCount: a.normalLoadPlayedCount,
    normalLoadPlayRateCI: wilsonCI(a.normalLoadPlayedCount, a.normalLoadPlayerRounds),
    normalLoadMinutesWhenPlayed: computeDistribution(a.normalLoadMinutesWhenPlayed),
    regularStarterRoundsOrdinary: a.regularStarterRoundsOrdinary,
    regularStarterRestedOrdinary: a.regularStarterRestedOrdinary,
    regularStarterRestRateOrdinaryCI: wilsonCI(
      a.regularStarterRestedOrdinary,
      a.regularStarterRoundsOrdinary,
    ),
    regularStarterRoundsImportant: a.regularStarterRoundsImportant,
    regularStarterRestedImportant: a.regularStarterRestedImportant,
    regularStarterRestRateImportantCI: wilsonCI(
      a.regularStarterRestedImportant,
      a.regularStarterRoundsImportant,
    ),
    sampleFlag: classifySampleFlag(
      a.highLoadPlayerRounds + a.regularStarterRoundsImportant,
      a.highLoadPlayedCount + a.regularStarterRestedImportant,
    ),
  };
}

interface PersonalityBucketAcc {
  key: string;
  n: number;
  fearGe15: number;
  anxietyGe15: number;
  frustrationGe15: number;
  fearSum: number;
  anxietySum: number;
  frustrationSum: number;
  confSum: number;
  moraleSum: number;
}

function getOrCreatePersonalityBucket(
  map: Map<string, PersonalityBucketAcc>,
  key: string,
): PersonalityBucketAcc {
  let b = map.get(key);
  if (!b) {
    b = {
      key,
      n: 0,
      fearGe15: 0,
      anxietyGe15: 0,
      frustrationGe15: 0,
      fearSum: 0,
      anxietySum: 0,
      frustrationSum: 0,
      confSum: 0,
      moraleSum: 0,
    };
    map.set(key, b);
  }
  return b;
}

function finalizePersonalityBuckets(
  map: Map<string, PersonalityBucketAcc>,
): BehaviorPersonalityStratum[] {
  return [...map.values()]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((b) => ({
      key: b.key,
      playerRoundsWithMedPsych: b.n,
      activeFearGe15PctCI: wilsonCI(b.fearGe15, b.n),
      activeAnxietyGe15PctCI: wilsonCI(b.anxietyGe15, b.n),
      activeFrustrationGe15PctCI: wilsonCI(b.frustrationGe15, b.n),
      meanFear: b.n > 0 ? b.fearSum / b.n : null,
      meanAnxiety: b.n > 0 ? b.anxietySum / b.n : null,
      meanFrustration: b.n > 0 ? b.frustrationSum / b.n : null,
      meanPhysicalConfidence: b.n > 0 ? b.confSum / b.n : null,
      meanMorale: b.n > 0 ? b.moraleSum / b.n : null,
      sampleFlag: classifySampleFlag(b.n, b.fearGe15 + b.anxietyGe15 + b.frustrationGe15),
    }));
}

function buildBehaviorDimStats(values: number[], totalObserved: number): BehaviorDimensionStats {
  const countGe15 = values.filter((v) => v >= 15).length;
  const countGe25 = values.filter((v) => v >= 25).length;
  const countGe50 = values.filter((v) => v >= 50).length;
  return {
    playerRoundsObserved: totalObserved,
    values: computeDistribution(values),
    countGe15,
    countGe25,
    countGe50,
    pctGe25CI: wilsonCI(countGe25, totalObserved),
    pctGe50CI: wilsonCI(countGe50, totalObserved),
  };
}

function recordFixtureSubstitutions(
  fixture: Fixture,
  side: 'home' | 'away',
  acc: SubAcc,
): void {
  const report = fixture.report;
  if (!report) return;
  acc.totalFixtureTeamSlots += 1;

  for (const perf of Object.values(report.players)) {
    if (perf.team !== side) continue;
    if (perf.injured && perf.subbedOutMinute != null) {
      acc.injuryForcedSubs += 1;
    }
    if (perf.subbedEarlyFriction) {
      acc.earlyFrictionSubs += 1;
    }
  }

  const mem = report.coachMemory?.[side];
  if (!mem) return;
  acc.fixturesWithCoachMemory += 1;
  for (const rec of mem.records) {
    if (!rec.executed || rec.decision.type !== 'substitution') continue;
    acc.totalExecutedSubs += 1;
    const reason = (rec.decision.reason || '').toLowerCase();
    if (reason.includes('recomendação médica pré-jogo')) {
      acc.preventiveMedicalSubs += 1;
    } else if (reason.includes('condição física')) {
      acc.preventiveFitnessSubs += 1;
    } else if (reason.includes('cartão amarelo')) {
      acc.preventiveYellowSubs += 1;
    } else {
      acc.tacticalOrOtherSubs += 1;
    }
  }
}

function isImportantFixture(fixture: Fixture | undefined): boolean {
  if (!fixture) return false;
  if (fixture.isKnockout) return true;
  if (fixture.cupId) return true;
  const st = (fixture.stageName || '').toLowerCase();
  return (
    st.includes('final') ||
    st.includes('semi') ||
    st.includes('quart') ||
    st.includes('oitav') ||
    st.includes('mata-mata')
  );
}

// ---------------------------------------------------------------------------
// Main audit runner
// ---------------------------------------------------------------------------

export function runLongTermMedicalAudit(config: AuditConfig): LongTermMedicalAuditReport {
  const tStart = Date.now();
  const includeAIClubs = config.includeAIClubs ?? true;

  const byDivision = new Map<string, ExposureBucket>();
  const byTraining = new Map<string, ExposureBucket>();
  const byHealthPark = new Map<string, ExposureBucket>();
  const byFitnessTier = new Map<string, ExposureBucket>();
  const byDoctorTier = new Map<string, ExposureBucket>();
  const byPhysioTier = new Map<string, ExposureBucket>();
  const byCapacity = new Map<string, ExposureBucket>();
  const byOwnership = new Map<string, ExposureBucket>();

  const allClubSeasonIds = new Set<string>();
  const allPlayerSeasonIds = new Set<string>();
  const uniquePlayersInjured = new Set<string>();
  let totalMinutesExposed = 0;
  let totalMatchInjuries = 0;
  let totalTrainingInjuries = 0;
  let totalRecurrences = 0;
  let totalWithAbsence = 0;
  const totalByFamily: Record<InjuryFamily, number> = {
    muscular: 0,
    ligament_joint: 0,
    contusion: 0,
  };
  const totalBySeverity: Record<InjurySeverity, number> = {
    discomfort: 0,
    monitoring: 0,
    incapacitating: 0,
    long_term: 0,
  };
  const roundsMissedAll: number[] = [];
  const roundsMissedWithAbsence: number[] = [];

  const familyMatchCounts: Record<InjuryFamily, number> = {
    muscular: 0,
    ligament_joint: 0,
    contusion: 0,
  };
  const familyTrainCounts: Record<InjuryFamily, number> = {
    muscular: 0,
    ligament_joint: 0,
    contusion: 0,
  };
  const familyRecurrences: Record<InjuryFamily, number> = {
    muscular: 0,
    ligament_joint: 0,
    contusion: 0,
  };
  const familyRoundsMissed: Record<InjuryFamily, number[]> = {
    muscular: [],
    ligament_joint: [],
    contusion: [],
  };

  const originSeverityMissed = new Map<string, number[]>();
  const areaRecurrenceMap = new Map<string, { family: InjuryFamily; bodyArea: string; total: number; recurrences: number }>();

  // Recovery tracking
  let clearedInjuriesObserved = 0;
  const clinicalMissedByFamily: Record<InjuryFamily, number[]> = {
    muscular: [],
    ligament_joint: [],
    contusion: [],
  };
  const clinicalElapsedByFamily: Record<InjuryFamily, number[]> = {
    muscular: [],
    ligament_joint: [],
    contusion: [],
  };
  const clinicalMissedBySeverity: Record<InjurySeverity, number[]> = {
    discomfort: [],
    monitoring: [],
    incapacitating: [],
    long_term: [],
  };

  // Gradual return tracking (clearance -> full sport clearance)
  const activeRtpTracking = new Map<
    string,
    { clearedAbsRound: number; estimatedRounds: number; reachedFull: boolean }
  >();
  let totalClearancesTracked = 0;
  let totalFullClearancesReached = 0;
  const clinicalToFullRounds: number[] = [];
  const reconditioningRoundsEst: number[] = [];
  let gradualReturnAppearances = 0;
  const gradualReturnMinutes: number[] = [];
  let exceededRecommendedMaxMinutes = 0;
  const createRtpSliceAcc = () => ({
    appearances: 0,
    minutes: [] as number[],
    recommendedMinutes: [] as number[],
    exceeded: 0,
  });
  const rtpUserAcc = createRtpSliceAcc();
  const rtpAiAcc = createRtpSliceAcc();
  const rtpStarterAcc = createRtpSliceAcc();
  const rtpBenchAcc = createRtpSliceAcc();

  // Squad management
  const userSubs = createSubAcc();
  const aiSubs = createSubAcc();
  const userLoad = createLoadAcc();
  const aiLoad = createLoadAcc();

  // Payroll
  const staffPayrollUserRuns: StaffPayrollSnapshot[] = [];

  // Behavior (Etapa 7.7)
  let totalPlayerRoundsObserved = 0;
  let playerRoundsWithMedicalPsychology = 0;
  const uniquePlayersWithMedPsych = new Set<string>();
  const fearValues: number[] = [];
  const anxietyValues: number[] = [];
  const frustrationValues: number[] = [];
  const physicalConfidenceValues: number[] = [];
  const firstSeenConfidence = new Map<string, number>();
  const physicalConfidenceDeltas: number[] = [];
  const moraleWhileInjured: number[] = [];
  const moraleWhilePostInjuryPsych: number[] = [];
  const moraleWhileHealthyBaseline: number[] = [];
  const perceptionCounts: Record<ReturnManagementPerception, number> = {
    respaldado: 0,
    equilibrado: 0,
    pressionado: 0,
    esquecido: 0,
  };
  const statusTagCounts = new Map<string, number>();
  const byResilience = new Map<string, PersonalityBucketAcc>();
  const byAmbition = new Map<string, PersonalityBucketAcc>();
  const byComposure = new Map<string, PersonalityBucketAcc>();
  const byTraits = new Map<string, PersonalityBucketAcc>();
  let healthMemoriesTotalInstances = 0;
  const uniqueHealthMemoryIds = new Set<string>();
  let duplicateHealthMemoryIds = 0;
  const healthMemoryBySentiment: Record<string, number> = {};
  const healthMemoryImpactsAbs: number[] = [];

  const perSeedSummaries: ScenarioSeedSummary[] = [];

  let scenarioRuns = 0;

  for (const scenario of config.scenarios) {
    const maxRounds = Math.min(
      TOTAL_SEASON_ROUNDS,
      Math.max(1, scenario.maxRoundsPerSeason ?? TOTAL_SEASON_ROUNDS),
    );

    for (const seed of scenario.seeds) {
      let state: GameState = createNewGameState(scenario.userClubId, undefined, {
        worldSeed: seed,
      });

      for (let seasonIdx = 0; seasonIdx < scenario.seasonsPerSeed; seasonIdx++) {
        const seasonStartMs = Date.now();
        scenarioRuns += 1;
        if (seasonIdx > 0) {
          state = startNextSeason(state);
        }
        const season = state.season;
        const userClub = state.clubs[state.userClubId];
        const userLeagueId = userClub?.leagueId ?? 'unknown';
        const leagueTierById = new Map<string, number>();
        for (const lg of Object.values(state.leagues)) {
          if (lg?.id) leagueTierById.set(lg.id, lg.tier);
        }

        // Snapshot canonical institutional support per club for this season
        const clubSupportCache = new Map<
          string,
          { support: MedicalStaffSupport; cap: InstitutionalMedicalCapacitySummary }
        >();
        const getSupportInfo = (clubId: string) => {
          let cached = clubSupportCache.get(clubId);
          if (!cached) {
            const support = resolveClubMedicalSupport(state, clubId);
            cached = { support, cap: describeInstitutionalMedicalCapacity(support) };
            clubSupportCache.set(clubId, cached);
          }
          return cached;
        };

        // Keep track of which clubs are sampled for AI load metrics (1 per BR division to stay fast)
        const aiLoadSampledClubs = new Set<string>();
        const divisionsPicked = new Set<string>();
        for (const c of Object.values(state.clubs)) {
          if (c.id === state.userClubId) continue;
          if (!divisionsPicked.has(c.leagueId) && c.leagueId.startsWith('br_')) {
            divisionsPicked.add(c.leagueId);
            aiLoadSampledClubs.add(c.id);
          }
        }

        const seasonClubsSeen = new Set<string>();
        const seasonPlayersSeen = new Set<string>();
        let seasonMinutes = 0;
        let seasonInjuries = 0;
        let seasonMatchInjuries = 0;
        let seasonTrainingInjuries = 0;
        let seasonRecurrences = 0;
        let cumulativeStaffPayroll = 0;
        let cumulativeMedPayroll = 0;
        let roundsPlayed = 0;

        // Track starter starts prior to each round (no hindsight!)
        const priorStartsCount = new Map<string, number>();
        const clubMatchesPlayedSoFar = new Map<string, number>();
        const seenClearedEntryIds = new Set<string>();
        const seenFixtureIdsForSubs = new Set<string>();
        const startedAtAbsRoundByInjuryId = new Map<string, number>();

        // Seed any pre-existing active injury start round
        for (const p of Object.values(state.players)) {
          if (p.activeInjury?.id) {
            startedAtAbsRoundByInjuryId.set(
              p.activeInjury.id,
              toAbsRound(p.activeInjury.startedSeason, p.activeInjury.startedRound),
            );
          }
        }

        // Pre-index weekly staff payroll for user club using canonical computeWeeklyStaffPayroll
        const initialUserSupport = getSupportInfo(state.userClubId).support;
        let lastPayroll = computeWeeklyStaffPayroll(state.owner);
        let lastMedWeeklyWage = (state.owner.staff ?? [])
          .filter(
            (e) =>
              e.role === 'Preparador Físico' ||
              e.role === 'Médico do Clube' ||
              e.role === 'Fisioterapeuta' ||
              e.id === 'staff_fitness' ||
              e.id === 'staff_doctor' ||
              e.id === 'staff_physio',
          )
          .reduce((sum, e) => sum + (Number.isFinite(e.weeklyWage) ? Math.max(0, e.weeklyWage) : 0), 0);

        for (let r = 1; r <= maxRounds; r++) {
          if (state.currentRound !== r) break;
          roundsPlayed += 1;

          // Refresh user support each round in case of hiring/upgrades (read-only)
          clubSupportCache.delete(state.userClubId);

          // Accumulate weekly staff payroll for this round (user club)
          lastPayroll = computeWeeklyStaffPayroll(state.owner);
          lastMedWeeklyWage = (state.owner.staff ?? [])
            .filter(
              (e) =>
                e.role === 'Preparador Físico' ||
                e.role === 'Médico do Clube' ||
                e.role === 'Fisioterapeuta' ||
                e.id === 'staff_fitness' ||
                e.id === 'staff_doctor' ||
                e.id === 'staff_physio',
            )
            .reduce(
              (sum, e) => sum + (Number.isFinite(e.weeklyWage) ? Math.max(0, e.weeklyWage) : 0),
              0,
            );
          cumulativeStaffPayroll += lastPayroll.totalWeeklyStaffPayroll;
          cumulativeMedPayroll += lastMedWeeklyWage;

          // Pre-round fixtures map for this round
          const roundFixtureByClub = new Map<string, Fixture>();
          for (const f of state.fixtures) {
            if (f.round === r && !f.played) {
              roundFixtureByClub.set(f.homeClubId, f);
              roundFixtureByClub.set(f.awayClubId, f);
            }
          }

          // Pre-round load & RTP snapshots for user club + sampled AI clubs
          const preRoundLoadLevel = new Map<string, PhysicalLoadLevel>();
          const preRoundRtpInfo = new Map<
            string,
            { clearance: SportClearanceStatus; maxMin: number }
          >();
          const loadTargetClubs = new Set<string>([state.userClubId, ...aiLoadSampledClubs]);

          // Build per-club recent exposure strictly from played fixtures
          const recentExposureCache = new Map<
            string,
            ReturnType<typeof extractRecentLoadExposureFromFixtures>
          >();
          for (const cid of loadTargetClubs) {
            if (!state.clubs[cid]) continue;
            recentExposureCache.set(
              cid,
              extractRecentLoadExposureFromFixtures(state.fixtures, cid, season, r),
            );
          }

          // Track pre-round player state & RTP progression
          const beforePlayers = state.players;
          const beforeMinutes = new Map<string, number>();

          for (const p of Object.values(beforePlayers)) {
            if (!p.clubId || p.squadLevel === 'youth') continue;
            if (!includeAIClubs && p.clubId !== state.userClubId) continue;
            const club = state.clubs[p.clubId];
            if (!club) continue;

            const clubSeasonKey = `${scenario.userClubId}:${seed}:${season}:${club.id}`;
            const playerSeasonKey = `${scenario.userClubId}:${seed}:${season}:${p.id}`;
            const supInfo = getSupportInfo(club.id);
            const sup = supInfo.support;
            const divKey = `${club.leagueId} (T${leagueTierById.get(club.leagueId) ?? '?'})`;
            const ownerKey = club.id === state.userClubId ? 'user_club' : 'ai_clubs';

            const buckets = [
              getOrCreateBucket(byDivision, divKey),
              getOrCreateBucket(byTraining, `CT ${sup.trainingLevel}`),
              getOrCreateBucket(byHealthPark, `HP ${sup.healthParkLevel}`),
              getOrCreateBucket(byFitnessTier, ratingTier(sup.fitnessCoachRating)),
              getOrCreateBucket(byDoctorTier, ratingTier(sup.doctorRating)),
              getOrCreateBucket(byPhysioTier, ratingTier(sup.physioRating)),
              getOrCreateBucket(byCapacity, supInfo.cap.levelLabel),
              getOrCreateBucket(byOwnership, ownerKey),
            ];
            for (const b of buckets) {
              b.clubSeasonIds.add(clubSeasonKey);
              b.playerSeasonIds.add(playerSeasonKey);
            }
            allClubSeasonIds.add(clubSeasonKey);
            allPlayerSeasonIds.add(playerSeasonKey);
            seasonClubsSeen.add(club.id);
            seasonPlayersSeen.add(p.id);
            beforeMinutes.set(p.id, p.seasonStats.minutes);

            // Check RTP status for any player with a cleared injury in history
            const rtpKey = `${scenario.userClubId}:${seed}:${p.id}`;
            const trackedRtp = activeRtpTracking.get(rtpKey);
            if (!p.activeInjury && trackedRtp && !trackedRtp.reachedFull) {
              const rtp = assessPlayerReturnToPlay({
                player: p,
                season,
                round: r,
                trainingLevel: sup.trainingLevel,
                healthParkLevel: sup.healthParkLevel,
                fitnessCoachRating: sup.fitnessCoachRating,
                doctorRating: sup.doctorRating,
                physioRating: sup.physioRating,
              });
              if (rtp.sportClearance === 'liberado_pleno') {
                trackedRtp.reachedFull = true;
                totalFullClearancesReached += 1;
                clinicalToFullRounds.push(
                  Math.max(0, toAbsRound(season, r) - trackedRtp.clearedAbsRound),
                );
              } else {
                preRoundRtpInfo.set(p.id, {
                  clearance: rtp.sportClearance,
                  maxMin: rtp.recommendedMaxMinutes,
                });
              }
            } else if (!p.activeInjury && p.clubId === state.userClubId && p.injuryHistory?.length) {
              const latest = p.injuryHistory[p.injuryHistory.length - 1];
              if (latest && latest.clearedSeason != null && latest.clearedRound != null) {
                const rtp = assessPlayerReturnToPlay({
                  player: p,
                  season,
                  round: r,
                  trainingLevel: sup.trainingLevel,
                  healthParkLevel: sup.healthParkLevel,
                  fitnessCoachRating: sup.fitnessCoachRating,
                  doctorRating: sup.doctorRating,
                  physioRating: sup.physioRating,
                });
                if (rtp.sportClearance !== 'liberado_pleno' && rtp.isClinicallyCleared) {
                  preRoundRtpInfo.set(p.id, {
                    clearance: rtp.sportClearance,
                    maxMin: rtp.recommendedMaxMinutes,
                  });
                }
              }
            }

            // Pre-round physical load for user club & sampled AI clubs
            if (loadTargetClubs.has(p.clubId) && !p.activeInjury) {
              const exp = recentExposureCache.get(p.clubId)?.byPlayerId[p.id];
              const load = assessPlayerPhysicalLoad({
                player: p,
                season,
                round: r,
                recentExposure: exp,
              });
              preRoundLoadLevel.set(p.id, load.loadLevel);
            }

            // Pre-round behavioral snapshot (Etapa 7.7) — observe user club + all clubs
            totalPlayerRoundsObserved += 1;
            const mp = p.behavior?.medicalPsychology;
            const moraleVal = Number.isFinite(p.morale) ? p.morale : null;
            if (p.activeInjury) {
              if (moraleVal !== null) moraleWhileInjured.push(moraleVal);
            } else if (
              mp &&
              (mp.reinjuryFear >= 10 || mp.absenceFrustration >= 10 || mp.returnAnxiety >= 10)
            ) {
              if (moraleVal !== null) moraleWhilePostInjuryPsych.push(moraleVal);
            } else if (moraleVal !== null) {
              moraleWhileHealthyBaseline.push(moraleVal);
            }

            if (mp) {
              const hasActivePsych =
                mp.reinjuryFear > 0 ||
                mp.returnAnxiety > 0 ||
                mp.absenceFrustration > 0 ||
                mp.physicalConfidence !== 75 ||
                mp.statusTag !== '';
              if (hasActivePsych) {
                playerRoundsWithMedicalPsychology += 1;
                const pGlobKey = `${scenario.userClubId}:${seed}:${p.id}`;
                uniquePlayersWithMedPsych.add(pGlobKey);
                fearValues.push(mp.reinjuryFear);
                anxietyValues.push(mp.returnAnxiety);
                frustrationValues.push(mp.absenceFrustration);
                physicalConfidenceValues.push(mp.physicalConfidence);
                if (!firstSeenConfidence.has(pGlobKey)) {
                  firstSeenConfidence.set(pGlobKey, mp.physicalConfidence);
                } else {
                  physicalConfidenceDeltas.push(
                    mp.physicalConfidence - (firstSeenConfidence.get(pGlobKey) as number),
                  );
                }
                perceptionCounts[mp.returnManagementPerception] =
                  (perceptionCounts[mp.returnManagementPerception] ?? 0) + 1;
                if (mp.statusTag) {
                  statusTagCounts.set(mp.statusTag, (statusTagCounts.get(mp.statusTag) ?? 0) + 1);
                }

                const res = p.personality?.resilience ?? 60;
                const amb = p.personality?.ambition ?? 62;
                const comp = p.personality?.composure ?? 62;
                const pBuckets = [
                  getOrCreatePersonalityBucket(byResilience, `resilience ${traitBand(res)}`),
                  getOrCreatePersonalityBucket(byAmbition, `ambition ${traitBand(amb)}`),
                  getOrCreatePersonalityBucket(byComposure, `composure ${traitBand(comp)}`),
                ];
                if (p.specialTraits?.includes('Forte mentalmente')) {
                  pBuckets.push(getOrCreatePersonalityBucket(byTraits, 'Forte mentalmente'));
                }
                if (p.specialTraits?.includes('Temperamental')) {
                  pBuckets.push(getOrCreatePersonalityBucket(byTraits, 'Temperamental'));
                }
                if (p.specialTraits?.includes('Ambicioso')) {
                  pBuckets.push(getOrCreatePersonalityBucket(byTraits, 'Ambicioso'));
                }
                if (pBuckets.length === 3) {
                  pBuckets.push(getOrCreatePersonalityBucket(byTraits, 'sem_traco_destaque'));
                }

                for (const pb of pBuckets) {
                  pb.n += 1;
                  if (mp.reinjuryFear >= 15) pb.fearGe15 += 1;
                  if (mp.returnAnxiety >= 15) pb.anxietyGe15 += 1;
                  if (mp.absenceFrustration >= 15) pb.frustrationGe15 += 1;
                  pb.fearSum += mp.reinjuryFear;
                  pb.anxietySum += mp.returnAnxiety;
                  pb.frustrationSum += mp.absenceFrustration;
                  pb.confSum += mp.physicalConfidence;
                  if (moraleVal !== null) pb.moraleSum += moraleVal;
                }
              }
            }
          }

          // Advance REAL production round
          state = advanceRoundAndSimulateOthers(state);

          // Collect played fixture reports for this round (minutes, starts, subs, preventive decisions)
          const roundMinutesByPlayer = new Map<string, number>();
          const roundStartedByPlayer = new Set<string>();
          const clubPlayedThisRound = new Map<string, Fixture>();
          for (const f of state.fixtures) {
            if (!f.played || f.round !== r) continue;
            if (!seenFixtureIdsForSubs.has(f.id)) {
              seenFixtureIdsForSubs.add(f.id);
              const homeIsUser = f.homeClubId === state.userClubId;
              const awayIsUser = f.awayClubId === state.userClubId;
              if (f.report) {
                recordFixtureSubstitutions(f, 'home', homeIsUser ? userSubs : aiSubs);
                recordFixtureSubstitutions(f, 'away', awayIsUser ? userSubs : aiSubs);
                for (const perf of Object.values(f.report.players)) {
                  if (perf.started) roundStartedByPlayer.add(perf.playerId);
                }
              }
            }
            clubPlayedThisRound.set(f.homeClubId, f);
            clubPlayedThisRound.set(f.awayClubId, f);
          }

          // Exposure minutes & gradual-return / load-management confrontation
          for (const [pid, mBefore] of beforeMinutes.entries()) {
            const pAfter = state.players[pid];
            if (!pAfter || !pAfter.clubId) continue;
            const club = state.clubs[pAfter.clubId];
            if (!club) continue;

            const delta = Math.max(0, pAfter.seasonStats.minutes - mBefore);
            if (delta > 0) {
              roundMinutesByPlayer.set(pid, delta);
              totalMinutesExposed += delta;
              seasonMinutes += delta;
              const supInfo = getSupportInfo(club.id);
              const sup = supInfo.support;
              const divKey = `${club.leagueId} (T${leagueTierById.get(club.leagueId) ?? '?'})`;
              const ownerKey = club.id === state.userClubId ? 'user_club' : 'ai_clubs';

              getOrCreateBucket(byDivision, divKey).minutesExposed += delta;
              getOrCreateBucket(byTraining, `CT ${sup.trainingLevel}`).minutesExposed += delta;
              getOrCreateBucket(byHealthPark, `HP ${sup.healthParkLevel}`).minutesExposed += delta;
              getOrCreateBucket(byFitnessTier, ratingTier(sup.fitnessCoachRating)).minutesExposed += delta;
              getOrCreateBucket(byDoctorTier, ratingTier(sup.doctorRating)).minutesExposed += delta;
              getOrCreateBucket(byPhysioTier, ratingTier(sup.physioRating)).minutesExposed += delta;
              getOrCreateBucket(byCapacity, supInfo.cap.levelLabel).minutesExposed += delta;
              getOrCreateBucket(byOwnership, ownerKey).minutesExposed += delta;

              const rtpPre = preRoundRtpInfo.get(pid);
              if (rtpPre) {
                gradualReturnAppearances += 1;
                gradualReturnMinutes.push(delta);
                const exceeded = delta > rtpPre.maxMin;
                if (exceeded) {
                  exceededRecommendedMaxMinutes += 1;
                }
                const ownerAcc = pAfter.clubId === state.userClubId ? rtpUserAcc : rtpAiAcc;
                ownerAcc.appearances += 1;
                ownerAcc.minutes.push(delta);
                ownerAcc.recommendedMinutes.push(rtpPre.maxMin);
                if (exceeded) ownerAcc.exceeded += 1;

                const clubStarters = state.clubs[pAfter.clubId]?.tactics?.starterIds;
                const roleAcc = clubStarters?.includes(pid) ? rtpStarterAcc : rtpBenchAcc;
                roleAcc.appearances += 1;
                roleAcc.minutes.push(delta);
                roleAcc.recommendedMinutes.push(rtpPre.maxMin);
                if (exceeded) roleAcc.exceeded += 1;
              }
            }

            // Load & starter resting confrontation for user club & sampled AI clubs
            const clubFix = clubPlayedThisRound.get(pAfter.clubId) ?? roundFixtureByClub.get(pAfter.clubId);
            if (loadTargetClubs.has(pAfter.clubId) && clubFix?.played) {
              const lAcc = pAfter.clubId === state.userClubId ? userLoad : aiLoad;
              const loadLvl = preRoundLoadLevel.get(pid);
              if (loadLvl) {
                lAcc.byLoadLevelCounts[loadLvl] += 1;
                const isHigh = loadLvl === 'elevado' || loadLvl === 'critico';
                if (isHigh) {
                  lAcc.highLoadPlayerRounds += 1;
                  if (delta > 0) {
                    lAcc.highLoadPlayedCount += 1;
                    lAcc.highLoadMinutesWhenPlayed.push(delta);
                  }
                } else {
                  lAcc.normalLoadPlayerRounds += 1;
                  if (delta > 0) {
                    lAcc.normalLoadPlayedCount += 1;
                    lAcc.normalLoadMinutesWhenPlayed.push(delta);
                  }
                }
              }

              const clubMatches = clubMatchesPlayedSoFar.get(pAfter.clubId) ?? 0;
              const pStarts = priorStartsCount.get(pid) ?? 0;
              const isRegularStarter = clubMatches >= 3 && pStarts / clubMatches >= 0.65;
              const beforeP = beforePlayers[pid];
              if (isRegularStarter && beforeP && !beforeP.activeInjury) {
                const startedToday = roundStartedByPlayer.has(pid);
                if (isImportantFixture(clubFix)) {
                  lAcc.regularStarterRoundsImportant += 1;
                  if (!startedToday && delta === 0) lAcc.regularStarterRestedImportant += 1;
                } else {
                  lAcc.regularStarterRoundsOrdinary += 1;
                  if (!startedToday && delta === 0) lAcc.regularStarterRestedOrdinary += 1;
                }
              }
            }
          }

          // Update starter counters strictly AFTER round completes
          for (const cid of clubPlayedThisRound.keys()) {
            clubMatchesPlayedSoFar.set(cid, (clubMatchesPlayedSoFar.get(cid) ?? 0) + 1);
          }
          for (const pid of roundStartedByPlayer) {
            priorStartsCount.set(pid, (priorStartsCount.get(pid) ?? 0) + 1);
          }

          // Extract ALL new injury events created during round r transition
          // (including post-round training injuries stamped with round = r + 1)
          const newEvents: NewInjuryEvent[] = extractNewInjuriesForRound(
            beforePlayers,
            state.players,
            season,
            r,
            { includeAdjacentNextRound: true },
          );
          for (const ev of newEvents) {
            if (!includeAIClubs && ev.clubId !== state.userClubId) continue;
            const club = state.clubs[ev.clubId];
            if (!club) continue;
            const supInfo = getSupportInfo(club.id);
            const sup = supInfo.support;
            const divKey = `${club.leagueId} (T${leagueTierById.get(club.leagueId) ?? '?'})`;
            const ownerKey = club.id === state.userClubId ? 'user_club' : 'ai_clubs';

            startedAtAbsRoundByInjuryId.set(ev.id, toAbsRound(ev.season, ev.round));

            uniquePlayersInjured.add(`${scenario.userClubId}:${seed}:${ev.playerId}`);
            seasonInjuries += 1;
            totalByFamily[ev.family] += 1;
            totalBySeverity[ev.severity] += 1;
            roundsMissedAll.push(ev.roundsMissed);
            if (ev.roundsMissed > 0) {
              totalWithAbsence += 1;
              roundsMissedWithAbsence.push(ev.roundsMissed);
            }
            if (ev.origin === 'match') {
              totalMatchInjuries += 1;
              seasonMatchInjuries += 1;
              familyMatchCounts[ev.family] += 1;
            } else {
              totalTrainingInjuries += 1;
              seasonTrainingInjuries += 1;
              familyTrainCounts[ev.family] += 1;
            }
            if (ev.isRecurrence) {
              totalRecurrences += 1;
              seasonRecurrences += 1;
              familyRecurrences[ev.family] += 1;
            }
            familyRoundsMissed[ev.family].push(ev.roundsMissed);

            const osKey = `${ev.origin}|${ev.severity}`;
            const osList = originSeverityMissed.get(osKey) ?? [];
            osList.push(ev.roundsMissed);
            originSeverityMissed.set(osKey, osList);

            const areaKey = `${ev.family}:${ev.bodyArea}`;
            const areaEntry = areaRecurrenceMap.get(areaKey) ?? {
              family: ev.family,
              bodyArea: ev.bodyArea,
              total: 0,
              recurrences: 0,
            };
            areaEntry.total += 1;
            if (ev.isRecurrence) areaEntry.recurrences += 1;
            areaRecurrenceMap.set(areaKey, areaEntry);

            const buckets = [
              getOrCreateBucket(byDivision, divKey),
              getOrCreateBucket(byTraining, `CT ${sup.trainingLevel}`),
              getOrCreateBucket(byHealthPark, `HP ${sup.healthParkLevel}`),
              getOrCreateBucket(byFitnessTier, ratingTier(sup.fitnessCoachRating)),
              getOrCreateBucket(byDoctorTier, ratingTier(sup.doctorRating)),
              getOrCreateBucket(byPhysioTier, ratingTier(sup.physioRating)),
              getOrCreateBucket(byCapacity, supInfo.cap.levelLabel),
              getOrCreateBucket(byOwnership, ownerKey),
            ];
            for (const b of buckets) {
              b.injuries += 1;
              b.byFamily[ev.family] += 1;
              b.bySeverity[ev.severity] += 1;
              if (ev.origin === 'match') b.matchInjuries += 1;
              else b.trainingInjuries += 1;
              if (ev.isRecurrence) b.recurrences += 1;
              if (ev.roundsMissed > 0) b.withAbsence += 1;
              b.recoveryRounds.push(ev.roundsMissed);
            }
          }

          // Detect clinical clearances occurring during round r (activeInjury -> null)
          // Strictly professional squads only (matching extractNewInjuriesForRound).
          for (const [pid, pBefore] of Object.entries(beforePlayers)) {
            if (!pBefore.activeInjury || pBefore.squadLevel === 'youth' || !pBefore.clubId) continue;
            if (!includeAIClubs && pBefore.clubId !== state.userClubId) continue;
            const pAfter = state.players[pid];
            if (!pAfter || pAfter.activeInjury) continue;

            const clearedId = pBefore.activeInjury.id;
            if (seenClearedEntryIds.has(`${seed}:${clearedId}`)) continue;
            seenClearedEntryIds.add(`${seed}:${clearedId}`);

            const histEntry: InjuryHistoryEntry | undefined = (pAfter.injuryHistory ?? []).find(
              (h) => h.id === clearedId,
            );
            const fam = histEntry?.family ?? pBefore.activeInjury.family;
            const sev = histEntry?.severity ?? pBefore.activeInjury.severity;
            const missed = histEntry?.roundsMissed ?? pBefore.activeInjury.initialRounds;
            const startAbs =
              startedAtAbsRoundByInjuryId.get(clearedId) ??
              toAbsRound(pBefore.activeInjury.startedSeason, pBefore.activeInjury.startedRound);
            const elapsed = Math.max(0, toAbsRound(season, r) - startAbs);

            clearedInjuriesObserved += 1;
            clinicalMissedByFamily[fam].push(missed);
            clinicalElapsedByFamily[fam].push(elapsed);
            clinicalMissedBySeverity[sev].push(missed);

            const club = pAfter.clubId ? state.clubs[pAfter.clubId] : undefined;
            if (club) {
              const sup = getSupportInfo(club.id).support;
              const rtp = assessPlayerReturnToPlay({
                player: pAfter,
                season,
                round: r,
                trainingLevel: sup.trainingLevel,
                healthParkLevel: sup.healthParkLevel,
                fitnessCoachRating: sup.fitnessCoachRating,
                doctorRating: sup.doctorRating,
                physioRating: sup.physioRating,
              });
              const rtpKey = `${scenario.userClubId}:${seed}:${pid}`;
              totalClearancesTracked += 1;
              reconditioningRoundsEst.push(rtp.estimatedRoundsToFullClearance);
              if (rtp.sportClearance === 'liberado_pleno') {
                totalFullClearancesReached += 1;
                clinicalToFullRounds.push(0);
              } else {
                activeRtpTracking.set(rtpKey, {
                  clearedAbsRound: toAbsRound(season, r),
                  estimatedRounds: rtp.estimatedRoundsToFullClearance,
                  reachedFull: false,
                });
              }
            }
          }
        }

        // End-of-season health memory uniqueness check
        for (const p of Object.values(state.players)) {
          if (!p.clubId || p.squadLevel === 'youth') continue;
          if (!includeAIClubs && p.clubId !== state.userClubId) continue;
          const mems = p.behavior?.memories ?? [];
          for (const m of mems) {
            if (m.kind !== 'saude') continue;
            healthMemoriesTotalInstances += 1;
            const globalMemKey = `${scenario.userClubId}:${seed}:${season}:${p.id}:${m.id}`;
            if (uniqueHealthMemoryIds.has(globalMemKey)) {
              duplicateHealthMemoryIds += 1;
            } else {
              uniqueHealthMemoryIds.add(globalMemKey);
            }
            healthMemoryBySentiment[m.sentiment] = (healthMemoryBySentiment[m.sentiment] ?? 0) + 1;
            if (Number.isFinite(m.impactWeight)) {
              healthMemoryImpactsAbs.push(Math.abs(m.impactWeight));
            }
          }
        }

        const endUserSupport = resolveClubMedicalSupport(state, state.userClubId);
        staffPayrollUserRuns.push({
          userClubId: state.userClubId,
          leagueId: userLeagueId,
          seed,
          season,
          roundsObserved: roundsPlayed,
          weeklyCoachWage: lastPayroll.coachWage,
          weeklyEmployeesWage: lastPayroll.employeesWage,
          weeklyDirectorFallbackWage: lastPayroll.directorFallbackWage,
          weeklyTotalStaffPayroll: lastPayroll.totalWeeklyStaffPayroll,
          weeklyMedicalOnlyWage: lastMedWeeklyWage,
          medicalShareOfStaffPayroll:
            lastPayroll.totalWeeklyStaffPayroll > 0
              ? lastMedWeeklyWage / lastPayroll.totalWeeklyStaffPayroll
              : null,
          cumulativeSeasonStaffPayroll: cumulativeStaffPayroll,
          cumulativeSeasonMedicalPayroll: cumulativeMedPayroll,
          hasFitnessCoach: endUserSupport.fitnessCoachRating !== null,
          hasDoctor: endUserSupport.doctorRating !== null,
          hasPhysio: endUserSupport.physioRating !== null,
          fitnessCoachRating: endUserSupport.fitnessCoachRating ?? initialUserSupport.fitnessCoachRating,
          doctorRating: endUserSupport.doctorRating ?? initialUserSupport.doctorRating,
          physioRating: endUserSupport.physioRating ?? initialUserSupport.physioRating,
          trainingLevel: endUserSupport.trainingLevel,
          healthParkLevel: endUserSupport.healthParkLevel,
        });

        const per1000 = seasonMinutes > 0 ? (seasonInjuries / seasonMinutes) * 1000 : null;
        perSeedSummaries.push({
          userClubId: scenario.userClubId,
          userLeagueId,
          seed,
          season,
          roundsPlayed,
          clubsObserved: seasonClubsSeen.size,
          playerSeasons: seasonPlayersSeen.size,
          totalMinutes: seasonMinutes,
          totalInjuries: seasonInjuries,
          matchInjuries: seasonMatchInjuries,
          trainingInjuries: seasonTrainingInjuries,
          injuriesPer1000Min: per1000,
          recurrences: seasonRecurrences,
          durationMs: Date.now() - seasonStartMs,
        });
      }
    }
  }

  const totalNewInjuries =
    totalByFamily.muscular + totalByFamily.ligament_joint + totalByFamily.contusion;
  const totalPer1000CI = poissonRatePer1000CI(totalNewInjuries, totalMinutesExposed);
  const matchPer1000CI = poissonRatePer1000CI(totalMatchInjuries, totalMinutesExposed);

  const byFamilyExposure = ALL_FAMILIES.map((family) => {
    const injuries = totalByFamily[family];
    const per1000CI = poissonRatePer1000CI(injuries, totalMinutesExposed);
    return {
      family,
      injuries,
      matchInjuries: familyMatchCounts[family],
      trainingInjuries: familyTrainCounts[family],
      perPlayerSeason: allPlayerSeasonIds.size > 0 ? injuries / allPlayerSeasonIds.size : null,
      per1000Min: per1000CI.ratePer1000,
      per1000MinCI: per1000CI,
      recurrences: familyRecurrences[family],
      recurrenceRateCI: wilsonCI(familyRecurrences[family], injuries),
      roundsMissed: computeDistribution(familyRoundsMissed[family]),
      sampleFlag: classifySampleFlag(allPlayerSeasonIds.size, injuries),
    };
  });

  const byOriginAndSeverity = ALL_ORIGINS.flatMap((origin) =>
    ALL_SEVERITIES.map((severity) => {
      const list = originSeverityMissed.get(`${origin}|${severity}`) ?? [];
      return {
        origin,
        severity,
        count: list.length,
        shareOfTotalCI: wilsonCI(list.length, totalNewInjuries),
        roundsMissed: computeDistribution(list),
        sampleFlag: classifySampleFlag(totalNewInjuries, list.length),
      };
    }),
  );

  const recurrenceByBodyArea: RecurrenceAreaStat[] = [...areaRecurrenceMap.values()]
    .sort((a, b) => b.total - a.total || a.family.localeCompare(b.family))
    .map((e) => ({
      family: e.family,
      bodyArea: e.bodyArea,
      total: e.total,
      recurrences: e.recurrences,
      rateCI: wilsonCI(e.recurrences, e.total),
      sampleFlag: classifySampleFlag(e.total, e.recurrences),
    }));

  const topStatusTags = [...statusTagCounts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 12);

  const avgImpactAbs =
    healthMemoryImpactsAbs.length > 0
      ? healthMemoryImpactsAbs.reduce((s, v) => s + v, 0) / healthMemoryImpactsAbs.length
      : null;

  return {
    generatedAt: new Date().toISOString(),
    config,
    durationMs: Date.now() - tStart,
    totals: {
      scenarioRuns,
      clubSeasons: allClubSeasonIds.size,
      playerSeasons: allPlayerSeasonIds.size,
      totalMinutesExposed,
      totalNewInjuries,
      uniquePlayersInjured: uniquePlayersInjured.size,
      matchInjuries: totalMatchInjuries,
      trainingInjuries: totalTrainingInjuries,
      recurrences: totalRecurrences,
      withAbsence: totalWithAbsence,
      injuriesPerPlayerSeason:
        allPlayerSeasonIds.size > 0 ? totalNewInjuries / allPlayerSeasonIds.size : null,
      injuriesPer1000Min: totalPer1000CI.ratePer1000,
      injuriesPer1000MinCI: totalPer1000CI,
      matchInjuriesPer1000Min: matchPer1000CI.ratePer1000,
      matchInjuriesPer1000MinCI: matchPer1000CI,
      byFamily: totalByFamily,
      bySeverity: totalBySeverity,
      roundsMissedAll: computeDistribution(roundsMissedAll),
      roundsMissedWithAbsence: computeDistribution(roundsMissedWithAbsence),
      sampleFlag: classifySampleFlag(allPlayerSeasonIds.size, totalNewInjuries),
    },
    byDivision: finalizeBuckets(byDivision),
    byFamilyExposure,
    byOriginAndSeverity,
    recovery: {
      clearedInjuriesObserved,
      clinicalRoundsMissedByFamily: {
        muscular: computeDistribution(clinicalMissedByFamily.muscular),
        ligament_joint: computeDistribution(clinicalMissedByFamily.ligament_joint),
        contusion: computeDistribution(clinicalMissedByFamily.contusion),
      },
      clinicalElapsedRoundsByFamily: {
        muscular: computeDistribution(clinicalElapsedByFamily.muscular),
        ligament_joint: computeDistribution(clinicalElapsedByFamily.ligament_joint),
        contusion: computeDistribution(clinicalElapsedByFamily.contusion),
      },
      clinicalRoundsMissedBySeverity: {
        discomfort: computeDistribution(clinicalMissedBySeverity.discomfort),
        monitoring: computeDistribution(clinicalMissedBySeverity.monitoring),
        incapacitating: computeDistribution(clinicalMissedBySeverity.incapacitating),
        long_term: computeDistribution(clinicalMissedBySeverity.long_term),
      },
      gradualReturn: (() => {
        const finalizeRtpSlice = (acc: ReturnType<typeof createRtpSliceAcc>): GradualReturnSlice => ({
          appearances: acc.appearances,
          minutes: computeDistribution(acc.minutes),
          recommendedMinutes: computeDistribution(acc.recommendedMinutes),
          exceededRecommendedMaxMinutes: acc.exceeded,
          exceededRecommendedRateCI: wilsonCI(acc.exceeded, acc.appearances),
          sampleFlag: classifySampleFlag(acc.appearances, acc.exceeded),
        });
        return {
          totalClearancesTracked,
          totalFullClearancesReached,
          clinicalToFullRounds: computeDistribution(clinicalToFullRounds),
          reconditioningRounds: computeDistribution(reconditioningRoundsEst),
          gradualReturnAppearances,
          gradualReturnMinutes: computeDistribution(gradualReturnMinutes),
          exceededRecommendedMaxMinutes,
          exceededRecommendedRateCI: wilsonCI(
            exceededRecommendedMaxMinutes,
            gradualReturnAppearances,
          ),
          sampleFlag: classifySampleFlag(gradualReturnAppearances, exceededRecommendedMaxMinutes),
          byOwnership: {
            userClub: finalizeRtpSlice(rtpUserAcc),
            aiClubs: finalizeRtpSlice(rtpAiAcc),
          },
          byRole: {
            starters: finalizeRtpSlice(rtpStarterAcc),
            bench: finalizeRtpSlice(rtpBenchAcc),
          },
        };
      })(),
      recurrenceByBodyArea,
    },
    squadManagement: {
      userClubSubstitutions: finalizeSubAcc(userSubs),
      aiClubSubstitutions: finalizeSubAcc(aiSubs),
      userClubLoad: finalizeLoadAcc(userLoad),
      aiClubLoadSampled: finalizeLoadAcc(aiLoad),
      loadSamplingNote:
        'Para manter o custo computacional viável, métricas pré-rodada de carga física/descanso de titulares foram coletadas no clube do usuário e em 1 clube representativo de cada divisão brasileira (br_a..br_d). Substituições foram coletadas em 100% dos relatórios de partida.',
    },
    institutional: {
      byTrainingLevel: finalizeBuckets(byTraining),
      byHealthParkLevel: finalizeBuckets(byHealthPark),
      byFitnessCoachTier: finalizeBuckets(byFitnessTier),
      byDoctorTier: finalizeBuckets(byDoctorTier),
      byPhysioTier: finalizeBuckets(byPhysioTier),
      byCapacityLabel: finalizeBuckets(byCapacity),
      byClubOwnership: finalizeBuckets(byOwnership),
      staffPayrollUserRuns,
      aiPayrollNote:
        'Clubes controlados pela IA não possuem array persistido de funcionários (`staff`) nem folha salarial executiva; o impacto financeiro real via `computeWeeklyStaffPayroll()` está disponível exclusivamente para o clube do usuário.',
    },
    behavior: {
      totalPlayerRoundsObserved,
      playerRoundsWithMedicalPsychology,
      uniquePlayersWithMedicalPsychology: uniquePlayersWithMedPsych.size,
      reinjuryFear: buildBehaviorDimStats(fearValues, playerRoundsWithMedicalPsychology),
      returnAnxiety: buildBehaviorDimStats(anxietyValues, playerRoundsWithMedicalPsychology),
      absenceFrustration: buildBehaviorDimStats(
        frustrationValues,
        playerRoundsWithMedicalPsychology,
      ),
      physicalConfidence: buildBehaviorDimStats(
        physicalConfidenceValues,
        playerRoundsWithMedicalPsychology,
      ),
      physicalConfidenceDeltaFromFirstSeen: computeDistribution(physicalConfidenceDeltas),
      moraleWhileInjured: computeDistribution(moraleWhileInjured),
      moraleWhilePostInjuryPsych: computeDistribution(moraleWhilePostInjuryPsych),
      moraleWhileHealthyBaseline: computeDistribution(moraleWhileHealthyBaseline),
      returnManagementPerceptionCounts: perceptionCounts,
      topStatusTags,
      byPersonality: {
        resilience: finalizePersonalityBuckets(byResilience),
        ambition: finalizePersonalityBuckets(byAmbition),
        composure: finalizePersonalityBuckets(byComposure),
        traits: finalizePersonalityBuckets(byTraits),
      },
      healthMemories: {
        totalInstancesEndOfSeason: healthMemoriesTotalInstances,
        uniqueMemoryIds: uniqueHealthMemoryIds.size,
        duplicateIdCount: duplicateHealthMemoryIds,
        bySentiment: healthMemoryBySentiment,
        avgImpactAbs,
      },
      sampleFlag: classifySampleFlag(
        playerRoundsWithMedicalPsychology,
        uniquePlayersWithMedPsych.size,
      ),
    },
    perSeedSummaries,
    methodologyNotes: {
      brierScoreComputed: false,
      usesCanonicalResolveClubMedicalSupport: true,
      usesCanonicalComputeWeeklyStaffPayroll: true,
      longitudinalDependenceWarning:
        'ICs de Wilson (95%) e de Poisson/Byar (95%) assumem tentativas independentes. Como os mesmos atletas e clubes aparecem em múltiplas rodadas, a incerteza real é maior; avalie sempre em conjunto com a variabilidade entre seeds.',
      nonCausalWarning:
        'Comparações entre níveis de CT, ratings de staff, clubes IA vs. usuário e traços de personalidade são estritamente observacionais (correlação, não causalidade), sujeitas a confundidores como reputação, elenco, força da liga e calendário.',
      computationalLimitsNote:
        'Cada temporada completa simula 92 clubes e todas as competições oficiais via motor determinístico real (`seasonEngine` + `matchSimulationEngine`). Clubes de IA não contratam/demitem staff médico dinamicamente nem constroem Parque de Saúde.',
    },
  };
}

// ---------------------------------------------------------------------------
// Markdown formatter
// ---------------------------------------------------------------------------

function fmtNum(v: number | null, digits = 2): string {
  if (v === null || !Number.isFinite(v)) return 'n/d';
  return v.toFixed(digits);
}

function fmtRateCI(ci: RatePer1000CI, digits = 2): string {
  if (ci.ratePer1000 === null || ci.low === null || ci.high === null) return 'n/d';
  return `${ci.ratePer1000.toFixed(digits)} [${ci.low.toFixed(digits)}, ${ci.high.toFixed(digits)}]`;
}

function fmtDist(d: DistributionSummary, digits = 2): string {
  if (d.n === 0) return 'n=0';
  return `n=${d.n} | méd=${fmtNum(d.mean, digits)} | med=${fmtNum(d.median, digits)} | p90=${fmtNum(d.p90, digits)} [${fmtNum(d.min, 0)}..${fmtNum(d.max, 0)}]`;
}

function exposureTableRows(rows: ExposureStratumStats[]): string[] {
  const lines = [
    '| Estrato | Clubes-t | Jog.-t | Min. | Lesões | P/T | /Jog.-t | /1.000 min (IC95%*) | Recorr. | Aus. méd/med | Flag |',
    '|---|---:|---:|---:|---:|---|---:|---|---:|---|---|',
  ];
  for (const r of rows) {
    lines.push(
      `| ${r.key} | ${r.clubSeasons} | ${r.playerSeasons} | ${r.minutesExposed} | ${r.injuries} | ${r.matchInjuries}/${r.trainingInjuries} | ${fmtNum(r.injuriesPerPlayerSeason, 2)} | ${fmtRateCI(r.injuriesPer1000MinCI, 2)} | ${r.recurrences} (${formatPct(r.recurrenceRate?.point ?? null, 1)}) | ${fmtNum(r.recoveryRounds.mean, 2)}/${fmtNum(r.recoveryRounds.median, 1)} | ${r.sampleFlag} |`,
    );
  }
  return lines;
}

export function formatLongTermMedicalAuditMarkdown(report: LongTermMedicalAuditReport): string {
  const lines: string[] = [];
  const t = report.totals;

  lines.push(`# Auditoria Estatística de Longo Prazo — Etapa 7.8A (${report.config.label})`);
  lines.push('');
  lines.push(`- **Execuções:** ${t.scenarioRuns} seed-temporadas | ${t.clubSeasons} clube-temporadas | ${t.playerSeasons} jogador-temporadas | Tempo: ${(report.durationMs / 1000).toFixed(2)}s`);
  lines.push(`- **Exposição total:** ${t.totalMinutesExposed} minutos em partidas oficiais`);
  lines.push(`- **Lesões totais:** ${t.totalNewInjuries} (${t.uniquePlayersInjured} jogadores únicos afetados) | Partida: ${t.matchInjuries} | Treino: ${t.trainingInjuries} | Recorrências: ${t.recurrences} | Com ausência (>0r): ${t.withAbsence}`);
  lines.push(`- **Taxas globais:** ${fmtNum(t.injuriesPerPlayerSeason, 3)} lesões/jogador-temporada | Total: ${fmtRateCI(t.injuriesPer1000MinCI)} /1.000 min | Apenas partida: ${fmtRateCI(t.matchInjuriesPer1000MinCI)} /1.000 min`);
  lines.push(`- **Rodadas perdidas (todas):** ${fmtDist(t.roundsMissedAll)}`);
  lines.push(`- **Rodadas perdidas (apenas >0r):** ${fmtDist(t.roundsMissedWithAbsence)}`);
  lines.push('');
  lines.push(`> ${report.methodologyNotes.longitudinalDependenceWarning}`);
  lines.push(`> ${report.methodologyNotes.nonCausalWarning}`);
  lines.push('');

  lines.push('## 1. Lesões por Família');
  lines.push('| Família | Lesões | Part./Treino | /Jog.-t | /1.000 min (IC95%*) | Recorrências (IC95%*) | Rodadas perdidas | Flag |');
  lines.push('|---|---:|---|---:|---|---|---|---|');
  for (const f of report.byFamilyExposure) {
    lines.push(
      `| ${f.family} | ${f.injuries} | ${f.matchInjuries}/${f.trainingInjuries} | ${fmtNum(f.perPlayerSeason, 3)} | ${fmtRateCI(f.per1000MinCI)} | ${f.recurrences} (${formatCI(f.recurrenceRateCI, 1)}) | ${fmtDist(f.roundsMissed)} | ${f.sampleFlag} |`,
    );
  }
  lines.push('');

  lines.push('## 2. Origem × Gravidade');
  lines.push('| Origem | Gravidade | N | % do total (IC95%*) | Rodadas perdidas | Flag |');
  lines.push('|---|---|---:|---|---|---|');
  for (const os of report.byOriginAndSeverity) {
    lines.push(
      `| ${os.origin} | ${os.severity} | ${os.count} | ${formatCI(os.shareOfTotalCI, 1)} | ${fmtDist(os.roundsMissed)} | ${os.sampleFlag} |`,
    );
  }
  lines.push('');

  lines.push('## 3. Lesões por Divisão');
  lines.push(...exposureTableRows(report.byDivision));
  lines.push('');

  lines.push('## 4. Recuperação, Recondicionamento e Recorrência');
  lines.push(`- **Altas clínicas observadas:** ${report.recovery.clearedInjuriesObserved}`);
  for (const fam of ALL_FAMILIES) {
    lines.push(`- **${fam} (roundsMissed):** ${fmtDist(report.recovery.clinicalRoundsMissedByFamily[fam])} | **tempo decorrido (rodadas):** ${fmtDist(report.recovery.clinicalElapsedRoundsByFamily[fam])}`);
  }
  for (const sev of ALL_SEVERITIES) {
    lines.push(`- **Gravidade ${sev} (roundsMissed):** ${fmtDist(report.recovery.clinicalRoundsMissedBySeverity[sev])}`);
  }
  const gr = report.recovery.gradualReturn;
  lines.push(`- **Retorno progressivo:** ${gr.totalClearancesTracked} altas acompanhadas | ${gr.totalFullClearancesReached} atingiram liberação plena | Tempo alta clínica → plena: ${fmtDist(gr.clinicalToFullRounds)} | Estimativa inicial RTP: ${fmtDist(gr.reconditioningRounds)}`);
  lines.push(`- **Minutos durante retorno gradual:** ${gr.gradualReturnAppearances} atuações | ${fmtDist(gr.gradualReturnMinutes)} | Acima do limite recomendado: ${gr.exceededRecommendedMaxMinutes} (${formatCI(gr.exceededRecommendedRateCI, 1)}) | Flag: ${gr.sampleFlag}`);
  const fmtRtpSlice = (label: string, s: GradualReturnSlice) =>
    `- **RTP (${label}):** ${s.appearances} atuações | jogados: ${fmtDist(s.minutes)} | rec.: ${fmtDist(s.recommendedMinutes)} | acima do limite: ${s.exceededRecommendedMaxMinutes} (${formatCI(s.exceededRecommendedRateCI, 1)}) | Flag: ${s.sampleFlag}`;
  lines.push(fmtRtpSlice('Usuário', gr.byOwnership.userClub));
  lines.push(fmtRtpSlice('Clubes IA', gr.byOwnership.aiClubs));
  lines.push(fmtRtpSlice('Titulares', gr.byRole.starters));
  lines.push(fmtRtpSlice('Reservas', gr.byRole.bench));
  lines.push('');
  lines.push('| Família | Região | Total | Recorrências | Taxa (IC95%*) | Flag |');
  lines.push('|---|---|---:|---:|---|---|');
  for (const a of report.recovery.recurrenceByBodyArea.slice(0, 15)) {
    lines.push(`| ${a.family} | ${a.bodyArea} | ${a.total} | ${a.recurrences} | ${formatCI(a.rateCI, 1)} | ${a.sampleFlag} |`);
  }
  lines.push('');

  lines.push('## 5. Gestão de Elenco e Substituições');
  const us = report.squadManagement.userClubSubstitutions;
  const ais = report.squadManagement.aiClubSubstitutions;
  lines.push('| Grupo | Slots jogo | Subs exec. | Prev. médica | Prev. física | Prev. amarelo | Tát./outras | Por lesão | Cedo/fricção |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|');
  lines.push(`| Clube Usuário | ${us.totalFixtureTeamSlots} | ${us.totalExecutedSubs} | ${us.preventiveMedicalSubs} | ${us.preventiveFitnessSubs} | ${us.preventiveYellowSubs} | ${us.tacticalOrOtherSubs} | ${us.injuryForcedSubs} | ${us.earlyFrictionSubs} |`);
  lines.push(`| Clubes IA | ${ais.totalFixtureTeamSlots} | ${ais.totalExecutedSubs} | ${ais.preventiveMedicalSubs} | ${ais.preventiveFitnessSubs} | ${ais.preventiveYellowSubs} | ${ais.tacticalOrOtherSubs} | ${ais.injuryForcedSubs} | ${ais.earlyFrictionSubs} |`);
  lines.push('');
  const ul = report.squadManagement.userClubLoad;
  const ail = report.squadManagement.aiClubLoadSampled;
  lines.push(`- **Distribuição de níveis de carga (Usuário):** ${JSON.stringify(ul.byLoadLevelCounts)}`);
  lines.push(`- **Carga alta (Usuário):** ${ul.highLoadPlayedCount}/${ul.highLoadPlayerRounds} (${formatCI(ul.highLoadPlayRateCI, 1)}) jogaram | Minutos: ${fmtDist(ul.highLoadMinutesWhenPlayed)} | Normal/Atenção: ${ul.normalLoadPlayedCount}/${ul.normalLoadPlayerRounds} (${formatCI(ul.normalLoadPlayRateCI, 1)}) | Min: ${fmtDist(ul.normalLoadMinutesWhenPlayed)}`);
  lines.push(`- **Titulares poupados (Usuário):** Jogos comuns ${ul.regularStarterRestedOrdinary}/${ul.regularStarterRoundsOrdinary} (${formatCI(ul.regularStarterRestRateOrdinaryCI, 1)}) | Jogos decisivos/copa ${ul.regularStarterRestedImportant}/${ul.regularStarterRoundsImportant} (${formatCI(ul.regularStarterRestRateImportantCI, 1)})`);
  lines.push(`- **Distribuição de níveis de carga (IA amostrada):** ${JSON.stringify(ail.byLoadLevelCounts)}`);
  lines.push(`- **Carga alta (IA amostrada):** ${ail.highLoadPlayedCount}/${ail.highLoadPlayerRounds} (${formatCI(ail.highLoadPlayRateCI, 1)}) jogaram | Minutos: ${fmtDist(ail.highLoadMinutesWhenPlayed)} | Normal/Atenção: ${ail.normalLoadPlayedCount}/${ail.normalLoadPlayerRounds} (${formatCI(ail.normalLoadPlayRateCI, 1)}) | Titulares poupados comuns ${ail.regularStarterRestedOrdinary}/${ail.regularStarterRoundsOrdinary} | decisivos ${ail.regularStarterRestedImportant}/${ail.regularStarterRoundsImportant}`);
  lines.push('');

  lines.push('## 6. Estrutura Institucional (Etapa 7.6) e Financeiro');
  lines.push('### Por Nível de CT');
  lines.push(...exposureTableRows(report.institutional.byTrainingLevel));
  lines.push('');
  lines.push('### Por Rating do Preparador Físico');
  lines.push(...exposureTableRows(report.institutional.byFitnessCoachTier));
  lines.push('');
  lines.push('### Por Rating do Médico do Clube');
  lines.push(...exposureTableRows(report.institutional.byDoctorTier));
  lines.push('');
  lines.push('### Por Rating do Fisioterapeuta');
  lines.push(...exposureTableRows(report.institutional.byPhysioTier));
  lines.push('');
  lines.push('### Por Capacidade Médica Institucional');
  lines.push(...exposureTableRows(report.institutional.byCapacityLabel));
  lines.push('');
  lines.push('### Usuário vs. Clubes IA');
  lines.push(...exposureTableRows(report.institutional.byClubOwnership));
  lines.push('');
  lines.push('### Folha Salarial de Staff (clube do usuário, via `computeWeeklyStaffPayroll`)');
  lines.push('| Clube | Liga | Seed | Temp. | Rod. | Sem. Total | Sem. Médica (%) | Acum. Staff | Acum. Médica | PF/Méd/Fis | CT/HP |');
  lines.push('|---|---|---:|---:|---:|---:|---|---:|---:|---|---|');
  for (const sp of report.institutional.staffPayrollUserRuns) {
    lines.push(
      `| ${sp.userClubId} | ${sp.leagueId} | ${sp.seed} | ${sp.season} | ${sp.roundsObserved} | ${sp.weeklyTotalStaffPayroll.toFixed(0)} | ${sp.weeklyMedicalOnlyWage.toFixed(0)} (${formatPct(sp.medicalShareOfStaffPayroll, 1)}) | ${sp.cumulativeSeasonStaffPayroll.toFixed(0)} | ${sp.cumulativeSeasonMedicalPayroll.toFixed(0)} | ${sp.fitnessCoachRating ?? '—'}/${sp.doctorRating ?? '—'}/${sp.physioRating ?? '—'} | ${sp.trainingLevel}/${sp.healthParkLevel} |`,
    );
  }
  lines.push('');

  lines.push('## 7. Comportamento e Psicologia da Saúde (Etapa 7.7)');
  const b = report.behavior;
  lines.push(`- **Observações:** ${b.playerRoundsWithMedicalPsychology}/${b.totalPlayerRoundsObserved} jogador-rodadas com psicologia médica ativa (${b.uniquePlayersWithMedicalPsychology} jogadores únicos)`);
  lines.push(`- **Receio de recidiva (\`reinjuryFear\`):** ${fmtDist(b.reinjuryFear.values)} | ≥15: ${b.reinjuryFear.countGe15} | ≥25: ${b.reinjuryFear.countGe25} (${formatCI(b.reinjuryFear.pctGe25CI, 1)}) | ≥50: ${b.reinjuryFear.countGe50}`);
  lines.push(`- **Ansiedade de retorno (\`returnAnxiety\`):** ${fmtDist(b.returnAnxiety.values)} | ≥15: ${b.returnAnxiety.countGe15} | ≥25: ${b.returnAnxiety.countGe25} (${formatCI(b.returnAnxiety.pctGe25CI, 1)}) | ≥50: ${b.returnAnxiety.countGe50}`);
  lines.push(`- **Frustração por ausência (\`absenceFrustration\`):** ${fmtDist(b.absenceFrustration.values)} | ≥15: ${b.absenceFrustration.countGe15} | ≥25: ${b.absenceFrustration.countGe25} (${formatCI(b.absenceFrustration.pctGe25CI, 1)}) | ≥50: ${b.absenceFrustration.countGe50}`);
  lines.push(`- **Confiança física (\`physicalConfidence\`):** ${fmtDist(b.physicalConfidence.values)} | Delta vs. 1ª obs.: ${fmtDist(b.physicalConfidenceDeltaFromFirstSeen)}`);
  lines.push(`- **Moral (observacional):** Lesionado ${fmtDist(b.moraleWhileInjured)} | Pós-lesão psic. ${fmtDist(b.moraleWhilePostInjuryPsych)} | Baseline saudável ${fmtDist(b.moraleWhileHealthyBaseline)}`);
  lines.push(`- **Memórias \`saude\` (fim de temp.):** ${b.healthMemories.totalInstancesEndOfSeason} instâncias | ${b.healthMemories.uniqueMemoryIds} únicas | ${b.healthMemories.duplicateIdCount} duplicadas | |impacto| médio: ${fmtNum(b.healthMemories.avgImpactAbs, 1)} | sentimentos: ${JSON.stringify(b.healthMemories.bySentiment)}`);
  lines.push(`- **Percepção da gestão de retorno:** ${JSON.stringify(b.returnManagementPerceptionCounts)}`);
  lines.push('');

  lines.push('## 8. Resumo Individual por Seed/Temporada');
  lines.push('| Clube Usuário | Liga | Seed | Temp. | Rod. | Clubes | Jog.-t | Min. | Lesões (P/T) | /1.000 min | Recorr. | Tempo (s) |');
  lines.push('|---|---|---:|---:|---:|---:|---:|---:|---|---:|---:|---:|');
  for (const s of report.perSeedSummaries) {
    lines.push(
      `| ${s.userClubId} | ${s.userLeagueId} | ${s.seed} | ${s.season} | ${s.roundsPlayed} | ${s.clubsObserved} | ${s.playerSeasons} | ${s.totalMinutes} | ${s.totalInjuries} (${s.matchInjuries}/${s.trainingInjuries}) | ${fmtNum(s.injuriesPer1000Min, 2)} | ${s.recurrences} | ${(s.durationMs / 1000).toFixed(1)} |`,
    );
  }
  lines.push('');

  return lines.join('\n');
}
