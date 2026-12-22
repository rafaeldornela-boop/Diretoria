import type {
  ClubEmployee,
  ClubStaffCoach,
  FormationKey,
  GameState,
  Player,
} from '../types/game';
import type { PreMatchMedicalAdvisory } from '../types/coachDecision';
import {
  ensureCoachCompetencies,
  ensureCoachPersonalityTraits,
} from './coachDecisionInfrastructure';
import { isPlayerUnavailableDueToInjury } from './injuryEngine';
import { isPlayerUnavailableBehaviorally } from './playerBehaviorEngine';
import { createMatchRng, deriveMatchSeed } from './matchSeed';
import {
  evaluatePlayerMedicalIntelligence,
  type AdvisoryRecommendation,
  type AssessmentConfidence,
  type PlayerMedicalIntelligenceReport,
} from './medicalIntelligenceEngine';
import {
  autoPickBestLineup,
  FORMATION_SLOTS,
  getPositionFitFactor,
} from './tacticsEngine';
import {
  assessPlayerPhysicalLoad,
  createEmptyRecentLoadExposure,
  type PhysicalLoadLevel,
  type PhysicalLoadRecommendation,
  type PlayerPhysicalLoadAssessment,
  type RecentPlayerLoadExposure,
  type TrainingLoadGuidance,
} from './physicalLoadEngine';
import {
  assessPlayerReturnToPlay,
  toPreMatchReturnToPlayAdvisory,
  type ReconditioningPhase,
  type ReturnToPlayAssessment,
  type SportClearanceStatus,
} from './returnToPlayEngine';
import { isSeniorSquadPlayer } from './worldPopulationEngine';

const DEFAULT_WORLD_SEED = 2026;
const MAX_PREVENTIVE_CAUTION_PENALTY = 11.0;

const RECOMMENDATION_CAUTION_POINTS: Record<AdvisoryRecommendation, number> = {
  liberado: 0,
  observar: 1.2,
  restringir_carga: 4.0,
  preservar: 8.0,
  avaliacao_dm: 9.5,
  tratamento_dm: 11.0,
};

const MEDICAL_CONFIDENCE_MULT: Record<AssessmentConfidence, number> = {
  baixa: 0.45,
  media: 0.72,
  alta: 1.0,
};

const COACH_CONFIDENCE_MULT: Record<AssessmentConfidence, number> = {
  baixa: 0.65,
  media: 0.85,
  alta: 1.0,
};

export interface RecentMatchMinutesExtraction {
  minutesByPlayerId: Record<string, number>;
  sourceFixtureId: string | null;
  sourceSeason: number | null;
  sourceRound: number | null;
  /** Always single-match-report scope — never cumulative multi-round load. */
  scope: 'last_match_report_only' | 'unavailable';
}

export interface PreventiveLineupDecisionNote {
  playerId: string;
  playerName: string;
  position: Player['position'];
  overall: number;
  selectedAsStarter: boolean;
  medicalRecommendation: AdvisoryRecommendation | null;
  medicalConfidence: AssessmentConfidence | null;
  coachRecommendation: AdvisoryRecommendation | null;
  cautionPenaltyApplied: number;
  rotatedInFavorOfId?: string;
  physicalLoadLevel?: PhysicalLoadLevel;
  physicalLoadRecommendation?: PhysicalLoadRecommendation;
  trainingGuidance?: TrainingLoadGuidance;
  returnToPlayPhase?: ReconditioningPhase;
  sportClearance?: SportClearanceStatus;
  recommendedMaxMinutes?: number;
}

export interface DelegatedCoachLineupResult {
  starterIds: string[];
  benchIds: string[];
  decisions: PreventiveLineupDecisionNote[];
  reportsEvaluatedCount: number;
  recentMinutesSource: RecentMatchMinutesExtraction;
  fallbackUsed: boolean;
  /** Immutable pre-match advisory map reused by match substitutions (zero recalculation). */
  preMatchMedicalAdvisoriesByPlayerId: Record<string, PreMatchMedicalAdvisory>;
  /** Read-only preventive physical load assessments evaluated alongside medical reports. */
  physicalLoadByPlayerId?: Record<string, PlayerPhysicalLoadAssessment>;
  /** Read-only post-injury return-to-play assessments (Etapa 7.5). */
  returnToPlayByPlayerId?: Record<string, ReturnToPlayAssessment>;
}

/**
 * Projects a full medical intelligence report into the compact, frozen read-only
 * structure accepted by the official match simulation snapshots.
 */
export function toPreMatchMedicalAdvisory(
  report: PlayerMedicalIntelligenceReport,
  returnToPlay?: ReturnToPlayAssessment | null,
): PreMatchMedicalAdvisory {
  const fact = report.medicalAssessment.confirmedInjury;
  const mildSeverity =
    fact && !fact.unavailableForMatch && (fact.severity === 'discomfort' || fact.severity === 'monitoring')
      ? fact.severity
      : undefined;
  const rtpAdvisory = toPreMatchReturnToPlayAdvisory(returnToPlay);
  return Object.freeze({
    medicalRiskLevel: report.medicalAssessment.riskLevel,
    medicalRecommendation: report.medicalAssessment.recommendation,
    medicalConfidence: report.medicalAssessment.confidence,
    coachRiskLevel: report.coachAssessment.riskLevel,
    coachRecommendation: report.coachAssessment.recommendation,
    coachConfidence: report.coachAssessment.confidence,
    ...(mildSeverity ? { confirmedMildInjurySeverity: mildSeverity } : {}),
    ...(rtpAdvisory ? { returnToPlay: rtpAdvisory } : {}),
    advisoryOnly: true as const,
  });
}

/**
 * Evaluates pre-match medical advisories ONCE per specified player (e.g., manual user lineup
 * starters/bench) without altering lineup selection.
 */
export function buildPreMatchMedicalAdvisoriesForSquad(params: {
  players: Player[];
  clubId: string;
  season: number;
  round: number;
  coach: ClubStaffCoach;
  trainingLevel?: number;
  healthParkLevel?: number;
  fitnessCoach?: Pick<ClubEmployee, 'name' | 'rating' | 'trust' | 'specialty'> | null;
  doctor?: Pick<ClubEmployee, 'name' | 'rating' | 'trust' | 'specialty'> | null;
  physio?: Pick<ClubEmployee, 'name' | 'rating' | 'trust' | 'specialty'> | null;
  recentMatchMinutesByPlayerId?: Record<string, number>;
  postClearanceAppearancesByPlayerId?: Readonly<Record<string, number>>;
  worldSeed?: number;
}): Record<string, PreMatchMedicalAdvisory> {
  const advisories: Record<string, PreMatchMedicalAdvisory> = {};
  const normalizedCoach = ensureCoachPersonalityTraits(ensureCoachCompetencies(params.coach));
  const worldSeed = params.worldSeed ?? DEFAULT_WORLD_SEED;
  for (const player of params.players) {
    try {
      const report = evaluatePlayerMedicalIntelligence({
        player,
        season: params.season,
        round: params.round,
        clubId: params.clubId,
        trainingLevel: params.trainingLevel,
        healthParkLevel: params.healthParkLevel,
        fitnessCoach: params.fitnessCoach ?? null,
        doctor: params.doctor ?? null,
        physio: params.physio ?? null,
        coach: normalizedCoach,
        recentMatchMinutes: params.recentMatchMinutesByPlayerId?.[player.id] ?? 0,
        worldSeed,
      });
      const rtp = assessPlayerReturnToPlay({
        player,
        season: params.season,
        round: params.round,
        trainingLevel: params.trainingLevel,
        hasFitnessCoach: Boolean(params.fitnessCoach),
        healthParkLevel: params.healthParkLevel,
        fitnessCoachRating: params.fitnessCoach?.rating ?? null,
        doctorRating: params.doctor?.rating ?? null,
        physioRating: params.physio?.rating ?? null,
        recentPostClearanceAppearances: params.postClearanceAppearancesByPlayerId?.[player.id] ?? 0,
      });
      advisories[player.id] = toPreMatchMedicalAdvisory(report, rtp);
    } catch {
      // Skip safely without blocking match simulation
    }
  }
  return advisories;
}

export interface SelectDelegatedCoachLineupInput {
  squadPlayers: Player[];
  formation: FormationKey;
  clubId: string;
  season: number;
  round: number;
  coach: ClubStaffCoach;
  trainingLevel?: number;
  healthParkLevel?: number;
  fitnessCoach?: Pick<ClubEmployee, 'name' | 'rating' | 'trust' | 'specialty'> | null;
  doctor?: Pick<ClubEmployee, 'name' | 'rating' | 'trust' | 'specialty'> | null;
  physio?: Pick<ClubEmployee, 'name' | 'rating' | 'trust' | 'specialty'> | null;
  recentMatchMinutesByPlayerId?: Record<string, number>;
  recentMinutesSource?: RecentMatchMinutesExtraction;
  /**
   * Optional real multi-round exposure map extracted from played fixture MatchReports
   * (Etapa 7.4.3). When omitted or empty, delegated lineup matches Etapa 7.4.2A exactly.
   */
  recentExposureByPlayerId?: Readonly<Record<string, RecentPlayerLoadExposure>>;
  /**
   * Optional real post-clearance appearances map extracted from played fixture MatchReports
   * (Etapa 7.5). When omitted, return-to-play progresses strictly by rounds elapsed.
   */
  postClearanceAppearancesByPlayerId?: Readonly<Record<string, number>>;
  isKnockout?: boolean;
  isHighStakes?: boolean;
  worldSeed?: number;
  /**
   * Optional pre-evaluated medical reports map (primarily for unit tests or callers
   * that already computed reports). Pass `null` explicitly to simulate absence of
   * medical intelligence and trigger the exact `autoPickBestLineup()` fallback.
   */
  medicalReportsByPlayerId?: Record<string, PlayerMedicalIntelligenceReport | null> | null;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/**
 * Extracts strictly single-round match minutes from the user club's latest played
 * MatchReport (same season, round >= currentRound - 1).
 *
 * Limitation: GameState does not persist rolling multi-round minutes history per player;
 * this helper intentionally never fabricates history nor substitutes cumulative seasonStats.minutes.
 */
export function extractRecentMatchMinutesFromLastReport(
  state: Pick<GameState, 'userClubId' | 'season' | 'currentRound' | 'lastMatchResult' | 'fixtures'>,
): RecentMatchMinutesExtraction {
  const lastUserFixture =
    state.lastMatchResult &&
    (state.lastMatchResult.homeClubId === state.userClubId ||
      state.lastMatchResult.awayClubId === state.userClubId)
      ? state.lastMatchResult
      : [...(state.fixtures || [])]
          .filter(
            (f) =>
              f.played &&
              (f.homeClubId === state.userClubId || f.awayClubId === state.userClubId),
          )
          .sort((a, b) => b.round - a.round)[0] || null;

  const minutesByPlayerId: Record<string, number> = {};
  if (
    lastUserFixture?.played &&
    lastUserFixture.report?.players &&
    lastUserFixture.report.season === state.season &&
    lastUserFixture.report.round >= state.currentRound - 1
  ) {
    for (const [pid, perf] of Object.entries(lastUserFixture.report.players)) {
      if (perf && typeof perf.minutes === 'number' && Number.isFinite(perf.minutes)) {
        minutesByPlayerId[pid] = Math.max(0, perf.minutes);
      }
    }
    return {
      minutesByPlayerId,
      sourceFixtureId: lastUserFixture.id,
      sourceSeason: lastUserFixture.report.season,
      sourceRound: lastUserFixture.report.round,
      scope: 'last_match_report_only',
    };
  }

  return {
    minutesByPlayerId,
    sourceFixtureId: null,
    sourceSeason: null,
    sourceRound: null,
    scope: 'unavailable',
  };
}

function getBaseCautionPenaltyForReport(
  report: PlayerMedicalIntelligenceReport,
  params: {
    medicalWeight: number;
    coachWeight: number;
    riskToleranceFactor: number;
    stakesFactor: number;
    demandingnessFactor: number;
  },
): { rawCaution: number; mildInjuryBonus: number; scaledCaution: number } {
  const med = report.medicalAssessment;
  const coachEval = report.coachAssessment;

  const medCaution =
    RECOMMENDATION_CAUTION_POINTS[med.recommendation] *
    MEDICAL_CONFIDENCE_MULT[med.confidence];
  const coachCaution =
    RECOMMENDATION_CAUTION_POINTS[coachEval.recommendation] *
    COACH_CONFIDENCE_MULT[coachEval.confidence];

  const rawCaution = params.coachWeight * coachCaution + params.medicalWeight * medCaution;

  let mildInjuryBonus = 0;
  if (med.confirmedInjury && !med.confirmedInjury.unavailableForMatch) {
    mildInjuryBonus = med.confirmedInjury.severity === 'monitoring' ? 4.0 : 2.0;
  }

  const scaledCaution =
    rawCaution * params.riskToleranceFactor * params.stakesFactor * params.demandingnessFactor +
    mildInjuryBonus * params.stakesFactor;

  return { rawCaution, mildInjuryBonus, scaledCaution };
}

/**
 * Isolated deterministic RNG for pre-match delegated coach lineup judgment.
 * Never touches official match simulation RNG or in-match coach decision entropy.
 */
function createLineupDecisionRng(params: {
  clubId: string;
  coachKey: string;
  season: number;
  round: number;
  worldSeed: number;
}): () => number {
  const key = `coach_lineup_med:v1:${params.clubId}:${params.coachKey}:r${params.round}`;
  return createMatchRng(deriveMatchSeed(key, params.season, params.worldSeed));
}

/**
 * Preventive delegated lineup selector for the user club head coach (Etapa 7.4.2A).
 *
 * - Leaves `autoPickBestLineup()` completely untouched for all other flows.
 * - Evaluates `evaluatePlayerMedicalIntelligence()` at most once per eligible player.
 * - Treats medical recommendations strictly as advisory inputs weighted by the coach's
 *   existing personality traits (`riskAppetite`, `adaptability`, `demandingness`),
 *   confidence levels, and competitive stakes (`isKnockout` / `isHighStakes`).
 * - Never vetoes a clinically available player.
 * - Falls back identically to `autoPickBestLineup()` when medical reports are unavailable.
 */
export function selectDelegatedCoachLineup(
  input: SelectDelegatedCoachLineupInput,
): DelegatedCoachLineupResult {
  const recentMinutesSource: RecentMatchMinutesExtraction = input.recentMinutesSource ?? {
    minutesByPlayerId: input.recentMatchMinutesByPlayerId ?? {},
    sourceFixtureId: null,
    sourceSeason: null,
    sourceRound: null,
    scope:
      input.recentMatchMinutesByPlayerId &&
      Object.keys(input.recentMatchMinutesByPlayerId).length > 0
        ? 'last_match_report_only'
        : 'unavailable',
  };

  // Explicit absence of medical evaluation -> safe identical fallback
  if (input.medicalReportsByPlayerId === null) {
    const base = autoPickBestLineup(input.squadPlayers, input.formation, input.round, input.season);
    return {
      ...base,
      decisions: [],
      reportsEvaluatedCount: 0,
      recentMinutesSource,
      fallbackUsed: true,
      preMatchMedicalAdvisoriesByPlayerId: {},
    };
  }

  const slots = FORMATION_SLOTS[input.formation];
  const senior = input.squadPlayers
    .filter((p) => isSeniorSquadPlayer(p))
    .sort((a, b) => b.overall - a.overall);
  const behaviorOnly = senior.filter(
    (p) => !isPlayerUnavailableBehaviorally(p, input.round, input.season),
  );
  const eligible = behaviorOnly.filter((p) => !isPlayerUnavailableDueToInjury(p));
  // Never fall back to medically or behaviorally unavailable players; play short-handed if < 11 eligible
  const available = eligible;

  if (available.length === 0 || !slots || slots.length === 0) {
    const base = autoPickBestLineup(input.squadPlayers, input.formation, input.round, input.season);
    return {
      ...base,
      decisions: [],
      reportsEvaluatedCount: 0,
      recentMinutesSource,
      fallbackUsed: true,
      preMatchMedicalAdvisoriesByPlayerId: {},
    };
  }

  const normalizedCoach = ensureCoachPersonalityTraits(ensureCoachCompetencies(input.coach));
  const traits = normalizedCoach.personalityTraits!;
  const medicalWeight = 0.25 + (traits.adaptability / 100) * 0.45; // 0.25..0.70
  const coachWeight = 1 - medicalWeight;
  const riskToleranceFactor = 1.35 - (traits.riskAppetite / 100) * 0.9; // ~1.34 cautious .. 0.45 bold
  const stakesFactor = input.isKnockout ? 0.52 : input.isHighStakes ? 0.74 : 1.0;
  const demandingnessFactor = 1.12 - (traits.demandingness / 100) * 0.22; // ~1.12..0.90
  const worldSeed = input.worldSeed ?? DEFAULT_WORLD_SEED;
  const coachKey = normalizedCoach.id || normalizedCoach.name || 'user_coach';
  const rng = createLineupDecisionRng({
    clubId: input.clubId,
    coachKey,
    season: input.season,
    round: input.round,
    worldSeed,
  });

  // Evaluate medical intelligence ONCE per eligible player (read-only)
  const reportsById = new Map<string, PlayerMedicalIntelligenceReport>();
  let reportsEvaluatedCount = 0;

  for (const player of available) {
    let report: PlayerMedicalIntelligenceReport | null = null;
    if (input.medicalReportsByPlayerId !== undefined) {
      report = input.medicalReportsByPlayerId[player.id] ?? null;
    } else {
      try {
        report = evaluatePlayerMedicalIntelligence({
          player,
          season: input.season,
          round: input.round,
          clubId: input.clubId,
          trainingLevel: input.trainingLevel,
          healthParkLevel: input.healthParkLevel,
          fitnessCoach: input.fitnessCoach ?? null,
          doctor: input.doctor ?? null,
          physio: input.physio ?? null,
          coach: normalizedCoach,
          recentMatchMinutes: recentMinutesSource.minutesByPlayerId[player.id] ?? 0,
          worldSeed,
        });
        reportsEvaluatedCount += 1;
      } catch {
        report = null;
      }
    }
    if (report) {
      reportsById.set(player.id, report);
    }
  }

  // If zero reports were obtained, preserve exact legacy behavior
  if (reportsById.size === 0) {
    const base = autoPickBestLineup(input.squadPlayers, input.formation, input.round, input.season);
    return {
      ...base,
      decisions: [],
      reportsEvaluatedCount,
      recentMinutesSource,
      fallbackUsed: true,
      preMatchMedicalAdvisoriesByPlayerId: {},
    };
  }

  // Compute bounded advisory caution penalty per player (never a hard veto)
  // Also reuse the already-evaluated medical report to compute preventive physical load once.
  const hasRealExposureMap =
    input.recentExposureByPlayerId !== undefined &&
    Object.keys(input.recentExposureByPlayerId).length > 0;
  const physicalLoadByPlayerId: Record<string, PlayerPhysicalLoadAssessment> = {};
  const returnToPlayByPlayerId: Record<string, ReturnToPlayAssessment> = {};
  const penaltyById = new Map<string, number>();

  for (const player of available) {
    const report = reportsById.get(player.id);
    if (!report) {
      penaltyById.set(player.id, 0);
      continue;
    }

    const rtpAssessment = assessPlayerReturnToPlay({
      player,
      season: input.season,
      round: input.round,
      trainingLevel: input.trainingLevel,
      hasFitnessCoach: Boolean(input.fitnessCoach),
      healthParkLevel: input.healthParkLevel,
      fitnessCoachRating: input.fitnessCoach?.rating ?? null,
      doctorRating: input.doctor?.rating ?? null,
      physioRating: input.physio?.rating ?? null,
      recentPostClearanceAppearances: input.postClearanceAppearancesByPlayerId?.[player.id] ?? 0,
    });
    returnToPlayByPlayerId[player.id] = rtpAssessment;

    const recentExposure = hasRealExposureMap
      ? input.recentExposureByPlayerId?.[player.id] ?? createEmptyRecentLoadExposure()
      : createEmptyRecentLoadExposure();
    const loadAssessment = assessPlayerPhysicalLoad({
      player,
      season: input.season,
      round: input.round,
      recentExposure,
      medicalReport: report,
      returnToPlay: rtpAssessment,
    });
    physicalLoadByPlayerId[player.id] = loadAssessment;

    const { rawCaution, mildInjuryBonus, scaledCaution } = getBaseCautionPenaltyForReport(report, {
      medicalWeight,
      coachWeight,
      riskToleranceFactor,
      stakesFactor,
      demandingnessFactor,
    });
    // Non-overlapping multi-match accumulated exposure caution (0 when <2 fixtures/appearances).
    // Respects coach autonomy via riskToleranceFactor, stakesFactor and demandingnessFactor.
    const rawAccumulatedExposure = Math.min(3.5, loadAssessment.accumulatedExposureBonus * 0.14);
    const scaledAccumulatedExposure =
      rawAccumulatedExposure * riskToleranceFactor * stakesFactor * demandingnessFactor;

    // Gradual post-injury return-to-play caution (advisory only, NEVER a hard veto).
    let rawRtpCaution = 0;
    if (rtpAssessment.needsReconditioning && rtpAssessment.isClinicallyCleared) {
      if (rtpAssessment.reconditioningPhase === 'recondicionamento_inicial') {
        rawRtpCaution = rtpAssessment.cautionLevel === 'alta' ? 7.0 : 5.5;
      } else if (rtpAssessment.reconditioningPhase === 'recondicionamento_progressivo') {
        rawRtpCaution = 3.2;
      } else if (rtpAssessment.reconditioningPhase === 'liberado_progressivo') {
        rawRtpCaution = 1.4;
      }
    }
    const scaledRtpCaution =
      rawRtpCaution * riskToleranceFactor * stakesFactor * demandingnessFactor;

    if (
      rawCaution === 0 &&
      mildInjuryBonus === 0 &&
      rawAccumulatedExposure === 0 &&
      rawRtpCaution === 0
    ) {
      penaltyById.set(player.id, 0);
      continue;
    }
    // Small deterministic coach-judgment variation (±0.9 OVR pts) ONLY when a signal exists,
    // so fully cleared squads stay strictly identical to autoPickBestLineup().
    const jitter = (rng() * 2 - 1) * 0.9 * stakesFactor;
    const bounded = clamp(
      scaledCaution + scaledAccumulatedExposure + scaledRtpCaution + jitter,
      0,
      MAX_PREVENTIVE_CAUTION_PENALTY,
    );
    penaltyById.set(player.id, Math.round(bounded * 100) / 100);
  }

  // Keep original overall-sorted baseline to identify when medical advice caused a rotation
  const baseline = autoPickBestLineup(input.squadPlayers, input.formation, input.round, input.season);
  const baselineStarterSet = new Set(baseline.starterIds);

  const rankByEffectiveOverall = (p: Player): number =>
    p.overall - (penaltyById.get(p.id) ?? 0);

  const sortedForSelection = [...available].sort((a, b) => {
    const diff = rankByEffectiveOverall(b) - rankByEffectiveOverall(a);
    if (Math.abs(diff) > 1e-9) return diff;
    if (b.overall !== a.overall) return b.overall - a.overall;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const used = new Set<string>();
  const starterIds: string[] = new Array(slots.length);

  // First pass: exact position match ordered by effective score (overall - bounded caution)
  slots.forEach((slot, idx) => {
    const match = sortedForSelection.find(
      (p) => !used.has(p.id) && p.position === slot.position,
    );
    if (match) {
      starterIds[idx] = match.id;
      used.add(match.id);
    }
  });

  // Second pass: best fit by compatibility weighted by effective score
  slots.forEach((slot, idx) => {
    if (!starterIds[idx]) {
      let bestPlayer: Player | null = null;
      let bestScore = -Infinity;
      for (const p of sortedForSelection) {
        if (used.has(p.id)) continue;
        const fit = getPositionFitFactor(p, slot.position);
        const penalty = penaltyById.get(p.id) ?? 0;
        const score = p.overall * fit - penalty;
        if (score > bestScore) {
          bestScore = score;
          bestPlayer = p;
        }
      }
      if (bestPlayer) {
        starterIds[idx] = bestPlayer.id;
        used.add(bestPlayer.id);
      }
    }
  });

  // Bench: keeps rotated-but-available players eligible as emergency cover on the bench
  const benchIds = [...available]
    .filter((p) => !used.has(p.id))
    .sort((a, b) => {
      const diff = (b.overall - (penaltyById.get(b.id) ?? 0) * 0.5) - (a.overall - (penaltyById.get(a.id) ?? 0) * 0.5);
      if (Math.abs(diff) > 1e-9) return diff;
      if (b.overall !== a.overall) return b.overall - a.overall;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    })
    .slice(0, 7)
    .map((p) => p.id);

  const compactStarterIds = starterIds.filter(Boolean);
  const selectedStarterSet = new Set(compactStarterIds);
  const decisions: PreventiveLineupDecisionNote[] = available
    .filter((p) => (penaltyById.get(p.id) ?? 0) > 0 || (baselineStarterSet.has(p.id) && !selectedStarterSet.has(p.id)))
    .map((p) => {
      const report = reportsById.get(p.id) ?? null;
      let rotatedInFavorOfId: string | undefined;
      if (baselineStarterSet.has(p.id) && !selectedStarterSet.has(p.id)) {
        const baselineIdx = baseline.starterIds.indexOf(p.id);
        if (baselineIdx >= 0 && starterIds[baselineIdx] && starterIds[baselineIdx] !== p.id) {
          rotatedInFavorOfId = starterIds[baselineIdx];
        }
      }
      const loadAssessment = physicalLoadByPlayerId[p.id];
      const rtpAssessment = returnToPlayByPlayerId[p.id];
      return {
        playerId: p.id,
        playerName: p.name,
        position: p.position,
        overall: p.overall,
        selectedAsStarter: selectedStarterSet.has(p.id),
        medicalRecommendation: report?.medicalAssessment.recommendation ?? null,
        medicalConfidence: report?.medicalAssessment.confidence ?? null,
        coachRecommendation: report?.coachAssessment.recommendation ?? null,
        cautionPenaltyApplied: penaltyById.get(p.id) ?? 0,
        ...(rotatedInFavorOfId ? { rotatedInFavorOfId } : {}),
        ...(loadAssessment
          ? {
              physicalLoadLevel: loadAssessment.loadLevel,
              physicalLoadRecommendation: loadAssessment.recommendation,
              trainingGuidance: loadAssessment.trainingGuidance,
            }
          : {}),
        ...(rtpAssessment
          ? {
              returnToPlayPhase: rtpAssessment.reconditioningPhase,
              sportClearance: rtpAssessment.sportClearance,
              recommendedMaxMinutes: rtpAssessment.recommendedMaxMinutes,
            }
          : {}),
      };
    });

  const preMatchMedicalAdvisoriesByPlayerId: Record<string, PreMatchMedicalAdvisory> = {};
  for (const [pid, report] of reportsById.entries()) {
    preMatchMedicalAdvisoriesByPlayerId[pid] = toPreMatchMedicalAdvisory(
      report,
      returnToPlayByPlayerId[pid] ?? null,
    );
  }

  return {
    starterIds: compactStarterIds,
    benchIds,
    decisions,
    reportsEvaluatedCount,
    recentMinutesSource,
    fallbackUsed: false,
    preMatchMedicalAdvisoriesByPlayerId,
    physicalLoadByPlayerId,
    returnToPlayByPlayerId,
  };
}

export interface RtpMatchdayRotationInput {
  starterIds: string[];
  benchIds: string[];
  players: Record<string, Player>;
  preMatchMedicalAdvisoriesByPlayerId: Record<string, PreMatchMedicalAdvisory>;
  coach: ClubStaffCoach;
  isKnockout?: boolean;
  isHighStakes?: boolean;
  currentRound?: number;
  currentSeason?: number;
}

export interface RtpMatchdayRotationResult {
  starterIds: string[];
  benchIds: string[];
  rotatedOutIds: string[];
}

/**
 * Applies advisory pre-match return-to-play rotation to a matchday XI & bench.
 * Only evaluates starters who have an active RTP guideline (`recommendedMaxMinutes < 90`).
 * Rotates the returning athlete onto the bench ONLY when a healthy, unrestricted, position-compatible
 * backup is within the coach's tolerance drop (scaled by RTP phase, fitness, coach personality,
 * and match stakes). Never acts as a hard veto and never alters players without RTP restrictions.
 */
export function rotateClubMatchdayLineupForRtp(
  input: RtpMatchdayRotationInput,
): RtpMatchdayRotationResult {
  const {
    players,
    preMatchMedicalAdvisoriesByPlayerId,
    isKnockout = false,
    isHighStakes = false,
  } = input;

  const nextStarters = [...input.starterIds];
  const nextBench = [...input.benchIds];
  const rotatedOutIds: string[] = [];

  if (Object.keys(preMatchMedicalAdvisoriesByPlayerId).length === 0) {
    return { starterIds: nextStarters, benchIds: nextBench, rotatedOutIds };
  }

  const normalizedCoach = ensureCoachPersonalityTraits(ensureCoachCompetencies(input.coach));
  const traits = normalizedCoach.personalityTraits!;
  const riskToleranceFactor = 1.35 - (traits.riskAppetite / 100) * 0.9; // ~0.45 (aggressive) .. 1.35 (cautious)
  const demandingnessFactor = 1.12 - (traits.demandingness / 100) * 0.22;
  const stakesFactor = isKnockout ? 0.52 : isHighStakes ? 0.72 : 1.0;

  for (let i = 0; i < nextStarters.length; i++) {
    const starterId = nextStarters[i];
    const starter = players[starterId];
    if (!starter) continue;

    const rtp = preMatchMedicalAdvisoriesByPlayerId[starterId]?.returnToPlay;
    if (!rtp || rtp.recommendedMaxMinutes >= 90) continue;

    // Base OVR drop the coach accepts to protect a returning athlete on the bench
    const phaseBaseDrop =
      rtp.phase === 'recondicionamento_inicial'
        ? rtp.cautionLevel === 'alta'
          ? 11.5
          : 9.0
        : rtp.phase === 'recondicionamento_progressivo'
          ? rtp.cautionLevel === 'alta'
            ? 7.5
            : 6.0
          : 3.5;
    const fitnessDropBonus = starter.fitness < 72 ? 3.0 : starter.fitness < 80 ? 1.5 : 0;
    const maxAllowedDrop =
      (phaseBaseDrop + fitnessDropBonus) *
      riskToleranceFactor *
      demandingnessFactor *
      stakesFactor;

    let bestBenchIdx = -1;
    let bestEffectiveOvr = -Infinity;

    for (let j = 0; j < nextBench.length; j++) {
      const candidateId = nextBench[j];
      const candidate = players[candidateId];
      if (!candidate || candidate.careerStatus === 'retired') continue;
      if (
        isPlayerUnavailableDueToInjury(candidate) ||
        isPlayerUnavailableBehaviorally(candidate, input.currentRound, input.currentSeason)
      ) {
        continue;
      }
      // Do not rotate one returning RTP athlete in for another returning RTP athlete
      const candRtp = preMatchMedicalAdvisoriesByPlayerId[candidateId]?.returnToPlay;
      if (candRtp && candRtp.recommendedMaxMinutes < 90) continue;
      // Avoid putting an outfielder in goal or vice versa
      if ((starter.position === 'GOL') !== (candidate.position === 'GOL')) continue;

      const fit = getPositionFitFactor(candidate, starter.position);
      if (fit < 0.78) continue;

      const effectiveOvr = candidate.overall * fit;
      if (effectiveOvr > bestEffectiveOvr) {
        bestEffectiveOvr = effectiveOvr;
        bestBenchIdx = j;
      }
    }

    if (bestBenchIdx >= 0 && bestEffectiveOvr >= starter.overall - maxAllowedDrop) {
      const replacementId = nextBench[bestBenchIdx];
      nextStarters[i] = replacementId;
      nextBench[bestBenchIdx] = starterId;
      rotatedOutIds.push(starterId);
    }
  }

  return {
    starterIds: nextStarters,
    benchIds: nextBench,
    rotatedOutIds,
  };
}

