import { buildCoachPersonalityProfile } from '../ai/characterPersonality';
import type {
  Club,
  ClubStaffCoach,
  CoachCompetencies,
  CoachPersonalityTraits,
  FormationKey,
} from '../types/game';
import type {
  CoachDecisionObservation,
  CoachDecisionRecord,
  CoachMatchMemory,
  CoachMatchProfile,
  CoachMatchSnapshot,
  CoachPerformanceDelta,
} from '../types/coachDecision';
import { createMatchRng, deriveMatchSeed } from './matchSeed';

function clampInt(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(val)));
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function isValidCompetencyValue(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val) && val >= 1 && val <= 100;
}

function isValidTraitValue(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val) && val >= 1 && val <= 100;
}

const STYLE_COMPETENCY_OFFSETS: Record<
  ClubStaffCoach['style'],
  { perception: number; judgment: number; execution: number }
> = {
  Ofensivo: { perception: 1, judgment: 0, execution: 2 },
  Equilibrado: { perception: 1, judgment: 2, execution: 1 },
  'Posse & Base': { perception: 3, judgment: 2, execution: -1 },
  'Defesa Sólida': { perception: 1, judgment: 2, execution: 2 },
};

const STYLE_PERSONALITY_BASELINES: Record<
  ClubStaffCoach['style'],
  CoachPersonalityTraits
> = {
  Ofensivo: { riskAppetite: 66, patience: 45, adaptability: 52, demandingness: 58 },
  Equilibrado: { riskAppetite: 50, patience: 52, adaptability: 54, demandingness: 50 },
  'Posse & Base': { riskAppetite: 52, patience: 68, adaptability: 56, demandingness: 52 },
  'Defesa Sólida': { riskAppetite: 34, patience: 64, adaptability: 48, demandingness: 60 },
};

const AXIS_PERMUTATIONS: ReadonlyArray<readonly [number, number, number]> = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];

/**
 * Derives coherent numeric competencies (perception, judgment, execution)
 * from the coach's overall rating, tactical style, and interim status.
 *
 * Supports both the legacy positional signature `(rating, style, isInterim?, seedKey?)`
 * and the object signature `(coach, seedKey?)`. When a `seedKey` (or coach object)
 * is provided for non-interim coaches, applies deterministic zero-sum asymmetry
 * (±4..±9) so coaches with the same overall rating exhibit distinct profiles while
 * keeping their mean aligned with `rating`.
 */
export function deriveCoachCompetencies(
  rating: number,
  style: ClubStaffCoach['style'],
  isInterim?: boolean,
  seedKey?: string,
): CoachCompetencies;
export function deriveCoachCompetencies(
  coach: Pick<ClubStaffCoach, 'style' | 'rating' | 'isInterim' | 'name'>,
  seedKey?: string,
): CoachCompetencies;
export function deriveCoachCompetencies(
  ratingOrCoach: number | Pick<ClubStaffCoach, 'style' | 'rating' | 'isInterim' | 'name'>,
  styleOrSeedKey?: ClubStaffCoach['style'] | string,
  isInterimArg = false,
  seedKeyArg?: string,
): CoachCompetencies {
  let rating: number;
  let style: ClubStaffCoach['style'];
  let isInterim: boolean;
  let resolvedSeedKey: string | undefined;

  if (typeof ratingOrCoach === 'object' && ratingOrCoach !== null) {
    rating = ratingOrCoach.rating;
    style = ratingOrCoach.style;
    isInterim = Boolean(ratingOrCoach.isInterim);
    resolvedSeedKey = typeof styleOrSeedKey === 'string' ? styleOrSeedKey : ratingOrCoach.name;
  } else {
    rating = ratingOrCoach;
    style = (styleOrSeedKey as ClubStaffCoach['style']) ?? 'Equilibrado';
    isInterim = Boolean(isInterimArg);
    resolvedSeedKey = seedKeyArg;
  }

  const safeRating = Number.isFinite(rating) ? rating : 70;
  const base = clampInt(safeRating, 50, 99);
  const offsets = STYLE_COMPETENCY_OFFSETS[style] ?? STYLE_COMPETENCY_OFFSETS.Equilibrado;

  if (isInterim) {
    return {
      perception: clampInt(base - 3 + offsets.perception, 45, 76),
      judgment: clampInt(base - 2 + offsets.judgment, 45, 76),
      execution: clampInt(base - 4 + offsets.execution, 45, 76),
    };
  }

  if (resolvedSeedKey) {
    const rng = createMatchRng(deriveMatchSeed(`coach_comp:${resolvedSeedKey}:${style}`, base, 2026));
    const major = 4 + Math.floor(rng() * 6); // 4..9
    const minorA = Math.round(major * 0.45); // 2..4
    const minorB = major - minorA; // 2..5
    const sign = rng() < 0.5 ? 1 : -1;
    const rawDeltas = [sign * major, -sign * minorA, -sign * minorB];
    const perm = AXIS_PERMUTATIONS[Math.floor(rng() * AXIS_PERMUTATIONS.length) % AXIS_PERMUTATIONS.length];
    return {
      perception: clampInt(base + offsets.perception + rawDeltas[perm[0]], 45, 99),
      judgment: clampInt(base + offsets.judgment + rawDeltas[perm[1]], 45, 99),
      execution: clampInt(base + offsets.execution + rawDeltas[perm[2]], 45, 99),
    };
  }

  return {
    perception: clampInt(base + offsets.perception, 45, 99),
    judgment: clampInt(base + offsets.judgment, 45, 99),
    execution: clampInt(base + offsets.execution, 45, 99),
  };
}

/**
 * Ensures a coach object has complete, valid competencies without overwriting
 * any valid existing competency values (safe for legacy save migration).
 */
export function ensureCoachCompetencies<T extends ClubStaffCoach>(coach: T): T {
  const existing = coach.competencies;
  if (
    existing &&
    isValidCompetencyValue(existing.perception) &&
    isValidCompetencyValue(existing.judgment) &&
    isValidCompetencyValue(existing.execution)
  ) {
    return coach;
  }

  const derived = deriveCoachCompetencies(coach.rating, coach.style, Boolean(coach.isInterim));
  return {
    ...coach,
    competencies: {
      perception: isValidCompetencyValue(existing?.perception)
        ? Math.round(existing.perception)
        : derived.perception,
      judgment: isValidCompetencyValue(existing?.judgment)
        ? Math.round(existing.judgment)
        : derived.judgment,
      execution: isValidCompetencyValue(existing?.execution)
        ? Math.round(existing.execution)
        : derived.execution,
    },
  };
}

/**
 * Derives deterministic behavioral personality traits (1..100) for a coach
 * from their name, tactical style, and rating.
 */
export function deriveCoachPersonalityTraits(
  coach: Pick<ClubStaffCoach, 'name' | 'style' | 'rating' | 'isInterim'>,
): CoachPersonalityTraits {
  const safeRating = Number.isFinite(coach.rating) ? coach.rating : 70;
  const baseline = STYLE_PERSONALITY_BASELINES[coach.style] ?? STYLE_PERSONALITY_BASELINES.Equilibrado;
  const rng = createMatchRng(
    deriveMatchSeed(`coach_pers:${coach.name}:${coach.style}`, Math.round(safeRating), 2026),
  );
  const spread = coach.style === 'Equilibrado' ? 16 : 14;
  const jitter = () => Math.round((rng() * 2 - 1) * spread);
  const ratingDemandShift = Math.round((safeRating - 72) * 0.25);
  const interimRiskShift = coach.isInterim ? -6 : 0;
  const interimDemandShift = coach.isInterim ? -8 : 0;

  return {
    riskAppetite: clampInt(baseline.riskAppetite + jitter() + interimRiskShift, 1, 100),
    patience: clampInt(baseline.patience + jitter(), 1, 100),
    adaptability: clampInt(baseline.adaptability + jitter(), 1, 100),
    demandingness: clampInt(
      baseline.demandingness + jitter() + ratingDemandShift + interimDemandShift,
      1,
      100,
    ),
  };
}

/**
 * Idempotent migration helper: ensures a coach has valid `personalityTraits` (1..100)
 * without overwriting valid existing values.
 */
export function ensureCoachPersonalityTraits<T extends ClubStaffCoach>(coach: T): T {
  const existing = coach.personalityTraits;
  if (
    existing &&
    isValidTraitValue(existing.riskAppetite) &&
    isValidTraitValue(existing.patience) &&
    isValidTraitValue(existing.adaptability) &&
    isValidTraitValue(existing.demandingness)
  ) {
    const roundedRisk = clampInt(existing.riskAppetite, 1, 100);
    const roundedPat = clampInt(existing.patience, 1, 100);
    const roundedAdapt = clampInt(existing.adaptability, 1, 100);
    const roundedDemand = clampInt(existing.demandingness, 1, 100);
    if (
      existing.riskAppetite === roundedRisk &&
      existing.patience === roundedPat &&
      existing.adaptability === roundedAdapt &&
      existing.demandingness === roundedDemand
    ) {
      return coach;
    }
    return {
      ...coach,
      personalityTraits: {
        riskAppetite: roundedRisk,
        patience: roundedPat,
        adaptability: roundedAdapt,
        demandingness: roundedDemand,
      },
    };
  }

  const derived = deriveCoachPersonalityTraits(coach);
  return {
    ...coach,
    personalityTraits: {
      riskAppetite: isValidTraitValue(existing?.riskAppetite)
        ? clampInt(existing.riskAppetite, 1, 100)
        : derived.riskAppetite,
      patience: isValidTraitValue(existing?.patience)
        ? clampInt(existing.patience, 1, 100)
        : derived.patience,
      adaptability: isValidTraitValue(existing?.adaptability)
        ? clampInt(existing.adaptability, 1, 100)
        : derived.adaptability,
      demandingness: isValidTraitValue(existing?.demandingness)
        ? clampInt(existing.demandingness, 1, 100)
        : derived.demandingness,
    },
  };
}

const OPPONENT_COACH_FIRST_NAMES = [
  'Eduardo',
  'Marcelo',
  'Rodrigo',
  'Gustavo',
  'Fernando',
  'Paulo',
  'Ricardo',
  'Thiago',
  'Lucas',
  'Bruno',
  'Rafael',
  'Henrique',
  'André',
  'Cláudio',
  'Sérgio',
  'Fábio',
  'Diego',
  'Maurício',
  'Vinícius',
  'Leandro',
];

const OPPONENT_COACH_LAST_NAMES = [
  'Baptista',
  'Oliveira',
  'Mendes',
  'Ferreira',
  'Ribeiro',
  'Carvalho',
  'Nogueira',
  'Teixeira',
  'Barbosa',
  'Martins',
  'Cardoso',
  'Machado',
  'Almeida',
  'Pereira',
  'Cavalcanti',
  'Fonseca',
  'Gomes',
  'Monteiro',
  'Silveira',
  'Vasconcelos',
];

const COACH_STYLES: ClubStaffCoach['style'][] = [
  'Ofensivo',
  'Equilibrado',
  'Posse & Base',
  'Defesa Sólida',
];

function isValidPersistedClubCoach(coach: unknown): coach is ClubStaffCoach {
  if (!coach || typeof coach !== 'object') return false;
  const c = coach as Partial<ClubStaffCoach>;
  return (
    typeof c.name === 'string' &&
    c.name.trim().length > 0 &&
    typeof c.style === 'string' &&
    c.style in STYLE_PERSONALITY_BASELINES &&
    typeof c.preferredFormation === 'string' &&
    c.preferredFormation.length > 0
  );
}

/**
 * Produces a deterministic, season-independent persistent identifier for an opponent coach.
 * Pure string hash — never consumes RNG and stays stable across seasons.
 */
export function deriveStableOpponentCoachId(
  clubId: string,
  coach: Pick<ClubStaffCoach, 'name' | 'style' | 'preferredFormation'>,
): string {
  const sig = `${clubId}|${coach.name.trim().toLowerCase()}|${coach.style}|${coach.preferredFormation}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < sig.length; i++) {
    hash ^= sig.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const hex = (hash >>> 0).toString(16).padStart(8, '0');
  return `opp_coach_${clubId}_${hex}`;
}

function ensurePersistentOpponentCoachId(
  clubId: string,
  coach: ClubStaffCoach,
): ClubStaffCoach {
  const normalized = ensureCoachPersonalityTraits(ensureCoachCompetencies(coach));
  if (typeof normalized.id === 'string' && normalized.id.trim().length > 0) {
    return normalized;
  }
  return {
    ...normalized,
    id: deriveStableOpponentCoachId(clubId, normalized),
  };
}

/**
 * Explicitly replaces a club's persisted coach (for hiring/dismissal/event flows),
 * normalizing missing competencies and personality traits and guaranteeing a distinct
 * persistent id when replacing an existing coach.
 */
export function replaceClubCoach(club: Club, nextCoach: ClubStaffCoach): Club {
  const normalized = ensureCoachPersonalityTraits(ensureCoachCompetencies(nextCoach));
  const previousId =
    typeof club.coach?.id === 'string' && club.coach.id.trim().length > 0
      ? club.coach.id.trim()
      : club.coach && isValidPersistedClubCoach(club.coach)
        ? deriveStableOpponentCoachId(club.id, club.coach)
        : null;

  let nextId =
    typeof normalized.id === 'string' && normalized.id.trim().length > 0
      ? normalized.id.trim()
      : deriveStableOpponentCoachId(club.id, normalized);

  if (previousId !== null && nextId === previousId) {
    const base = nextId.replace(/_r(\d+)$/, '');
    const revMatch = nextId.match(/_r(\d+)$/);
    const nextRev = revMatch ? Number(revMatch[1]) + 1 : 2;
    nextId = `${base}_r${nextRev}`;
  }

  return {
    ...club,
    coach: {
      ...normalized,
      id: nextId,
    },
  };
}

/**
 * Returns the club's persisted coach (normalized idempotently) when present,
 * or falls back to deterministic generation when the club has no coach yet.
 */
export function ensureClubCoach(
  club: Club,
  worldSeed = 2026,
  season = 1,
): ClubStaffCoach {
  if (isValidPersistedClubCoach(club.coach)) {
    return ensurePersistentOpponentCoachId(club.id, club.coach);
  }
  return buildDeterministicOpponentCoach(club, season, worldSeed);
}

/**
 * Returns a club's persisted coach if present, or generates a deterministic operational
 * coach profile for clubs that do not yet have a persisted coach record.
 */
export function buildDeterministicOpponentCoach(
  club: Club,
  season: number,
  worldSeed = 2026,
): ClubStaffCoach {
  if (isValidPersistedClubCoach(club.coach)) {
    return ensurePersistentOpponentCoachId(club.id, club.coach);
  }

  const seed = deriveMatchSeed(`opp_coach:${club.id}`, season, worldSeed);
  const rng = createMatchRng(seed);

  const firstName =
    OPPONENT_COACH_FIRST_NAMES[Math.floor(rng() * OPPONENT_COACH_FIRST_NAMES.length)];
  const lastName =
    OPPONENT_COACH_LAST_NAMES[Math.floor(rng() * OPPONENT_COACH_LAST_NAMES.length)];

  const styleByTactics: ClubStaffCoach['style'] =
    club.tactics.mentality === 'ofensiva' || club.tactics.mentality === 'pressao_total'
      ? 'Ofensivo'
      : club.tactics.mentality === 'defensiva'
        ? 'Defesa Sólida'
        : club.tactics.passingStyle === 'curto'
          ? 'Posse & Base'
          : 'Equilibrado';

  const style =
    rng() < 0.65
      ? styleByTactics
      : COACH_STYLES[Math.floor(rng() * COACH_STYLES.length)];

  const ratingOffset = Math.floor(rng() * 5) - 2;
  const rating = clampInt(62 + (club.reputation - 55) * 0.55 + ratingOffset, 62, 90);
  const preferredFormation: FormationKey = club.tactics.formation;
  const name = `${firstName} ${lastName}`;
  const baseComp = deriveCoachCompetencies(
    { name, style, rating, isInterim: false },
    `opp:${club.id}:s${season}:w${worldSeed}`,
  );

  const competencies: CoachCompetencies = {
    perception: clampInt(baseComp.perception + Math.floor(rng() * 5) - 2, 45, 99),
    judgment: clampInt(baseComp.judgment + Math.floor(rng() * 5) - 2, 45, 99),
    execution: clampInt(baseComp.execution + Math.floor(rng() * 5) - 2, 45, 99),
  };

  const personalityTraits = deriveCoachPersonalityTraits({
    name,
    style,
    rating,
    isInterim: false,
  });

  return {
    id: deriveStableOpponentCoachId(club.id, { name, style, preferredFormation }),
    name,
    style,
    rating,
    preferredFormation,
    weeklyWage: clampInt(12_000 + (rating - 60) * 3_000, 10_000, 140_000),
    trust: 75,
    isInterim: false,
    competencies,
    personalityTraits,
  };
}

/**
 * Builds the match-ready CoachMatchProfile from a ClubStaffCoach,
 * reusing buildCoachPersonalityProfile() for behavioral identity.
 */
export function buildCoachMatchProfile(
  coach: ClubStaffCoach,
  options: {
    clubId: string;
    side: 'home' | 'away';
    season: number;
    isUserClub: boolean;
  },
): CoachMatchProfile {
  const normalized = ensureCoachPersonalityTraits(ensureCoachCompetencies(coach));
  const personality = buildCoachPersonalityProfile(normalized);
  const explicitId =
    typeof normalized.id === 'string' && normalized.id.trim().length > 0
      ? normalized.id.trim()
      : null;
  const coachId =
    explicitId ??
    (options.isUserClub
      ? `user_coach_${options.clubId}`
      : deriveStableOpponentCoachId(options.clubId, normalized));

  return {
    coachId,
    name: normalized.name,
    clubId: options.clubId,
    side: options.side,
    style: normalized.style,
    rating: normalized.rating,
    preferredFormation: normalized.preferredFormation,
    competencies: { ...normalized.competencies! },
    personalityTraits: { ...normalized.personalityTraits! },
    personality,
    isInterim: Boolean(normalized.isInterim),
    isUserClub: options.isUserClub,
  };
}

/**
 * Derives an independent deterministic RNG seed for a team's coach decision stream
 * from the match seed and team side, without consuming the main match RNG.
 */
export function deriveCoachStreamSeed(matchSeed: number, side: 'home' | 'away'): number {
  return deriveMatchSeed(`coach_stream:${side}`, 1, matchSeed);
}

/**
 * Derives an independent deterministic RNG seed for in-match injury evaluations
 * so injury mechanics never perturb the main match RNG or coach decision streams.
 */
export function deriveInjuryStreamSeed(matchSeed: number): number {
  return deriveMatchSeed('injury_stream', 1, matchSeed);
}

/**
 * Derives a deterministic seed for a substitute's match day-form factor so
 * voluntary substitutions do not consume rolls from the coach decision RNG stream.
 */
export function deriveSubDayFormSeed(
  fixtureId: string,
  side: 'home' | 'away',
  playerId: string,
  minute: number,
): number {
  return deriveMatchSeed(`sub_day_form:${fixtureId}:${side}:${playerId}`, minute, 2026);
}

/**
 * Creates an independent deterministic RNG stream for a team's coach.
 * Never exposed to the coach decision core directly—kept inside engine boundaries.
 */
export function createCoachRngStream(matchSeed: number, side: 'home' | 'away'): () => number {
  return createMatchRng(deriveCoachStreamSeed(matchSeed, side));
}

export const COACH_PERCEPTION_ROLL_COUNT = 8;
export const COACH_FALSE_POSITIVE_ROLL_COUNT = 2;
// Upper bound of candidates in judgeMatchDecision():
// 1 no_action + 3 substitutions + 9 tactical adjustment branches + 5 formation changes + 3 improvisations = 21
export const COACH_JUDGMENT_ROLL_COUNT = 21;

/**
 * Draws a fixed number of deterministic rolls from the coach's private RNG stream.
 * Always consumes the exact same count of rolls regardless of downstream diagnostics.
 */
export function sampleCoachDecisionEntropy(
  rng: () => number,
): import('../types/coachDecision').CoachDecisionEntropy {
  const perceptionRolls: number[] = [];
  for (let i = 0; i < COACH_PERCEPTION_ROLL_COUNT; i++) {
    perceptionRolls.push(rng());
  }
  const falsePositiveRolls: number[] = [];
  for (let i = 0; i < COACH_FALSE_POSITIVE_ROLL_COUNT; i++) {
    falsePositiveRolls.push(rng());
  }
  const judgmentRolls: number[] = [];
  for (let i = 0; i < COACH_JUDGMENT_ROLL_COUNT; i++) {
    judgmentRolls.push(rng());
  }
  return {
    perceptionRolls,
    falsePositiveRolls,
    judgmentRolls,
  };
}

export function createCoachEvaluationId(
  fixtureId: string,
  side: 'home' | 'away',
  minute: number,
  evaluationIndex: number,
): string {
  return `eval_${fixtureId}_${side}_m${minute}_e${evaluationIndex}`;
}

export function createCoachDecisionId(
  fixtureId: string,
  side: 'home' | 'away',
  minute: number,
  evaluationIndex: number,
): string {
  return `dec_${fixtureId}_${side}_m${minute}_e${evaluationIndex}`;
}

export function createCoachRecordId(
  fixtureId: string,
  side: 'home' | 'away',
  minute: number,
  evaluationIndex: number,
): string {
  return `rec_${fixtureId}_${side}_m${minute}_e${evaluationIndex}`;
}

/**
 * Computes differences between the current snapshot and the previous evaluation snapshot.
 * Returns null if there is no previous snapshot.
 */
export function computePerformanceDelta(
  current: Pick<
    CoachMatchSnapshot,
    'minute' | 'scoreDiff' | 'ownTeam' | 'opponentTeam'
  >,
  previous: CoachMatchSnapshot | null,
): CoachPerformanceDelta | null {
  if (!previous) return null;

  const prevPlayersById = new Map(
    previous.ownTeam.players.map((p) => [p.playerId, p]),
  );
  const playerFitnessDeltas: Record<string, number> = {};
  const playerPerformanceDeltas: Record<string, number> = {};

  for (const player of current.ownTeam.players) {
    const prev = prevPlayersById.get(player.playerId);
    if (prev) {
      playerFitnessDeltas[player.playerId] = round2(player.fitness - prev.fitness);
      playerPerformanceDeltas[player.playerId] = round2(
        player.livePerformanceScore - prev.livePerformanceScore,
      );
    }
  }

  const prevOwnUnits = previous.ownTeam.momentaryStats.possessionUnits;
  const currOwnUnits = current.ownTeam.momentaryStats.possessionUnits;
  const prevOppUnits = previous.opponentTeam.momentaryStats.possessionUnits;
  const currOppUnits = current.opponentTeam.momentaryStats.possessionUnits;
  let intervalPossessionPct: number | null = null;
  if (
    typeof prevOwnUnits === 'number' &&
    typeof currOwnUnits === 'number' &&
    typeof prevOppUnits === 'number' &&
    typeof currOppUnits === 'number'
  ) {
    const ownDelta = Math.max(0, currOwnUnits - prevOwnUnits);
    const oppDelta = Math.max(0, currOppUnits - prevOppUnits);
    const totalDelta = ownDelta + oppDelta;
    if (totalDelta > 0) {
      intervalPossessionPct = Math.round((ownDelta / totalDelta) * 100);
    }
  }

  return {
    previousEvaluationMinute: previous.minute,
    minutesElapsed: Math.max(0, current.minute - previous.minute),
    scoreDiffDelta: current.scoreDiff - previous.scoreDiff,
    goalsForDelta: current.ownTeam.score - previous.ownTeam.score,
    goalsAgainstDelta: current.opponentTeam.score - previous.opponentTeam.score,
    xgForDelta: round2(
      current.ownTeam.momentaryStats.xg - previous.ownTeam.momentaryStats.xg,
    ),
    xgAgainstDelta: round2(
      current.opponentTeam.momentaryStats.xg -
        previous.opponentTeam.momentaryStats.xg,
    ),
    shotsForDelta:
      current.ownTeam.momentaryStats.shots - previous.ownTeam.momentaryStats.shots,
    shotsOnTargetForDelta:
      current.ownTeam.momentaryStats.shotsOnTarget -
      previous.ownTeam.momentaryStats.shotsOnTarget,
    shotsAgainstDelta:
      current.opponentTeam.momentaryStats.shots -
      previous.opponentTeam.momentaryStats.shots,
    possessionPctDelta:
      current.ownTeam.momentaryStats.possessionPct -
      previous.ownTeam.momentaryStats.possessionPct,
    intervalPossessionPct,
    passAccuracyPctDelta:
      current.ownTeam.momentaryStats.passAccuracyPct -
      previous.ownTeam.momentaryStats.passAccuracyPct,
    tacklesDelta:
      current.ownTeam.momentaryStats.tackles -
      previous.ownTeam.momentaryStats.tackles,
    interceptionsDelta:
      current.ownTeam.momentaryStats.interceptions -
      previous.ownTeam.momentaryStats.interceptions,
    averageFitnessDelta: round2(
      current.ownTeam.averageFitness - previous.ownTeam.averageFitness,
    ),
    playerFitnessDeltas,
    playerPerformanceDeltas,
  };
}

export function createEmptyCoachMatchMemory(params: {
  fixtureId: string;
  season: number;
  profile: CoachMatchProfile;
}): CoachMatchMemory {
  return {
    fixtureId: params.fixtureId,
    season: params.season,
    side: params.profile.side,
    coachId: params.profile.coachId,
    coachName: params.profile.name,
    evaluationsCount: 0,
    lastSnapshot: null,
    records: [],
  };
}

export function buildObservationFromSnapshot(
  snapshot: CoachMatchSnapshot,
  summary: string,
  signals: string[] = [],
): CoachDecisionObservation {
  return {
    minute: snapshot.minute,
    scoreDiff: snapshot.scoreDiff,
    possessionPct: snapshot.ownTeam.momentaryStats.possessionPct,
    xgFor: snapshot.ownTeam.momentaryStats.xg,
    xgAgainst: snapshot.opponentTeam.momentaryStats.xg,
    shotsFor: snapshot.ownTeam.momentaryStats.shots,
    shotsAgainst: snapshot.opponentTeam.momentaryStats.shots,
    averageFitness: snapshot.ownTeam.averageFitness,
    summary,
    signals: [...signals],
  };
}

export function cloneCoachMatchSnapshot(
  snapshot: CoachMatchSnapshot,
): CoachMatchSnapshot {
  return structuredClone(snapshot);
}

export function recordCoachEvaluation(
  memory: CoachMatchMemory,
  snapshot: CoachMatchSnapshot,
): CoachMatchMemory {
  return {
    ...memory,
    evaluationsCount: memory.evaluationsCount + 1,
    lastSnapshot: snapshot,
  };
}

export function appendCoachDecisionRecord(
  memory: CoachMatchMemory,
  record: CoachDecisionRecord,
): CoachMatchMemory {
  return {
    ...memory,
    records: [...memory.records, record],
  };
}
