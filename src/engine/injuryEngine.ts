import {
  ActivePlayerInjury,
  Club,
  GameState,
  InjuryFamily,
  InjuryHistoryEntry,
  InjurySeverity,
  MatchPlayerInjuryDetail,
  Player,
  PlayerPhysicalProfile,
} from '../types/game';
import { clamp, createSeededRng } from './playerIdentityEngine';

export const MAX_INJURY_HISTORY = 12;
const ROUNDS_PER_SEASON_INDEX = 46;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function toAbsoluteRound(season: number, round: number): number {
  return Math.max(0, season) * ROUNDS_PER_SEASON_INDEX + Math.max(0, round);
}

interface InjuryCatalogEntry {
  bodyArea: string;
  labels: Record<InjurySeverity, string>;
}

const INJURY_CATALOG: Record<InjuryFamily, InjuryCatalogEntry[]> = {
  muscular: [
    {
      bodyArea: 'posterior_coxa',
      labels: {
        discomfort: 'Desconforto no posterior da coxa',
        monitoring: 'Fadiga muscular no posterior da coxa',
        incapacitating: 'Estiramento no posterior da coxa',
        long_term: 'Lesão muscular grave no posterior da coxa',
      },
    },
    {
      bodyArea: 'panturrilha',
      labels: {
        discomfort: 'Desconforto na panturrilha',
        monitoring: 'Sobrecarga na panturrilha',
        incapacitating: 'Estiramento na panturrilha',
        long_term: 'Ruptura muscular na panturrilha',
      },
    },
    {
      bodyArea: 'adutor',
      labels: {
        discomfort: 'Desconforto no adutor da coxa',
        monitoring: 'Sobrecarga no adutor da coxa',
        incapacitating: 'Lesão no adutor da coxa',
        long_term: 'Lesão grave no adutor da coxa',
      },
    },
    {
      bodyArea: 'quadriceps',
      labels: {
        discomfort: 'Desconforto no quadríceps',
        monitoring: 'Fadiga muscular no quadríceps',
        incapacitating: 'Estiramento no quadríceps',
        long_term: 'Lesão muscular grau 3 no quadríceps',
      },
    },
  ],
  contusion: [
    {
      bodyArea: 'tornozelo',
      labels: {
        discomfort: 'Pancada no tornozelo',
        monitoring: 'Contusão leve no tornozelo',
        incapacitating: 'Trauma por impacto no tornozelo',
        long_term: 'Trauma grave no tornozelo',
      },
    },
    {
      bodyArea: 'coxa',
      labels: {
        discomfort: 'Pancada na coxa',
        monitoring: 'Contusão muscular na coxa',
        incapacitating: 'Contusão forte na coxa',
        long_term: 'Hematoma profundo na coxa',
      },
    },
    {
      bodyArea: 'canela',
      labels: {
        discomfort: 'Pancada na canela',
        monitoring: 'Contusão na tíbia',
        incapacitating: 'Trauma forte na canela',
        long_term: 'Fissura por impacto na perna',
      },
    },
    {
      bodyArea: 'ombro',
      labels: {
        discomfort: 'Pancada no ombro',
        monitoring: 'Contusão no ombro',
        incapacitating: 'Trauma no ombro',
        long_term: 'Luxação no ombro',
      },
    },
    {
      bodyArea: 'costela',
      labels: {
        discomfort: 'Pancada nas costelas',
        monitoring: 'Contusão torácica leve',
        incapacitating: 'Trauma nas costelas',
        long_term: 'Fratura costal por impacto',
      },
    },
  ],
  ligament_joint: [
    {
      bodyArea: 'tornozelo',
      labels: {
        discomfort: 'Incômodo articular no tornozelo',
        monitoring: 'Entorse leve no tornozelo',
        incapacitating: 'Entorse no tornozelo',
        long_term: 'Lesão ligamentar no tornozelo',
      },
    },
    {
      bodyArea: 'joelho',
      labels: {
        discomfort: 'Desconforto articular no joelho',
        monitoring: 'Entorse leve no joelho',
        incapacitating: 'Lesão meniscal / articular no joelho',
        long_term: 'Lesão ligamentar no joelho',
      },
    },
    {
      bodyArea: 'pubis',
      labels: {
        discomfort: 'Incômodo no púbis',
        monitoring: 'Pubalgia inicial',
        incapacitating: 'Pubalgia aguda',
        long_term: 'Pubalgia prolongada',
      },
    },
    {
      bodyArea: 'ombro',
      labels: {
        discomfort: 'Incômodo articular no ombro',
        monitoring: 'Distensão articular no ombro',
        incapacitating: 'Entorse acromioclavicular no ombro',
        long_term: 'Lesão ligamentar no ombro',
      },
    },
  ],
};

function pickCatalogEntry(
  family: InjuryFamily,
  rng: () => number,
  preferredAreas?: string[],
): InjuryCatalogEntry {
  const entries = INJURY_CATALOG[family];
  if (preferredAreas && preferredAreas.length > 0 && rng() < 0.72) {
    const filtered = entries.filter((e) => preferredAreas.includes(e.bodyArea));
    if (filtered.length > 0) {
      return filtered[Math.floor(rng() * filtered.length) % filtered.length];
    }
  }
  return entries[Math.floor(rng() * entries.length) % entries.length];
}

function rollDurationRounds(
  family: InjuryFamily,
  severity: InjurySeverity,
  rng: () => number,
): number {
  if (severity === 'discomfort') return 0;
  if (severity === 'monitoring') {
    if (family === 'contusion') return rng() < 0.55 ? 0 : 1;
    if (family === 'ligament_joint') return rng() < 0.5 ? 1 : 2;
    return Math.floor(rng() * 3); // 0..2
  }
  if (severity === 'incapacitating') {
    if (family === 'contusion') return 1 + Math.floor(rng() * 4); // 1..4
    if (family === 'ligament_joint') return 2 + Math.floor(rng() * 4); // 2..5
    return 1 + Math.floor(rng() * 5); // 1..5
  }
  // long_term
  if (family === 'ligament_joint') {
    return 8 + Math.floor(rng() * 13); // 8..20
  }
  if (family === 'muscular') {
    return 6 + Math.floor(rng() * 7); // 6..12
  }
  return 6 + Math.floor(rng() * 5); // 6..10
}

/**
 * Deterministically ensures a player's physical profile (injuryProneness & muscleRecovery).
 * Preserves existing values (clamped) for idempotent migrations.
 */
export function ensurePlayerPhysicalProfile(
  player: Pick<Player, 'id' | 'age' | 'position' | 'specialTraits' | 'physicalProfile'>,
): PlayerPhysicalProfile {
  if (
    player.physicalProfile &&
    Number.isFinite(player.physicalProfile.injuryProneness) &&
    Number.isFinite(player.physicalProfile.muscleRecovery)
  ) {
    return {
      injuryProneness: clamp(Math.round(player.physicalProfile.injuryProneness), 15, 88),
      muscleRecovery: clamp(Math.round(player.physicalProfile.muscleRecovery), 25, 95),
    };
  }

  const rng = createSeededRng(`${player.id}_phys`);
  const isModelPro = Boolean(player.specialTraits?.includes('Profissional exemplar'));

  // Bell-shaped distribution centered around 45
  const proneBell = (rng() + rng() + rng()) / 3 - 0.5; // [-0.5, 0.5]
  let injuryProneness = 45 + proneBell * 58;
  if (player.age > 30) {
    injuryProneness += (player.age - 30) * 2.2;
  } else if (player.age <= 20) {
    injuryProneness -= 3;
  }
  if (isModelPro) {
    injuryProneness -= 6;
  }
  if (player.position === 'GOL') {
    injuryProneness -= 4;
  }

  // Bell-shaped distribution centered around 62, fully independent of attributes.stamina
  const recBell = (rng() + rng() + rng()) / 3 - 0.5; // [-0.5, 0.5]
  let muscleRecovery = 62 + recBell * 56;
  if (player.age < 23) {
    muscleRecovery += 6;
  } else if (player.age > 31) {
    muscleRecovery -= (player.age - 31) * 2.5;
  }
  if (isModelPro) {
    muscleRecovery += 6;
  }

  return {
    injuryProneness: clamp(Math.round(injuryProneness), 15, 88),
    muscleRecovery: clamp(Math.round(muscleRecovery), 25, 95),
  };
}

/**
 * Idempotent migration for legacy saves: populates physicalProfile, activeInjury, and injuryHistory.
 */
export function migrateInjurySystemState(state: GameState): GameState {
  if (!state || !state.players) return state;

  let changed = false;
  const migratedPlayers: Record<string, Player> = {};

  for (const [id, p] of Object.entries(state.players)) {
    const profile = ensurePlayerPhysicalProfile(p);
    const hasProfile =
      p.physicalProfile != null &&
      p.physicalProfile.injuryProneness === profile.injuryProneness &&
      p.physicalProfile.muscleRecovery === profile.muscleRecovery;
    const normalizedActive: ActivePlayerInjury | null = p.activeInjury ?? null;
    const hasNormalizedActive = p.activeInjury !== undefined;
    const normalizedHistory: InjuryHistoryEntry[] = Array.isArray(p.injuryHistory)
      ? p.injuryHistory.length > MAX_INJURY_HISTORY
        ? p.injuryHistory.slice(-MAX_INJURY_HISTORY)
        : p.injuryHistory
      : [];
    const hasNormalizedHistory =
      Array.isArray(p.injuryHistory) && p.injuryHistory.length <= MAX_INJURY_HISTORY;

    if (hasProfile && hasNormalizedActive && hasNormalizedHistory) {
      migratedPlayers[id] = p;
    } else {
      changed = true;
      migratedPlayers[id] = {
        ...p,
        physicalProfile: profile,
        activeInjury: normalizedActive,
        injuryHistory: normalizedHistory,
      };
    }
  }

  if (!changed) return state;
  return {
    ...state,
    players: migratedPlayers,
  };
}

/**
 * Computes temporary recurrence risk multiplier with round-based decay.
 * Capped at 2.3x so players never enter permanent/irreversible injury spirals.
 */
export function computeRecurrenceMultiplier(
  history: InjuryHistoryEntry[] | undefined,
  family: InjuryFamily,
  bodyArea: string,
  season: number,
  round: number,
  currentFitness: number,
): { multiplier: number; matchedInjuryId?: string } {
  if (!Array.isArray(history) || history.length === 0) {
    return { multiplier: 1.0 };
  }

  const currentAbs = toAbsoluteRound(season, round);
  let bestBoost = 0;
  let matchedInjuryId: string | undefined;

  for (const entry of history) {
    if (entry.family !== family) continue;
    if (entry.severity === 'discomfort' && entry.roundsMissed === 0) continue;

    const clearedAbs =
      entry.clearedSeason != null && entry.clearedRound != null
        ? toAbsoluteRound(entry.clearedSeason, entry.clearedRound)
        : toAbsoluteRound(entry.season, entry.round) + Math.max(1, entry.roundsMissed);

    const roundsSinceReturn = Math.max(0, currentAbs - clearedAbs);
    const sameArea = entry.bodyArea === bodyArea;
    const windowRounds = sameArea ? 8 : 5;

    if (roundsSinceReturn > windowRounds) continue;

    const decay = (windowRounds - roundsSinceReturn) / windowRounds; // 1.0 -> 0.0
    let boost = sameArea ? 0.68 * decay : 0.24 * decay;
    if (sameArea && entry.severity === 'long_term') {
      boost += 0.22 * decay;
    }

    if (boost > bestBoost) {
      bestBoost = boost;
      matchedInjuryId = entry.id;
    }
  }

  if (bestBoost <= 0) {
    return { multiplier: 1.0 };
  }

  const incompleteReturnBoost =
    currentFitness < 78 ? clamp((78 - currentFitness) / 42, 0, 0.42) : 0;

  const multiplier = clamp(1.0 + bestBoost + incompleteReturnBoost, 1.0, 2.3);
  return {
    multiplier: round2(multiplier),
    matchedInjuryId: multiplier > 1.05 ? matchedInjuryId : undefined,
  };
}

export interface EvaluateMuscularInjuryInput {
  player: Player;
  fitness: number;
  intensityFactor: number; // ~0.85..1.45 from tactical pressing/tempo/mentality
  season: number;
  round: number;
  rng: () => number;
  existingSeverity?: InjurySeverity;
}

/**
 * Evaluates muscular injury risk driven by fatigue, tactical intensity, individual proneness,
 * low muscle recovery, prior discomfort/monitoring, and temporary recurrence window.
 */
export function evaluateMuscularInjury(
  input: EvaluateMuscularInjuryInput,
): MatchPlayerInjuryDetail | null {
  const { player, fitness, intensityFactor, season, round, rng, existingSeverity } = input;
  const profile = ensurePlayerPhysicalProfile(player);

  const pronenessFactor = 0.55 + (profile.injuryProneness / 100) * 1.1; // ~0.71..1.52
  const recoveryVuln =
    profile.muscleRecovery < 55 ? 1 + (55 - profile.muscleRecovery) / 115 : 1.0;

  let fatigueFactor = 0.32;
  if (fitness < 55) {
    fatigueFactor = 2.4 + clamp((55 - fitness) / 20, 0, 1.1);
  } else if (fitness < 70) {
    fatigueFactor = 1.05 + ((70 - fitness) / 15) * 1.35;
  } else if (fitness < 82) {
    fatigueFactor = 0.35 + ((82 - fitness) / 12) * 0.7;
  }

  const priorMult =
    existingSeverity === 'monitoring'
      ? 2.8
      : existingSeverity === 'discomfort'
        ? 2.35
        : 1.0;
  const gkMult = player.position === 'GOL' ? 0.32 : 1.0;

  const entry = pickCatalogEntry('muscular', rng);
  const recurrence = computeRecurrenceMultiplier(
    player.injuryHistory,
    'muscular',
    entry.bodyArea,
    season,
    round,
    fitness,
  );

  const baseProb = 0.018;
  const effectiveProb = clamp(
    baseProb *
      fatigueFactor *
      clamp(intensityFactor, 0.75, 1.6) *
      pronenessFactor *
      recoveryVuln *
      priorMult *
      gkMult *
      recurrence.multiplier,
    0,
    0.26,
  );

  if (rng() >= effectiveProb) {
    return null;
  }

  const sevRoll = rng();
  const severityBias = clamp(
    (fatigueFactor - 1) * 0.08 +
      (profile.injuryProneness - 45) / 400 +
      (recurrence.multiplier - 1) * 0.14,
    -0.08,
    0.26,
  );

  let severity: InjurySeverity;
  if (existingSeverity === 'discomfort' || existingSeverity === 'monitoring') {
    severity = sevRoll < 0.82 - severityBias * 0.4 ? 'incapacitating' : 'long_term';
  } else if (sevRoll < 0.42 - severityBias) {
    severity = 'discomfort';
  } else if (sevRoll < 0.67 - severityBias * 0.6) {
    severity = 'monitoring';
  } else if (sevRoll < 0.94 - severityBias * 0.3) {
    severity = 'incapacitating';
  } else {
    severity = 'long_term';
  }

  const rounds = rollDurationRounds('muscular', severity, rng);
  const forcedExit = severity === 'incapacitating' || severity === 'long_term';

  return {
    family: 'muscular',
    severity,
    bodyArea: entry.bodyArea,
    label: entry.labels[severity],
    rounds,
    forcedExit,
    isRecurrence: Boolean(recurrence.matchedInjuryId),
    recurrenceOfInjuryId: recurrence.matchedInjuryId,
  };
}

export interface EvaluateContactContusionInput {
  player: Player;
  tackleHardness: number; // 0..1
  isCard: boolean;
  isAerial: boolean;
  season: number;
  round: number;
  rng: () => number;
}

/**
 * Evaluates impact/contact contusion risk during fouls, hard tackles, and aerial collisions.
 */
export function evaluateContactContusion(
  input: EvaluateContactContusionInput,
): MatchPlayerInjuryDetail | null {
  const { player, tackleHardness, isCard, isAerial, season, round, rng } = input;
  const profile = ensurePlayerPhysicalProfile(player);

  const hardnessMult = 0.45 + clamp(tackleHardness, 0, 1) * 1.15;
  const cardMult = isCard ? 1.75 : 1.0;
  const aerialMult = isAerial ? 1.25 : 1.0;
  const strengthShield = clamp(1.18 - (player.attributes.strength / 100) * 0.36, 0.82, 1.15);
  const pronenessFactor = 0.72 + (profile.injuryProneness / 100) * 0.58;

  const preferredAreas = isAerial
    ? ['ombro', 'costela', 'tornozelo']
    : ['tornozelo', 'coxa', 'canela'];
  const entry = pickCatalogEntry('contusion', rng, preferredAreas);
  const recurrence = computeRecurrenceMultiplier(
    player.injuryHistory,
    'contusion',
    entry.bodyArea,
    season,
    round,
    player.fitness,
  );

  const baseProb = 0.0045;
  const effectiveProb = clamp(
    baseProb *
      hardnessMult *
      cardMult *
      aerialMult *
      strengthShield *
      pronenessFactor *
      recurrence.multiplier,
    0,
    0.22,
  );

  if (rng() >= effectiveProb) {
    return null;
  }

  const sevRoll = rng();
  const hardShift = clamp((tackleHardness - 0.5) * 0.16 + (isCard ? 0.08 : 0), -0.06, 0.18);

  let severity: InjurySeverity;
  if (sevRoll < 0.46 - hardShift) {
    severity = 'discomfort';
  } else if (sevRoll < 0.74 - hardShift * 0.6) {
    severity = 'monitoring';
  } else if (sevRoll < 0.97 - hardShift * 0.25) {
    severity = 'incapacitating';
  } else {
    severity = 'long_term';
  }

  const rounds = rollDurationRounds('contusion', severity, rng);
  const forcedExit = severity === 'incapacitating' || severity === 'long_term';

  return {
    family: 'contusion',
    severity,
    bodyArea: entry.bodyArea,
    label: entry.labels[severity],
    rounds,
    forcedExit,
    isRecurrence: Boolean(recurrence.matchedInjuryId),
    recurrenceOfInjuryId: recurrence.matchedInjuryId,
  };
}

export interface EvaluateLigamentJointInjuryInput {
  player: Player;
  fitness: number;
  isDuel: boolean;
  isSharpTurn: boolean;
  isKeeperDive: boolean;
  season: number;
  round: number;
  rng: () => number;
}

/**
 * Evaluates rarer ligament/joint injuries from sharp turns, physical duels, or goalkeeper dives.
 */
export function evaluateLigamentJointInjury(
  input: EvaluateLigamentJointInjuryInput,
): MatchPlayerInjuryDetail | null {
  const { player, fitness, isDuel, isSharpTurn, isKeeperDive, season, round, rng } = input;
  const profile = ensurePlayerPhysicalProfile(player);

  const pronenessFactor = 0.55 + (profile.injuryProneness / 100) * 1.05;
  const fatigueMult = fitness < 65 ? 1.55 : fitness < 78 ? 1.15 : 0.85;
  const contextMult =
    (isDuel ? 1.25 : 1.0) * (isSharpTurn ? 1.3 : 1.0) * (isKeeperDive ? 1.25 : 1.0);

  const preferredAreas = isKeeperDive
    ? ['ombro', 'joelho', 'tornozelo']
    : isSharpTurn
      ? ['joelho', 'tornozelo']
      : ['tornozelo', 'joelho', 'pubis'];
  const entry = pickCatalogEntry('ligament_joint', rng, preferredAreas);
  const recurrence = computeRecurrenceMultiplier(
    player.injuryHistory,
    'ligament_joint',
    entry.bodyArea,
    season,
    round,
    fitness,
  );

  const baseProb = 0.0085;
  const effectiveProb = clamp(
    baseProb * fatigueMult * contextMult * pronenessFactor * recurrence.multiplier,
    0,
    0.12,
  );

  if (rng() >= effectiveProb) {
    return null;
  }

  const sevRoll = rng();
  const riskShift = clamp(
    (profile.injuryProneness - 45) / 420 + (recurrence.multiplier - 1) * 0.14,
    -0.06,
    0.2,
  );

  let severity: InjurySeverity;
  if (sevRoll < 0.22 - riskShift * 0.5) {
    severity = 'monitoring';
  } else if (sevRoll < 0.68 - riskShift * 0.6) {
    severity = 'incapacitating';
  } else {
    severity = 'long_term';
  }

  const rounds = rollDurationRounds('ligament_joint', severity, rng);
  const forcedExit = severity === 'incapacitating' || severity === 'long_term';

  return {
    family: 'ligament_joint',
    severity,
    bodyArea: entry.bodyArea,
    label: entry.labels[severity],
    rounds,
    forcedExit,
    isRecurrence: Boolean(recurrence.matchedInjuryId),
    recurrenceOfInjuryId: recurrence.matchedInjuryId,
  };
}

/**
 * Converts a match injury detail into a persisted ActivePlayerInjury record.
 */
export function buildActiveInjuryFromMatchDetail(
  detail: MatchPlayerInjuryDetail,
  playerId: string,
  fixtureId: string,
  season: number,
  round: number,
): ActivePlayerInjury {
  const unavailableForMatch =
    detail.severity === 'incapacitating' ||
    detail.severity === 'long_term' ||
    (detail.severity === 'monitoring' && detail.rounds > 0);

  const aggravationRisk =
    detail.severity === 'long_term'
      ? 0.85
      : detail.severity === 'incapacitating'
        ? 0.65
        : detail.severity === 'monitoring'
          ? 0.4
          : 0.25;

  return {
    id: `inj_${fixtureId}_${playerId}_${season}_${round}`,
    family: detail.family,
    severity: detail.severity,
    bodyArea: detail.bodyArea,
    label: detail.label,
    startedSeason: season,
    startedRound: round,
    initialRounds: detail.rounds,
    roundsRemaining: detail.rounds,
    unavailableForMatch,
    aggravationRisk,
    recurrenceOfInjuryId: detail.recurrenceOfInjuryId,
  };
}

/**
 * Appends an injury history entry while capping history length to keep saves lightweight.
 */
export function appendInjuryHistory(
  history: InjuryHistoryEntry[] | undefined,
  entry: InjuryHistoryEntry,
): InjuryHistoryEntry[] {
  const list = Array.isArray(history) ? [...history, entry] : [entry];
  return list.length > MAX_INJURY_HISTORY ? list.slice(-MAX_INJURY_HISTORY) : list;
}

export interface BetweenRoundsFitnessRecoveryInput {
  player: Player;
  club?: Club;
  hasFitnessCoach: boolean;
  healthParkLevel: number;
  isUserClub: boolean;
}

/**
 * Computes between-rounds fitness recovery using muscleRecovery (NOT attributes.stamina),
 * club training infrastructure, healthPark, fitness coach presence, and age.
 */
export function computeBetweenRoundsFitnessRecovery(
  input: BetweenRoundsFitnessRecoveryInput,
): number {
  const { player, club, hasFitnessCoach, healthParkLevel, isUserClub } = input;
  const profile = ensurePlayerPhysicalProfile(player);

  // 25..95 -> 3.0..8.0 base fitness recovery
  let recovery = 3.0 + ((profile.muscleRecovery - 25) / 70) * 5.0;

  const trainingLevel = clamp(club?.facilities?.training ?? 2, 1, 5);
  recovery += (trainingLevel - 1) * 0.7; // 0..2.8

  if (hasFitnessCoach) {
    recovery += 1.5;
  }

  if (isUserClub) {
    recovery += clamp(healthParkLevel, 0, 5) * 0.55; // 0..2.75
  }

  if (player.age <= 22) {
    recovery += 0.8;
  } else if (player.age >= 33) {
    recovery -= 1.4;
  } else if (player.age >= 30) {
    recovery -= 0.6;
  }

  if (player.specialTraits?.includes('Profissional exemplar')) {
    recovery += 1.0;
  }

  if (player.activeInjury && player.activeInjury.roundsRemaining > 0) {
    recovery -= 1.5;
  }

  return clamp(Math.round(recovery), 2, 14);
}

/**
 * Advances active injury recovery by one round deterministically.
 * Clears activeInjury when roundsRemaining reaches 0 and stamps clearance on injuryHistory.
 */
export function advancePlayerInjuryRecovery(
  player: Player,
  season: number,
  round: number,
  trainingLevel: number,
  hasFitnessCoach: boolean,
): {
  activeInjury: ActivePlayerInjury | null;
  injuryHistory: InjuryHistoryEntry[];
  recovered: boolean;
} {
  const history = Array.isArray(player.injuryHistory) ? [...player.injuryHistory] : [];
  const active = player.activeInjury ?? null;

  if (!active) {
    return { activeInjury: null, injuryHistory: history, recovered: false };
  }

  const stampClearedInHistory = (): InjuryHistoryEntry[] => {
    if (history.length === 0) return history;
    let idx = history.findIndex((h) => h.id === active.id);
    if (idx === -1) {
      for (let i = history.length - 1; i >= 0; i--) {
        if (
          history[i].family === active.family &&
          history[i].bodyArea === active.bodyArea &&
          history[i].clearedSeason == null
        ) {
          idx = i;
          break;
        }
      }
    }
    if (idx === -1) return history;
    const updated = [...history];
    updated[idx] = {
      ...updated[idx],
      clearedSeason: season,
      clearedRound: round,
    };
    return updated;
  };

  if (active.roundsRemaining <= 0) {
    return {
      activeInjury: null,
      injuryHistory: stampClearedInHistory(),
      recovered: true,
    };
  }

  let decrement = 1;
  if (
    active.severity === 'long_term' &&
    active.roundsRemaining >= 8 &&
    trainingLevel >= 4 &&
    hasFitnessCoach &&
    round % 4 === 0
  ) {
    decrement = 2;
  }

  const nextRounds = Math.max(0, active.roundsRemaining - decrement);

  if (nextRounds === 0) {
    return {
      activeInjury: null,
      injuryHistory: stampClearedInHistory(),
      recovered: true,
    };
  }

  const progressRatio = nextRounds / Math.max(1, active.initialRounds);
  const nextAggravationRisk = round2(clamp(active.aggravationRisk * progressRatio, 0.1, 0.9));

  return {
    activeInjury: {
      ...active,
      roundsRemaining: nextRounds,
      aggravationRisk: nextAggravationRisk,
    },
    injuryHistory: history,
    recovered: false,
  };
}

/**
 * Returns true if the player cannot be selected for a match due to an active injury.
 */
export function isPlayerUnavailableDueToInjury(player: Player): boolean {
  return Boolean(
    player.activeInjury?.unavailableForMatch && player.activeInjury.roundsRemaining > 0,
  );
}
