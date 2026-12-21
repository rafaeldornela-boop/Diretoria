import type {
  InjuryFamily,
  InjuryHistoryEntry,
  InjurySeverity,
  Player,
} from '../types/game';
import type { PreMatchReturnToPlayAdvisory } from '../types/coachDecision';
import {
  computeRecurrenceMultiplier,
  ensurePlayerPhysicalProfile,
  getRecoveryAttributeForFamily,
  hasActiveInjury,
  isPlayerUnavailableDueToInjury,
  ROUNDS_PER_SEASON_INDEX,
} from './injuryEngine';
import { isSeniorSquadPlayer } from './worldPopulationEngine';

export type ClinicalRecoveryStatus =
  | 'lesionado'
  | 'curado_recente'
  | 'sem_lesao_recente';

export type ReconditioningPhase =
  | 'afastado'
  | 'recondicionamento_inicial'
  | 'recondicionamento_progressivo'
  | 'liberado_progressivo'
  | 'pleno';

export type SportClearanceStatus =
  | 'indisponivel_clinico'
  | 'recondicionamento'
  | 'liberado_minutos_restritos'
  | 'liberado_gradual'
  | 'liberado_pleno';

export type ReturnToPlayCautionLevel = 'nenhuma' | 'baixa' | 'moderada' | 'alta';

export interface ReturnToPlaySourceInjury {
  id: string;
  family: InjuryFamily;
  severity: InjurySeverity;
  bodyArea: string;
  label: string;
  roundsMissed: number;
  isRecurrence: boolean;
  clearedSeason: number;
  clearedRound: number;
  clearanceDateInferred: boolean;
}

export interface ReturnToPlayAssessment {
  playerId: string;
  season: number;
  round: number;
  /** Layer 1: Clinical healing status (activeInjury === null -> cleared). */
  clinicalStatus: ClinicalRecoveryStatus;
  /** Layer 2: Physical reconditioning phase after clinical clearance. */
  reconditioningPhase: ReconditioningPhase;
  /** Layer 3: Competitive sport clearance status (advisory minutes guideline). */
  sportClearance: SportClearanceStatus;
  isClinicallyCleared: boolean;
  /** True whenever clinically available (reconditioning NEVER imposes a hard match ban). */
  canPlayMatch: boolean;
  needsReconditioning: boolean;
  /** Reconditioning progress from 0 (freshly cleared) to 100 (full competitive readiness). */
  reconditioningProgress: number;
  /** Advisory max minutes guideline: 0 when clinically unavailable, else 30/45/60/75/90. */
  recommendedMaxMinutes: number;
  cautionLevel: ReturnToPlayCautionLevel;
  roundsSinceClearance: number | null;
  estimatedRoundsToFullClearance: number;
  sourceInjury: ReturnToPlaySourceInjury | null;
  /** Qualitative PT-BR reasons only (never leaks raw numeric physicalProfile values). */
  drivers: string[];
  summary: string;
  advisoryOnly: true;
}

export interface AssessPlayerReturnToPlayInput {
  player: Player;
  season: number;
  round: number;
  /** Club training facility level (1-5). Defaults to 2 for legacy saves. */
  trainingLevel?: number;
  /** Whether the club has a senior Preparador Físico hired (legacy fallback when rating is omitted). */
  hasFitnessCoach?: boolean;
  /** Town healthPark project level (0-5). Defaults to 0. */
  healthParkLevel?: number;
  /** Preparador Físico rating (50-99), when hired. */
  fitnessCoachRating?: number | null;
  /** Médico do Clube rating (50-99), when hired. */
  doctorRating?: number | null;
  /** Fisioterapeuta rating (50-99), when hired. */
  physioRating?: number | null;
  /** Real match appearances recorded after clearance (never fabricated). */
  recentPostClearanceAppearances?: number;
  /** Optional rounds-per-season index (defaults to 32). */
  roundsPerSeason?: number;
}

const MAX_RECONDITIONING_LOOKBACK_ROUNDS = 8;
const DEFAULT_TRAINING_LEVEL = 2;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function toAbsoluteRound(season: number, round: number, roundsPerSeason: number): number {
  return Math.max(0, season) * roundsPerSeason + Math.max(0, round);
}

/**
 * Resolves the clinical clearance round of an InjuryHistoryEntry.
 * Uses stamped `clearedSeason`/`clearedRound` when available, with a safe read-only
 * fallback for legacy saves carrying `season`, `round`, and `roundsMissed > 0`.
 */
function resolveEntryClearance(
  entry: InjuryHistoryEntry,
  roundsPerSeason: number,
): { clearedSeason: number; clearedRound: number; clearedAbs: number; inferred: boolean } | null {
  if (
    entry.clearedSeason != null &&
    entry.clearedRound != null &&
    Number.isFinite(entry.clearedSeason) &&
    Number.isFinite(entry.clearedRound) &&
    entry.clearedSeason >= 0 &&
    entry.clearedRound >= 0
  ) {
    return {
      clearedSeason: entry.clearedSeason,
      clearedRound: entry.clearedRound,
      clearedAbs: toAbsoluteRound(entry.clearedSeason, entry.clearedRound, roundsPerSeason),
      inferred: false,
    };
  }

  if (
    Number.isFinite(entry.season) &&
    Number.isFinite(entry.round) &&
    entry.season > 0 &&
    entry.round > 0 &&
    (entry.roundsMissed ?? 0) > 0
  ) {
    const startAbs = toAbsoluteRound(entry.season, entry.round, roundsPerSeason);
    const clearedAbs = startAbs + Math.max(1, Math.floor(entry.roundsMissed));
    const clearedSeason = Math.floor(clearedAbs / roundsPerSeason);
    const clearedRound = clearedAbs % roundsPerSeason || roundsPerSeason;
    return {
      clearedSeason: clearedRound === roundsPerSeason ? clearedSeason - 1 : clearedSeason,
      clearedRound,
      clearedAbs,
      inferred: true,
    };
  }

  return null;
}

/**
 * Family-specific base reconditioning duration in rounds (proportional to injury missed time).
 * - Contusions recover competitive readiness fastest.
 * - Muscular injuries require intermediate reconditioning and are sensitive to recurrence.
 * - Ligament/joint injuries require the longest, most cautious return progression.
 */
function computeBaseTargetRounds(entry: InjuryHistoryEntry): number {
  const missed = Math.max(1, entry.roundsMissed || 1);
  if (entry.family === 'contusion') {
    if (entry.severity === 'long_term') {
      return 2.2 + Math.min(1.0, Math.max(0, missed - 5) * 0.16);
    }
    if (entry.severity === 'incapacitating') {
      return 1.3 + Math.min(0.7, Math.max(0, missed - 1) * 0.2);
    }
    return 1.0;
  }

  if (entry.family === 'muscular') {
    if (entry.severity === 'long_term') {
      return 3.8 + Math.min(1.4, Math.max(0, missed - 5) * 0.22);
    }
    if (entry.severity === 'incapacitating') {
      return 2.1 + Math.min(1.2, Math.max(0, missed - 1) * 0.3);
    }
    return 1.4;
  }

  // ligament_joint
  if (entry.severity === 'long_term') {
    return 4.6 + Math.min(1.6, Math.max(0, missed - 7) * 0.14);
  }
  if (entry.severity === 'incapacitating') {
    return 3.0 + Math.min(1.3, Math.max(0, missed - 2) * 0.32);
  }
  return 1.8;
}

/**
 * Computes individual reconditioning speed per round reusing existing physical profile
 * attributes (`muscleRecovery`, `impactResistance`, `jointStability`) without duplicating them.
 */
function computeReconditioningRatePerRound(
  player: Player,
  family: InjuryFamily,
  trainingLevel: number,
  hasFitnessCoach: boolean,
  healthParkLevel: number,
  fitnessCoachRating?: number | null,
  doctorRating?: number | null,
  physioRating?: number | null,
): number {
  const profile = ensurePlayerPhysicalProfile(player);
  const familyAttrKey = getRecoveryAttributeForFamily(family);
  const familyAttr = profile[familyAttrKey];
  const blendedAttr =
    family === 'muscular'
      ? profile.muscleRecovery
      : familyAttr * 0.65 + profile.muscleRecovery * 0.35;

  let rate = clamp(1.0 + ((blendedAttr - 60) / 100) * 0.4, 0.78, 1.24);
  if (typeof fitnessCoachRating === 'number' && Number.isFinite(fitnessCoachRating)) {
    const r = clamp(fitnessCoachRating, 50, 99);
    rate += 0.03 + ((r - 50) / 49) * 0.06; // 0.03..0.09 (rating 75 ~= 0.06)
  } else if (hasFitnessCoach) {
    rate += 0.06;
  }

  if (typeof physioRating === 'number' && Number.isFinite(physioRating)) {
    const r = clamp(physioRating, 50, 99);
    rate += 0.04 + ((r - 50) / 49) * 0.09; // 0.04..0.13
  }

  if (typeof doctorRating === 'number' && Number.isFinite(doctorRating)) {
    const r = clamp(doctorRating, 50, 99);
    rate += 0.01 + ((r - 50) / 49) * 0.02; // 0.01..0.03
  }

  // Smooth, plateau-free progression across facilities.training levels 1..5:
  // 1=-0.04, 2=-0.01, 3=+0.02, 4=+0.05, 5=+0.08
  const safeTraining = clamp(Math.round(trainingLevel), 1, 5);
  rate += -0.04 + (safeTraining - 1) * 0.03;

  // Continuous Health Park contribution across levels 0..5: 0..+0.09
  const safePark = clamp(Number.isFinite(healthParkLevel) ? Math.round(healthParkLevel) : 0, 0, 5);
  rate += safePark * 0.018;

  return Math.round(clamp(rate, 0.75, 1.42) * 1000) / 1000;
}

function getInitialMaxMinutesForInjury(
  family: InjuryFamily,
  severity: InjurySeverity,
  isRecurrence: boolean,
): number {
  if (family === 'contusion') {
    return severity === 'long_term' ? 45 : 60;
  }
  if (severity === 'long_term') return 30;
  if (family === 'ligament_joint' && isRecurrence) return 30;
  return 45;
}

interface CandidateEvaluation {
  entry: InjuryHistoryEntry;
  clearedSeason: number;
  clearedRound: number;
  clearedAbs: number;
  inferred: boolean;
  roundsSinceClearance: number;
  targetRounds: number;
  ratePerRound: number;
  progressRatio: number;
  recurrenceMultiplier: number;
}

/**
 * Pure, deterministic, read-only assessment of post-injury return-to-play status (Etapa 7.5).
 *
 * Explicitly separates:
 * 1. Clinical recovery (`clinicalStatus`) — governed strictly by `activeInjury`.
 * 2. Physical reconditioning (`reconditioningPhase`, `reconditioningProgress`).
 * 3. Sport clearance (`sportClearance`, `recommendedMaxMinutes`) — advisory only.
 *
 * Zero new persistence: derives state deterministically from `activeInjury`,
 * `injuryHistory` (`clearedSeason`/`clearedRound`), existing `physicalProfile`,
 * staff/facilities context, and optional real post-clearance match rhythm.
 */
export function assessPlayerReturnToPlay(
  input: AssessPlayerReturnToPlayInput,
): ReturnToPlayAssessment {
  const { player, season, round } = input;
  const roundsPerSeason =
    input.roundsPerSeason && Number.isFinite(input.roundsPerSeason) && input.roundsPerSeason > 0
      ? input.roundsPerSeason
      : ROUNDS_PER_SEASON_INDEX;
  const trainingLevel = input.trainingLevel ?? DEFAULT_TRAINING_LEVEL;
  const hasFitnessCoach = Boolean(input.hasFitnessCoach) || input.fitnessCoachRating != null;
  const healthParkLevel = clamp(
    typeof input.healthParkLevel === 'number' && Number.isFinite(input.healthParkLevel)
      ? Math.round(input.healthParkLevel)
      : 0,
    0,
    5,
  );
  const fitnessCoachRating =
    typeof input.fitnessCoachRating === 'number' && Number.isFinite(input.fitnessCoachRating)
      ? clamp(input.fitnessCoachRating, 50, 99)
      : null;
  const doctorRating =
    typeof input.doctorRating === 'number' && Number.isFinite(input.doctorRating)
      ? clamp(input.doctorRating, 50, 99)
      : null;
  const physioRating =
    typeof input.physioRating === 'number' && Number.isFinite(input.physioRating)
      ? clamp(input.physioRating, 50, 99)
      : null;
  const postClearanceApps = Math.max(0, Math.floor(input.recentPostClearanceAppearances ?? 0));

  // Case 1: Active injury still present (clinical recovery NOT completed)
  if (hasActiveInjury(player)) {
    const active = player.activeInjury!;
    const unavailable = isPlayerUnavailableDueToInjury(player);
    if (unavailable) {
      return {
        playerId: player.id,
        season,
        round,
        clinicalStatus: 'lesionado',
        reconditioningPhase: 'afastado',
        sportClearance: 'indisponivel_clinico',
        isClinicallyCleared: false,
        canPlayMatch: false,
        needsReconditioning: false,
        reconditioningProgress: 0,
        recommendedMaxMinutes: 0,
        cautionLevel: 'alta',
        roundsSinceClearance: null,
        estimatedRoundsToFullClearance: Math.max(1, active.roundsRemaining),
        sourceInjury: null,
        drivers: ['Lesão ativa com afastamento clínico em andamento.'],
        summary: 'Atleta em recuperação clínica; indisponível para partidas até alta médica.',
        advisoryOnly: true,
      };
    }

    // Active discomfort/monitoring injury that still allows selection
    const recMins = active.severity === 'monitoring' ? 45 : 60;
    return {
      playerId: player.id,
      season,
      round,
      clinicalStatus: 'lesionado',
      reconditioningPhase: 'recondicionamento_inicial',
      sportClearance: 'liberado_minutos_restritos',
      isClinicallyCleared: false,
      canPlayMatch: true,
      needsReconditioning: true,
      reconditioningProgress: active.severity === 'monitoring' ? 25 : 45,
      recommendedMaxMinutes: recMins,
      cautionLevel: active.severity === 'monitoring' ? 'alta' : 'moderada',
      roundsSinceClearance: null,
      estimatedRoundsToFullClearance: Math.max(1, active.roundsRemaining),
      sourceInjury: null,
      drivers: [
        active.severity === 'monitoring'
          ? 'Lesão leve em monitoramento clínico; cautela recomendada no uso.'
          : 'Desconforto físico ativo; gestão de minutos sugerida.',
      ],
      summary: `Apto clinicamente com cautela; uso sugerido até ${recMins} min enquanto monitorado.`,
      advisoryOnly: true,
    };
  }

  // Case 2: No active injury — check recently cleared injuries in history
  const history = Array.isArray(player.injuryHistory) ? player.injuryHistory : [];
  if (history.length === 0) {
    return {
      playerId: player.id,
      season,
      round,
      clinicalStatus: 'sem_lesao_recente',
      reconditioningPhase: 'pleno',
      sportClearance: 'liberado_pleno',
      isClinicallyCleared: true,
      canPlayMatch: true,
      needsReconditioning: false,
      reconditioningProgress: 100,
      recommendedMaxMinutes: 90,
      cautionLevel: 'nenhuma',
      roundsSinceClearance: null,
      estimatedRoundsToFullClearance: 0,
      sourceInjury: null,
      drivers: [],
      summary: 'Liberado plenamente para competição sem restrições pós-lesão.',
      advisoryOnly: true,
    };
  }

  const currentAbs = toAbsoluteRound(season, round, roundsPerSeason);
  const currentFitness = clamp(Number.isFinite(player.fitness) ? player.fitness : 80, 0, 100);
  const candidates: CandidateEvaluation[] = [];

  for (const entry of history) {
    if (!entry) continue;
    // Minor discomfort or zero-round episodes never trigger artificial reconditioning
    if (entry.severity === 'discomfort' || (entry.roundsMissed ?? 0) <= 0) continue;

    const clearance = resolveEntryClearance(entry, roundsPerSeason);
    if (!clearance) continue;

    const roundsSinceClearance = currentAbs - clearance.clearedAbs;
    if (roundsSinceClearance < 0 || roundsSinceClearance > MAX_RECONDITIONING_LOOKBACK_ROUNDS) {
      continue;
    }

    const baseTarget = computeBaseTargetRounds(entry);
    const { multiplier: recMult } = computeRecurrenceMultiplier(
      history,
      entry.family,
      entry.bodyArea,
      season,
      round,
      currentFitness,
      roundsPerSeason,
    );

    const familyRecBonus = entry.isRecurrence
      ? entry.family === 'muscular'
        ? 0.28
        : entry.family === 'ligament_joint'
          ? 0.25
          : 0.1
      : 0;
    const historyRecBonus = recMult > 1.15 ? clamp((recMult - 1.15) * 0.25, 0, 0.22) : 0;
    // Fisioterapeuta improves individualized recurrence management without eliminating caution
    const physioRecMitigation =
      physioRating !== null
        ? 0.1 + ((physioRating - 50) / 49) * 0.15 // reduces extra recurrence penalty by 10%..25%
        : 0;
    const effectiveRecBonus = (familyRecBonus + historyRecBonus) * (1 - physioRecMitigation);
    const targetRounds = clamp(baseTarget * (1 + effectiveRecBonus), 1.0, 6.8);

    const ratePerRound = computeReconditioningRatePerRound(
      player,
      entry.family,
      trainingLevel,
      hasFitnessCoach,
      healthParkLevel,
      fitnessCoachRating,
      doctorRating,
      physioRating,
    );

    // Real post-clearance appearances provide a small match-rhythm boost (never skips initial phase)
    const matchRhythmBonus =
      roundsSinceClearance >= 1 ? clamp(postClearanceApps * 0.16, 0, 0.5) : 0;
    const effectiveElapsed = roundsSinceClearance * ratePerRound + matchRhythmBonus;
    const progressRatio = clamp(effectiveElapsed / targetRounds, 0, 1);

    candidates.push({
      entry,
      clearedSeason: clearance.clearedSeason,
      clearedRound: clearance.clearedRound,
      clearedAbs: clearance.clearedAbs,
      inferred: clearance.inferred,
      roundsSinceClearance,
      targetRounds,
      ratePerRound,
      progressRatio,
      recurrenceMultiplier: recMult,
    });
  }

  if (candidates.length === 0) {
    return {
      playerId: player.id,
      season,
      round,
      clinicalStatus: 'sem_lesao_recente',
      reconditioningPhase: 'pleno',
      sportClearance: 'liberado_pleno',
      isClinicallyCleared: true,
      canPlayMatch: true,
      needsReconditioning: false,
      reconditioningProgress: 100,
      recommendedMaxMinutes: 90,
      cautionLevel: 'nenhuma',
      roundsSinceClearance: null,
      estimatedRoundsToFullClearance: 0,
      sourceInjury: null,
      drivers: [],
      summary: 'Liberado plenamente para competição sem restrições pós-lesão.',
      advisoryOnly: true,
    };
  }

  // Pick the most restricting recent recovery (lowest progressRatio, tie-break most recent clearance)
  candidates.sort((a, b) => {
    if (Math.abs(a.progressRatio - b.progressRatio) > 1e-6) {
      return a.progressRatio - b.progressRatio;
    }
    return b.clearedAbs - a.clearedAbs;
  });

  const activeCand = candidates[0];
  const { entry, roundsSinceClearance, targetRounds, ratePerRound, progressRatio } = activeCand;
  const sourceInjury: ReturnToPlaySourceInjury = {
    id: entry.id,
    family: entry.family,
    severity: entry.severity,
    bodyArea: entry.bodyArea,
    label: entry.label,
    roundsMissed: entry.roundsMissed,
    isRecurrence: Boolean(entry.isRecurrence),
    clearedSeason: activeCand.clearedSeason,
    clearedRound: activeCand.clearedRound,
    clearanceDateInferred: activeCand.inferred,
  };

  if (progressRatio >= 0.999) {
    return {
      playerId: player.id,
      season,
      round,
      clinicalStatus: 'curado_recente',
      reconditioningPhase: 'pleno',
      sportClearance: 'liberado_pleno',
      isClinicallyCleared: true,
      canPlayMatch: true,
      needsReconditioning: false,
      reconditioningProgress: 100,
      recommendedMaxMinutes: 90,
      cautionLevel: 'nenhuma',
      roundsSinceClearance,
      estimatedRoundsToFullClearance: 0,
      sourceInjury,
      drivers: ['Recondicionamento pós-lesão concluído; liberação esportiva plena.'],
      summary: 'Recuperação clínica e recondicionamento concluídos; liberado para 90 minutos.',
      advisoryOnly: true,
    };
  }

  const reconditioningProgress = Math.round(clamp(progressRatio * 100, 0, 99));
  const remainingEffective = Math.max(0, targetRounds * (1 - progressRatio));
  const estimatedRoundsToFullClearance = Math.max(1, Math.ceil(remainingEffective / ratePerRound));

  let reconditioningPhase: ReconditioningPhase;
  let sportClearance: SportClearanceStatus;
  let recommendedMaxMinutes: number;
  let cautionLevel: ReturnToPlayCautionLevel;

  if (progressRatio < 0.35) {
    reconditioningPhase = 'recondicionamento_inicial';
    sportClearance = 'recondicionamento';
    recommendedMaxMinutes = getInitialMaxMinutesForInjury(
      entry.family,
      entry.severity,
      Boolean(entry.isRecurrence),
    );
    cautionLevel =
      entry.severity === 'long_term' || Boolean(entry.isRecurrence) || entry.family === 'ligament_joint'
        ? 'alta'
        : 'moderada';
  } else if (progressRatio < 0.68) {
    reconditioningPhase = 'recondicionamento_progressivo';
    sportClearance = 'liberado_minutos_restritos';
    recommendedMaxMinutes = entry.family === 'contusion' ? 75 : 60;
    cautionLevel = entry.family === 'contusion' ? 'baixa' : 'moderada';
  } else {
    reconditioningPhase = 'liberado_progressivo';
    sportClearance = 'liberado_gradual';
    recommendedMaxMinutes = 75;
    cautionLevel = 'baixa';
  }

  const familyText =
    entry.family === 'muscular'
      ? 'lesão muscular'
      : entry.family === 'ligament_joint'
        ? 'lesão ligamentar/articular'
        : 'contusão';

  const drivers: string[] = [
    `Alta clínica recente após ${familyText}; em transição física (${reconditioningProgress}%).`,
  ];
  if (entry.family === 'ligament_joint') {
    drivers.push('Protocolo ligamentar exige progressão mais cautelosa de carga e minutos.');
  } else if (entry.family === 'muscular') {
    drivers.push('Retorno muscular prioriza controle de esforço e prevenção de nova sobrecarga.');
  } else {
    drivers.push('Retorno de contusão tende a evoluir com rapidez conforme resposta nos treinos.');
  }

  if (entry.isRecurrence || activeCand.recurrenceMultiplier > 1.2) {
    drivers.push('Histórico de recorrência reforça recomendação de retorno gradual.');
  }

  const profile = ensurePlayerPhysicalProfile(player);
  const familyAttr = profile[getRecoveryAttributeForFamily(entry.family)];
  if (familyAttr < 48 || profile.muscleRecovery < 48) {
    drivers.push('Resposta individual de recondicionamento mais gradual.');
  }

  if (physioRating !== null && (entry.isRecurrence || activeCand.recurrenceMultiplier > 1.2)) {
    drivers.push('Acompanhamento de fisioterapia reforça controle da recorrência na transição.');
  } else if (physioRating !== null || hasFitnessCoach || doctorRating !== null || trainingLevel >= 4 || healthParkLevel >= 3) {
    drivers.push('Suporte médico e estrutura física do clube favorecem evolução segura no recondicionamento.');
  }

  const summary =
    reconditioningPhase === 'recondicionamento_inicial'
      ? `Curado clinicamente, mas em recondicionamento inicial; uso gradual sugerido até ${recommendedMaxMinutes} min.`
      : reconditioningPhase === 'recondicionamento_progressivo'
        ? `Em recondicionamento progressivo pós-${familyText}; liberação consultiva até ${recommendedMaxMinutes} min.`
        : `Fase final de transição física; liberação gradual sugerida até ${recommendedMaxMinutes} min.`;

  return {
    playerId: player.id,
    season,
    round,
    clinicalStatus: 'curado_recente',
    reconditioningPhase,
    sportClearance,
    isClinicallyCleared: true,
    canPlayMatch: true,
    needsReconditioning: true,
    reconditioningProgress,
    recommendedMaxMinutes,
    cautionLevel,
    roundsSinceClearance,
    estimatedRoundsToFullClearance,
    sourceInjury,
    drivers,
    summary,
    advisoryOnly: true,
  };
}

/**
 * Projects a ReturnToPlayAssessment into the compact frozen advisory attached to
 * PreMatchMedicalAdvisory (returns undefined when full readiness applies).
 */
export function toPreMatchReturnToPlayAdvisory(
  assessment: ReturnToPlayAssessment | null | undefined,
): PreMatchReturnToPlayAdvisory | undefined {
  if (!assessment || !assessment.needsReconditioning || !assessment.isClinicallyCleared) {
    return undefined;
  }
  if (
    assessment.reconditioningPhase !== 'recondicionamento_inicial' &&
    assessment.reconditioningPhase !== 'recondicionamento_progressivo' &&
    assessment.reconditioningPhase !== 'liberado_progressivo'
  ) {
    return undefined;
  }
  if (
    assessment.sportClearance !== 'recondicionamento' &&
    assessment.sportClearance !== 'liberado_minutos_restritos' &&
    assessment.sportClearance !== 'liberado_gradual'
  ) {
    return undefined;
  }
  if (assessment.cautionLevel === 'nenhuma') {
    return undefined;
  }
  return Object.freeze({
    phase: assessment.reconditioningPhase,
    sportClearance: assessment.sportClearance,
    recommendedMaxMinutes: assessment.recommendedMaxMinutes,
    reconditioningProgress: assessment.reconditioningProgress,
    cautionLevel: assessment.cautionLevel,
    injuryFamily: assessment.sourceInjury?.family ?? 'muscular',
  });
}

/**
 * Unified read-only availability check distinguishing clinical unavailability,
 * post-injury reconditioning, gradual clearance, and unrestricted readiness.
 */
export function getPlayerAvailabilityStatus(
  player: Player,
  season: number,
  round: number,
  options?: {
    trainingLevel?: number;
    hasFitnessCoach?: boolean;
    healthParkLevel?: number;
    fitnessCoachRating?: number | null;
    doctorRating?: number | null;
    physioRating?: number | null;
    recentPostClearanceAppearances?: number;
  },
): {
  canPlayMatch: boolean;
  sportClearance: SportClearanceStatus;
  recommendedMaxMinutes: number;
  assessment: ReturnToPlayAssessment;
} {
  const assessment = assessPlayerReturnToPlay({
    player,
    season,
    round,
    ...options,
  });
  return {
    canPlayMatch: assessment.canPlayMatch,
    sportClearance: assessment.sportClearance,
    recommendedMaxMinutes: assessment.recommendedMaxMinutes,
    assessment,
  };
}

/**
 * Counts real post-clearance appearances from played fixture MatchReports in the current season.
 * Returns 0 safely when no reports exist (never fabricates history).
 */
export function countPostClearanceAppearancesFromFixtures(
  fixtures: ReadonlyArray<{
    played: boolean;
    homeClubId: string;
    awayClubId: string;
    report?: {
      season: number;
      round: number;
      players?: Record<string, { team: 'home' | 'away'; minutes: number }>;
    };
  }> | undefined,
  clubId: string,
  player: Player,
  season: number,
  round: number,
  roundsPerSeason: number = ROUNDS_PER_SEASON_INDEX,
): number {
  if (!Array.isArray(fixtures) || fixtures.length === 0) return 0;
  const history = Array.isArray(player.injuryHistory) ? player.injuryHistory : [];
  if (history.length === 0) return 0;

  let latestClearedAbs: number | null = null;
  for (const entry of history) {
    if (!entry || entry.severity === 'discomfort' || (entry.roundsMissed ?? 0) <= 0) continue;
    const cl = resolveEntryClearance(entry, roundsPerSeason);
    if (!cl) continue;
    if (latestClearedAbs === null || cl.clearedAbs > latestClearedAbs) {
      latestClearedAbs = cl.clearedAbs;
    }
  }
  if (latestClearedAbs === null) return 0;

  const currentAbs = toAbsoluteRound(season, round, roundsPerSeason);
  let count = 0;
  for (const fx of fixtures) {
    if (!fx?.played || !fx.report?.players) continue;
    if (fx.homeClubId !== clubId && fx.awayClubId !== clubId) continue;
    if (fx.report.season !== season) continue;
    const fxAbs = toAbsoluteRound(fx.report.season, fx.report.round, roundsPerSeason);
    if (fxAbs < latestClearedAbs || fxAbs >= currentAbs) continue;
    const side: 'home' | 'away' = fx.homeClubId === clubId ? 'home' : 'away';
    const perf = fx.report.players[player.id];
    if (perf && perf.team === side && perf.minutes > 0) {
      count += 1;
    }
  }
  return count;
}

/**
 * Evaluates return-to-play status for all senior players in a squad (read-only).
 */
export function assessSquadReturnToPlay(params: {
  players: ReadonlyArray<Player>;
  clubId: string;
  season: number;
  round: number;
  trainingLevel?: number;
  hasFitnessCoach?: boolean;
  healthParkLevel?: number;
  fitnessCoachRating?: number | null;
  doctorRating?: number | null;
  physioRating?: number | null;
  postClearanceAppearancesByPlayerId?: Readonly<Record<string, number>>;
}): Record<string, ReturnToPlayAssessment> {
  const result: Record<string, ReturnToPlayAssessment> = {};
  for (const p of params.players) {
    if (!isSeniorSquadPlayer(p)) continue;
    result[p.id] = assessPlayerReturnToPlay({
      player: p,
      season: params.season,
      round: params.round,
      trainingLevel: params.trainingLevel,
      hasFitnessCoach: params.hasFitnessCoach,
      healthParkLevel: params.healthParkLevel,
      fitnessCoachRating: params.fitnessCoachRating,
      doctorRating: params.doctorRating,
      physioRating: params.physioRating,
      recentPostClearanceAppearances: params.postClearanceAppearancesByPlayerId?.[p.id] ?? 0,
    });
  }
  return result;
}
