import { buildCoachPersonalityProfile } from '../ai/characterPersonality';
import type {
  Club,
  ClubStaffCoach,
  CoachCompetencies,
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

const STYLE_COMPETENCY_OFFSETS: Record<
  ClubStaffCoach['style'],
  { perception: number; judgment: number; execution: number }
> = {
  Ofensivo: { perception: 1, judgment: 0, execution: 2 },
  Equilibrado: { perception: 1, judgment: 2, execution: 1 },
  'Posse & Base': { perception: 3, judgment: 2, execution: -1 },
  'Defesa Sólida': { perception: 1, judgment: 2, execution: 2 },
};

/**
 * Derives coherent numeric competencies (perception, judgment, execution)
 * from the coach's overall rating, tactical style, and interim status.
 */
export function deriveCoachCompetencies(
  rating: number,
  style: ClubStaffCoach['style'],
  isInterim = false,
): CoachCompetencies {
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

/**
 * Generates a deterministic operational coach profile for an opponent club
 * keyed solely by (worldSeed, season, club.id), so the same club keeps the
 * exact same coach identity and competencies throughout the entire season.
 */
export function buildDeterministicOpponentCoach(
  club: Club,
  season: number,
  worldSeed = 2026,
): ClubStaffCoach {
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
  const baseComp = deriveCoachCompetencies(rating, style, false);

  const competencies: CoachCompetencies = {
    perception: clampInt(baseComp.perception + Math.floor(rng() * 5) - 2, 45, 99),
    judgment: clampInt(baseComp.judgment + Math.floor(rng() * 5) - 2, 45, 99),
    execution: clampInt(baseComp.execution + Math.floor(rng() * 5) - 2, 45, 99),
  };

  return {
    name: `${firstName} ${lastName}`,
    style,
    rating,
    preferredFormation,
    weeklyWage: clampInt(12_000 + (rating - 60) * 3_000, 10_000, 140_000),
    trust: 75,
    isInterim: false,
    competencies,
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
  const normalized = ensureCoachCompetencies(coach);
  const personality = buildCoachPersonalityProfile(normalized);
  const coachId = options.isUserClub
    ? `user_coach_${options.clubId}`
    : `opp_coach_${options.clubId}_s${options.season}`;

  return {
    coachId,
    name: normalized.name,
    clubId: options.clubId,
    side: options.side,
    style: normalized.style,
    rating: normalized.rating,
    preferredFormation: normalized.preferredFormation,
    competencies: { ...normalized.competencies! },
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
