import type {
  Fixture,
  GameState,
  InjuryFamily,
  Player,
} from '../types/game';
import {
  computeRecurrenceMultiplier,
  ensurePlayerPhysicalProfile,
  ROUNDS_PER_SEASON_INDEX,
} from './injuryEngine';
import {
  evaluatePlayerMedicalIntelligence,
  type AssessmentConfidence,
  type PerceivedRiskLevel,
  type PlayerMedicalIntelligenceReport,
} from './medicalIntelligenceEngine';
import {
  assessPlayerReturnToPlay,
  type ReconditioningPhase,
  type ReturnToPlayAssessment,
  type SportClearanceStatus,
} from './returnToPlayEngine';
import { isSeniorSquadPlayer } from './worldPopulationEngine';

export const DEFAULT_LOAD_LOOKBACK_ROUNDS = 5;

export type PhysicalLoadLevel = 'normal' | 'atencao' | 'elevado' | 'critico';

export type PhysicalLoadRecommendation =
  | 'liberado'
  | 'monitorar'
  | 'reduzir_carga'
  | 'descanso_recomendado'
  | 'preservar';

export type TrainingLoadGuidance = 'normal' | 'carga_reduzida' | 'regenerativo';

export type PhysicalLoadDataQuality = 'completa' | 'parcial' | 'sem_historico';

export interface RecentPlayerLoadExposure {
  /** False strictly when zero played fixture reports exist in the lookback window. */
  hasRecentHistory: boolean;
  windowFixturesCount: number;
  appearances: number;
  starts: number;
  consecutiveAppearances: number;
  totalMinutes: number;
  averageMinutesPerAppearance: number;
  /** Fraction of window fixtures played (0..1), or null when no fixtures exist in window. */
  participationRate: number | null;
  /** Minutes played in the most recent fixture of the window, or null when no fixtures exist. */
  lastMatchMinutes: number | null;
  sourceFixtureIds: string[];
}

export interface RecentLoadExposureExtraction {
  byPlayerId: Record<string, RecentPlayerLoadExposure>;
  windowFixturesCount: number;
  sourceFixtureIds: string[];
  sourceRounds: number[];
  lookbackRounds: number;
}

export interface PlayerPhysicalLoadAssessment {
  playerId: string;
  season: number;
  round: number;
  loadLevel: PhysicalLoadLevel;
  recommendation: PhysicalLoadRecommendation;
  trainingGuidance: TrainingLoadGuidance;
  /** Advisory wear index (0..100). NOT an injury probability. */
  loadScore: number;
  /**
   * Isolated multi-match exposure component (0..30) excluding current fitness,
   * recurrence and medical report so delegated lineup scoring avoids double-counting.
   */
  accumulatedExposureBonus: number;
  dataQuality: PhysicalLoadDataQuality;
  recentExposure: RecentPlayerLoadExposure;
  /** Qualitative PT-BR reasons only (never exposes raw hidden physical attributes). */
  drivers: string[];
  summary: string;
  returnToPlay?: {
    phase: ReconditioningPhase;
    sportClearance: SportClearanceStatus;
    recommendedMaxMinutes: number;
    reconditioningProgress: number;
    summary: string;
  };
  advisoryOnly: true;
}

export interface TrainingLoadAdvisorySummary {
  playersNeedingReducedLoad: Array<{
    playerId: string;
    loadLevel: PhysicalLoadLevel;
    recommendation: PhysicalLoadRecommendation;
    trainingGuidance: TrainingLoadGuidance;
    summary: string;
  }>;
  playersNeedingRegenerative: Array<{
    playerId: string;
    loadLevel: PhysicalLoadLevel;
    recommendation: PhysicalLoadRecommendation;
    trainingGuidance: TrainingLoadGuidance;
    summary: string;
  }>;
  advisoryOnly: true;
}

export interface SquadPhysicalLoadResult {
  clubId: string;
  season: number;
  round: number;
  exposureExtraction: RecentLoadExposureExtraction;
  byPlayerId: Record<string, PlayerPhysicalLoadAssessment>;
  counts: {
    normal: number;
    atencao: number;
    elevado: number;
    critico: number;
  };
  trainingGuidanceCounts: {
    normal: number;
    carga_reduzida: number;
    regenerativo: number;
  };
  trainingSummary: TrainingLoadAdvisorySummary;
  advisoryOnly: true;
}

const MEDICAL_RISK_LOAD_POINTS: Record<PerceivedRiskLevel, number> = {
  baixo: 0,
  moderado: 4,
  elevado: 10,
  alto: 16,
  confirmado: 18,
};

const CONFIDENCE_WEIGHT: Record<AssessmentConfidence, number> = {
  baixa: 0.45,
  media: 0.72,
  alta: 1.0,
};

const DEFAULT_FITNESS = 80;
const BASE_RECOVERY_PIVOT = 62;

const DEFAULT_RECURRENCE_TARGETS: Array<{ family: InjuryFamily; bodyArea: string }> = [
  { family: 'muscular', bodyArea: 'posterior_coxa' },
  { family: 'ligament_joint', bodyArea: 'joelho' },
  { family: 'contusion', bodyArea: 'tornozelo' },
];

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

/**
 * Returns an honest empty exposure marker when no real fixture reports exist in the window.
 */
export function createEmptyRecentLoadExposure(): RecentPlayerLoadExposure {
  return {
    hasRecentHistory: false,
    windowFixturesCount: 0,
    appearances: 0,
    starts: 0,
    consecutiveAppearances: 0,
    totalMinutes: 0,
    averageMinutesPerAppearance: 0,
    participationRate: null,
    lastMatchMinutes: null,
    sourceFixtureIds: [],
  };
}

/**
 * Extracts real recent match exposure from played fixtures carrying MatchReport data.
 *
 * Strictly read-only:
 * - Only reads played fixtures for `clubId` in the same `season` within the lookback window.
 * - Never fabricates missing rounds and never falls back to cumulative `seasonStats.minutes`.
 */
export function extractRecentLoadExposureFromFixtures(
  fixtures: ReadonlyArray<Fixture> | undefined,
  clubId: string,
  season: number,
  currentRound: number,
  options?: {
    lookbackRounds?: number;
    includeCurrentRound?: boolean;
  },
): RecentLoadExposureExtraction {
  const lookbackRounds = Math.max(
    1,
    Math.floor(options?.lookbackRounds ?? DEFAULT_LOAD_LOOKBACK_ROUNDS),
  );
  const includeCurrentRound = Boolean(options?.includeCurrentRound);
  const maxRound = includeCurrentRound ? currentRound : currentRound - 1;
  const minRound = Math.max(1, maxRound - lookbackRounds + 1);

  if (!Array.isArray(fixtures) || fixtures.length === 0 || maxRound < 1) {
    return {
      byPlayerId: {},
      windowFixturesCount: 0,
      sourceFixtureIds: [],
      sourceRounds: [],
      lookbackRounds,
    };
  }

  const eligible = fixtures
    .filter((f) => {
      if (!f || !f.played || !f.report?.players) return false;
      if (f.homeClubId !== clubId && f.awayClubId !== clubId) return false;
      if (f.report.season !== season) return false;
      return f.report.round >= minRound && f.report.round <= maxRound;
    })
    .sort((a, b) => {
      const roundDiff = (b.report?.round ?? b.round) - (a.report?.round ?? a.round);
      if (roundDiff !== 0) return roundDiff;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

  if (eligible.length === 0) {
    return {
      byPlayerId: {},
      windowFixturesCount: 0,
      sourceFixtureIds: [],
      sourceRounds: [],
      lookbackRounds,
    };
  }

  const seenFixtureIds = new Set<string>();
  const uniqueFixtures: Fixture[] = [];
  for (const fx of eligible) {
    if (seenFixtureIds.has(fx.id)) continue;
    seenFixtureIds.add(fx.id);
    uniqueFixtures.push(fx);
  }

  const sourceFixtureIds = uniqueFixtures.map((f) => f.id);
  const sourceRounds = uniqueFixtures.map((f) => f.report?.round ?? f.round);
  const windowFixturesCount = uniqueFixtures.length;

  // Map fixtureIndex -> { side, players }
  const clubPlayersInWindow = new Set<string>();
  const fixtureMaps = uniqueFixtures.map((fx) => {
    const teamSide: 'home' | 'away' = fx.homeClubId === clubId ? 'home' : 'away';
    const perfMap = fx.report?.players ?? {};
    const minutesMap = new Map<string, { minutes: number; started: boolean }>();
    for (const [pid, perf] of Object.entries(perfMap)) {
      if (!perf || perf.team !== teamSide) continue;
      const mins =
        typeof perf.minutes === 'number' && Number.isFinite(perf.minutes)
          ? clamp(perf.minutes, 0, 130)
          : 0;
      const started = Boolean(perf.started);
      minutesMap.set(pid, { minutes: mins, started });
      clubPlayersInWindow.add(pid);
    }
    return { fixtureId: fx.id, minutesMap };
  });

  const byPlayerId: Record<string, RecentPlayerLoadExposure> = {};
  for (const pid of clubPlayersInWindow) {
    let appearances = 0;
    let starts = 0;
    let totalMinutes = 0;
    let consecutiveAppearances = 0;
    let streakOpen = true;
    const playerFixtureIds: string[] = [];

    for (let i = 0; i < fixtureMaps.length; i++) {
      const entry = fixtureMaps[i].minutesMap.get(pid);
      const mins = entry?.minutes ?? 0;
      if (mins > 0) {
        appearances += 1;
        totalMinutes += mins;
        playerFixtureIds.push(fixtureMaps[i].fixtureId);
        if (entry?.started) {
          starts += 1;
        }
        if (streakOpen) {
          consecutiveAppearances += 1;
        }
      } else {
        streakOpen = false;
      }
    }

    const lastMatchEntry = fixtureMaps[0]?.minutesMap.get(pid);
    const lastMatchMinutes = lastMatchEntry ? lastMatchEntry.minutes : 0;

    byPlayerId[pid] = {
      hasRecentHistory: true,
      windowFixturesCount,
      appearances,
      starts,
      consecutiveAppearances,
      totalMinutes: Math.round(totalMinutes),
      averageMinutesPerAppearance:
        appearances > 0 ? Math.round((totalMinutes / appearances) * 10) / 10 : 0,
      participationRate:
        windowFixturesCount > 0
          ? Math.round((appearances / windowFixturesCount) * 1000) / 1000
          : null,
      lastMatchMinutes: Math.round(lastMatchMinutes),
      sourceFixtureIds: playerFixtureIds,
    };
  }

  return {
    byPlayerId,
    windowFixturesCount,
    sourceFixtureIds,
    sourceRounds,
    lookbackRounds,
  };
}

function countNonTrivialSeasonInjuries(player: Player, season: number): number {
  const history = player.injuryHistory;
  if (!Array.isArray(history) || history.length === 0) return 0;
  let count = 0;
  for (const entry of history) {
    if (!entry) continue;
    if (entry.season !== season) continue;
    if (entry.severity === 'discomfort' && (entry.roundsMissed ?? 0) === 0) continue;
    count += 1;
  }
  return count;
}

function computeWorstRecurrenceMultiplier(
  player: Player,
  season: number,
  round: number,
  fitness: number,
  roundsPerSeason: number,
): number {
  const history = player.injuryHistory;
  if (!Array.isArray(history) || history.length === 0) return 1.0;

  let maxMult = 1.0;
  const checked = new Set<string>();

  for (const entry of history) {
    if (!entry?.family || !entry?.bodyArea) continue;
    const key = `${entry.family}:${entry.bodyArea}`;
    if (checked.has(key)) continue;
    checked.add(key);
    const { multiplier } = computeRecurrenceMultiplier(
      history,
      entry.family,
      entry.bodyArea,
      season,
      round,
      fitness,
      roundsPerSeason,
    );
    if (multiplier > maxMult) maxMult = multiplier;
  }

  for (const target of DEFAULT_RECURRENCE_TARGETS) {
    const key = `${target.family}:${target.bodyArea}`;
    if (checked.has(key)) continue;
    checked.add(key);
    const { multiplier } = computeRecurrenceMultiplier(
      history,
      target.family,
      target.bodyArea,
      season,
      round,
      fitness,
      roundsPerSeason,
    );
    if (multiplier > maxMult) maxMult = multiplier;
  }

  return maxMult;
}

export interface AssessPlayerPhysicalLoadInput {
  player: Player;
  season: number;
  round: number;
  recentExposure?: RecentPlayerLoadExposure | null;
  /** Optional already-evaluated medical report (reused, never recalculated). */
  medicalReport?: PlayerMedicalIntelligenceReport | null;
  /** Optional already-evaluated return-to-play assessment (reused, never recalculated). */
  returnToPlay?: ReturnToPlayAssessment | null;
  roundsPerSeason?: number;
}

/**
 * Pure, deterministic, read-only assessment of accumulated physical load for a
 * professional player (Etapa 7.4.3).
 *
 * - Produces proportional advisory recommendations without modifying game state.
 * - Never leaks raw numeric hidden physical profile attributes.
 * - Never invents missing match minutes history.
 */
export function assessPlayerPhysicalLoad(
  input: AssessPlayerPhysicalLoadInput,
): PlayerPhysicalLoadAssessment {
  const { player, season, round } = input;
  const roundsPerSeason = input.roundsPerSeason ?? ROUNDS_PER_SEASON_INDEX;
  const fitness = clamp(
    Number.isFinite(player.fitness) ? player.fitness : DEFAULT_FITNESS,
    0,
    100,
  );
  const recentExposure = input.recentExposure ?? createEmptyRecentLoadExposure();
  const hasHistory =
    recentExposure.hasRecentHistory && recentExposure.windowFixturesCount > 0;

  const dataQuality: PhysicalLoadDataQuality = !hasHistory
    ? 'sem_historico'
    : recentExposure.windowFixturesCount >= 3
      ? 'completa'
      : 'parcial';

  // Internal recovery capacity (never exposed numerically)
  const profile = ensurePlayerPhysicalProfile(player);
  const recDelta = (BASE_RECOVERY_PIVOT - profile.muscleRecovery) / 37;
  const recoveryMult = clamp(1 + recDelta * 0.30, 0.76, 1.32);

  // 1) Current fitness wear component (nonlinear, 0..38)
  // Calibrated in Etapa 7.9 (exponent 1.15) so fit 68–75 under 90m×5 reaches 'elevado'
  // while a single high-fatigue factor alone never pushes past 'atencao'.
  const fatigue = clamp((96 - fitness) / 51, 0, 1);
  const fitnessLoadRaw = Math.pow(fatigue, 1.15) * 38;
  const fitnessRecoveryScale = clamp(0.85 + (recoveryMult - 1) * 0.5, 0.75, 1.18);
  const fitnessLoadComponent = fitnessLoadRaw * fitnessRecoveryScale;

  // 2) Multi-match exposure component (strictly from real Fixture MatchReports, 0..30)
  let exposureBase = 0;
  let accumulatedExposureBonus = 0;
  if (hasHistory) {
    const avgMinutesPerFixture =
      recentExposure.totalMinutes / recentExposure.windowFixturesCount;
    const minutesFactor = clamp((avgMinutesPerFixture - 25) / 65, 0, 1);
    const streakFactor =
      recentExposure.consecutiveAppearances >= 4
        ? 1.0
        : recentExposure.consecutiveAppearances === 3
          ? 0.65
          : recentExposure.consecutiveAppearances === 2
            ? 0.3
            : 0;
    const participationFactor = clamp(recentExposure.participationRate ?? 0, 0, 1);
    const windowCoverage =
      recentExposure.windowFixturesCount === 1
        ? 0.45
        : recentExposure.windowFixturesCount === 2
          ? 0.72
          : 1.0;

    exposureBase = (minutesFactor * 20 + streakFactor * 7 + participationFactor * 3) * windowCoverage;

    // Isolated multi-match bonus ONLY when >= 2 played fixtures AND >= 2 appearances exist,
    // guaranteeing zero overlap with single-round minutes already seen by medicalIntelligenceEngine.
    if (recentExposure.windowFixturesCount >= 2 && recentExposure.appearances >= 2) {
      accumulatedExposureBonus = round1(clamp(exposureBase * recoveryMult, 0, 30));
    }
  }
  const exposureComponent = exposureBase * recoveryMult;

  // 3) Injury history & active recurrence window component (0..18)
  const worstRecMult = computeWorstRecurrenceMultiplier(
    player,
    season,
    round,
    fitness,
    roundsPerSeason,
  );
  const seasonInjuries = countNonTrivialSeasonInjuries(player, season);
  const recurrenceBoost = clamp((worstRecMult - 1.0) / 1.3, 0, 1) * 14;
  const seasonHistoryAdder = clamp(seasonInjuries * 2.0, 0, 4);
  const recurrenceComponent = clamp(recurrenceBoost + seasonHistoryAdder, 0, 18);

  // 4) Advisory medical intelligence component (0..18, never overrides confirmed absence)
  const medReport = input.medicalReport ?? null;
  let medicalComponent = 0;
  let confirmedUnavailable = false;
  let confirmedMildInjury = false;
  if (medReport) {
    const med = medReport.medicalAssessment;
    medicalComponent =
      MEDICAL_RISK_LOAD_POINTS[med.riskLevel] * CONFIDENCE_WEIGHT[med.confidence];
    if (med.confirmedInjury) {
      if (med.confirmedInjury.unavailableForMatch) {
        confirmedUnavailable = true;
      } else {
        confirmedMildInjury = true;
      }
    }
  }

  // 5) Post-injury return-to-play reconditioning component (Etapa 7.5, advisory only)
  const rtpAssessment =
    input.returnToPlay !== undefined
      ? input.returnToPlay
      : Array.isArray(player.injuryHistory) && player.injuryHistory.length > 0
        ? assessPlayerReturnToPlay({ player, season, round, roundsPerSeason })
        : null;
  let reconditioningComponent = 0;
  const activeReconditioning = Boolean(
    rtpAssessment && rtpAssessment.needsReconditioning && rtpAssessment.isClinicallyCleared,
  );
  if (activeReconditioning && rtpAssessment) {
    if (rtpAssessment.reconditioningPhase === 'recondicionamento_inicial') {
      reconditioningComponent = rtpAssessment.cautionLevel === 'alta' ? 18 : 14;
    } else if (rtpAssessment.reconditioningPhase === 'recondicionamento_progressivo') {
      reconditioningComponent = rtpAssessment.cautionLevel === 'alta' ? 11 : 8;
    } else if (rtpAssessment.reconditioningPhase === 'liberado_progressivo') {
      reconditioningComponent = 4;
    }
  }

  const loadScore = round1(
    clamp(
      fitnessLoadComponent +
        exposureComponent +
        recurrenceComponent +
        medicalComponent +
        reconditioningComponent,
      0,
      100,
    ),
  );

  let loadLevel: PhysicalLoadLevel;
  let recommendation: PhysicalLoadRecommendation;
  let trainingGuidance: TrainingLoadGuidance;

  if (confirmedUnavailable) {
    loadLevel = 'critico';
    recommendation = 'preservar';
    trainingGuidance = 'regenerativo';
  } else if (loadScore >= 76) {
    loadLevel = 'critico';
    recommendation = 'preservar';
    trainingGuidance = 'regenerativo';
  } else if (loadScore >= 62) {
    loadLevel = 'critico';
    recommendation = 'descanso_recomendado';
    trainingGuidance = 'regenerativo';
  } else if (loadScore >= 42) {
    loadLevel = 'elevado';
    recommendation = 'reduzir_carga';
    trainingGuidance = 'carga_reduzida';
  } else if (loadScore >= 22) {
    loadLevel = 'atencao';
    recommendation = 'monitorar';
    trainingGuidance = 'normal';
  } else {
    loadLevel = 'normal';
    recommendation = 'liberado';
    trainingGuidance = 'normal';
  }

  // Ensure athletes actively reconditioning post-injury receive at least reduced-load guidance
  if (
    activeReconditioning &&
    rtpAssessment &&
    (rtpAssessment.reconditioningPhase === 'recondicionamento_inicial' ||
      rtpAssessment.reconditioningPhase === 'recondicionamento_progressivo') &&
    trainingGuidance === 'normal'
  ) {
    trainingGuidance = 'carga_reduzida';
    if (recommendation === 'liberado' || recommendation === 'monitorar') {
      recommendation = 'reduzir_carga';
    }
    if (loadLevel === 'normal') {
      loadLevel = 'atencao';
    }
  }

  // Qualitative PT-BR explanations (strictly zero raw numeric physicalProfile values)
  const drivers: string[] = [];
  if (confirmedUnavailable) {
    drivers.push('Lesão confirmada com afastamento ativo pelo departamento médico.');
  } else if (confirmedMildInjury) {
    drivers.push('Desconforto confirmado sob acompanhamento clínico.');
  }

  if (fitness < 62) {
    drivers.push('Sinais acentuados de desgaste físico atual.');
  } else if (fitness < 78) {
    drivers.push('Condição física reduzida em relação ao nível ideal.');
  }

  if (!hasHistory) {
    drivers.push('Sem histórico recente de minutagem disponível para esta janela.');
  } else {
    const avgMins =
      recentExposure.windowFixturesCount > 0
        ? recentExposure.totalMinutes / recentExposure.windowFixturesCount
        : 0;
    if (recentExposure.consecutiveAppearances >= 4 && avgMins >= 70) {
      drivers.push('Sequência intensa de partidas consecutivas com alta minutagem.');
    } else if (recentExposure.consecutiveAppearances >= 3 && avgMins >= 55) {
      drivers.push('Acúmulo recente de jogos seguidos e carga elevada de minutos.');
    } else if (recentExposure.appearances === 0 && recentExposure.windowFixturesCount >= 2) {
      drivers.push('Atleta preservado/sem minutos nas últimas partidas registradas.');
    }
  }

  if (profile.muscleRecovery <= 48 && (hasHistory && recentExposure.totalMinutes >= 90 || fitness < 78)) {
    drivers.push('Resposta individual de recuperação mais lenta sob carga acumulada.');
  }

  if (worstRecMult >= 1.25) {
    drivers.push('Histórico recente exige cautela redobrada contra recorrência.');
  } else if (seasonInjuries >= 2) {
    drivers.push('Acúmulo de episódios clínicos na temporada atual.');
  }

  if (medReport && !confirmedUnavailable) {
    const medRisk = medReport.medicalAssessment.riskLevel;
    if (medRisk === 'alto' || medRisk === 'elevado') {
      drivers.push('Avaliação médica aponta risco elevado (caráter consultivo).');
    }
  }

  if (activeReconditioning && rtpAssessment) {
    drivers.push(
      `Em recondicionamento pós-lesão (${rtpAssessment.reconditioningProgress}%); uso gradual sugerido até ${rtpAssessment.recommendedMaxMinutes} min.`,
    );
  }

  if (drivers.length === 0) {
    drivers.push('Carga física equilibrada dentro dos parâmetros normais.');
  }

  let summary: string;
  switch (recommendation) {
    case 'preservar':
      summary = confirmedUnavailable
        ? 'Atleta afastado por lesão confirmada; foco em recuperação clínica.'
        : 'Desgaste crítico acumulado; recomenda-se preservação e trabalho regenerativo.';
      break;
    case 'descanso_recomendado':
      summary = 'Nível de desgaste crítico; recomenda-se descanso preventivo e regenerativo.';
      break;
    case 'reduzir_carga':
      summary = activeReconditioning && rtpAssessment
        ? `Recondicionamento pós-lesão em andamento; carga reduzida e limite consultivo de ${rtpAssessment.recommendedMaxMinutes} min.`
        : 'Carga física elevada; recomenda-se redução de carga no treino e gestão de minutos.';
      break;
    case 'monitorar':
      summary = 'Sinais moderados de desgaste; recomenda-se monitoramento pela comissão técnica.';
      break;
    default:
      summary = hasHistory
        ? 'Sem sinais relevantes de sobrecarga acumulada; liberado para carga normal.'
        : 'Condição atual estável; sem histórico recente de partidas para avaliar acúmulo.';
  }

  return {
    playerId: player.id,
    season,
    round,
    loadLevel,
    recommendation,
    trainingGuidance,
    loadScore,
    accumulatedExposureBonus,
    dataQuality,
    recentExposure,
    drivers,
    summary,
    ...(activeReconditioning && rtpAssessment
      ? {
          returnToPlay: {
            phase: rtpAssessment.reconditioningPhase,
            sportClearance: rtpAssessment.sportClearance,
            recommendedMaxMinutes: rtpAssessment.recommendedMaxMinutes,
            reconditioningProgress: rtpAssessment.reconditioningProgress,
            summary: rtpAssessment.summary,
          },
        }
      : {}),
    advisoryOnly: true,
  };
}

/**
 * Builds a compact read-only training advisory summary from squad load assessments.
 */
export function buildTrainingLoadAdvisorySummary(
  byPlayerId: Readonly<Record<string, PlayerPhysicalLoadAssessment>>,
): TrainingLoadAdvisorySummary {
  const playersNeedingReducedLoad: TrainingLoadAdvisorySummary['playersNeedingReducedLoad'] = [];
  const playersNeedingRegenerative: TrainingLoadAdvisorySummary['playersNeedingRegenerative'] = [];

  for (const assessment of Object.values(byPlayerId)) {
    const entry = {
      playerId: assessment.playerId,
      loadLevel: assessment.loadLevel,
      recommendation: assessment.recommendation,
      trainingGuidance: assessment.trainingGuidance,
      summary: assessment.summary,
    };
    if (assessment.trainingGuidance === 'regenerativo') {
      playersNeedingRegenerative.push(entry);
    } else if (assessment.trainingGuidance === 'carga_reduzida') {
      playersNeedingReducedLoad.push(entry);
    }
  }

  return {
    playersNeedingReducedLoad,
    playersNeedingRegenerative,
    advisoryOnly: true,
  };
}

/**
 * Evaluates preventive physical load for the senior squad of a club (default: user club).
 * Strictly read-only: reuses `fixtures[].report` and never mutates GameState or players.
 */
export function assessSquadPhysicalLoad(
  state: Pick<
    GameState,
    'userClubId' | 'season' | 'currentRound' | 'fixtures' | 'players' | 'clubs' | 'owner' | 'town' | 'worldSeed'
  >,
  options?: {
    clubId?: string;
    lookbackRounds?: number;
    includeCurrentRound?: boolean;
    medicalReportsByPlayerId?: Readonly<Record<string, PlayerMedicalIntelligenceReport | null>>;
  },
): SquadPhysicalLoadResult {
  const clubId = options?.clubId ?? state.userClubId;
  const exposureExtraction = extractRecentLoadExposureFromFixtures(
    state.fixtures,
    clubId,
    state.season,
    state.currentRound,
    {
      lookbackRounds: options?.lookbackRounds,
      includeCurrentRound: options?.includeCurrentRound,
    },
  );

  const club = state.clubs[clubId];
  const trainingLevel = club?.facilities?.training ?? 2;
  const isUserClub = clubId === state.userClubId;
  const healthParkLevel = isUserClub ? (state.town?.projects?.healthPark ?? 0) : 0;
  const fitnessCoach = isUserClub
    ? (state.owner?.staff || []).find(
        (e) => e.role === 'Preparador Físico' || e.id === 'staff_fitness',
      ) || null
    : null;
  const doctor = isUserClub
    ? (state.owner?.staff || []).find(
        (e) => e.role === 'Médico do Clube' || e.id === 'staff_doctor',
      ) || null
    : null;
  const physio = isUserClub
    ? (state.owner?.staff || []).find(
        (e) => e.role === 'Fisioterapeuta' || e.id === 'staff_physio',
      ) || null
    : null;
  const headCoach = isUserClub ? state.owner?.coach ?? null : null;

  const seniorPlayers = Object.values(state.players).filter(
    (p) => p.clubId === clubId && isSeniorSquadPlayer(p),
  );

  const byPlayerId: Record<string, PlayerPhysicalLoadAssessment> = {};
  const counts = { normal: 0, atencao: 0, elevado: 0, critico: 0 };
  const trainingGuidanceCounts = { normal: 0, carga_reduzida: 0, regenerativo: 0 };

  for (const player of seniorPlayers) {
    const exposure =
      exposureExtraction.byPlayerId[player.id] ??
      (exposureExtraction.windowFixturesCount > 0
        ? {
            hasRecentHistory: true,
            windowFixturesCount: exposureExtraction.windowFixturesCount,
            appearances: 0,
            starts: 0,
            consecutiveAppearances: 0,
            totalMinutes: 0,
            averageMinutesPerAppearance: 0,
            participationRate: 0,
            lastMatchMinutes: 0,
            sourceFixtureIds: [],
          }
        : createEmptyRecentLoadExposure());

    let medicalReport: PlayerMedicalIntelligenceReport | null = null;
    if (options?.medicalReportsByPlayerId !== undefined) {
      medicalReport = options.medicalReportsByPlayerId[player.id] ?? null;
    } else {
      try {
        medicalReport = evaluatePlayerMedicalIntelligence({
          player,
          season: state.season,
          round: state.currentRound,
          clubId,
          trainingLevel,
          healthParkLevel,
          fitnessCoach,
          doctor,
          physio,
          coach: headCoach,
          recentMatchMinutes: exposure.lastMatchMinutes ?? 0,
          worldSeed: state.worldSeed,
        });
      } catch {
        medicalReport = null;
      }
    }

    const assessment = assessPlayerPhysicalLoad({
      player,
      season: state.season,
      round: state.currentRound,
      recentExposure: exposure,
      medicalReport,
    });
    byPlayerId[player.id] = assessment;
    counts[assessment.loadLevel] += 1;
    trainingGuidanceCounts[assessment.trainingGuidance] += 1;
  }

  return {
    clubId,
    season: state.season,
    round: state.currentRound,
    exposureExtraction,
    byPlayerId,
    counts,
    trainingGuidanceCounts,
    trainingSummary: buildTrainingLoadAdvisorySummary(byPlayerId),
    advisoryOnly: true,
  };
}
