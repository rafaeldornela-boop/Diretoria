import type {
  Club,
  Fixture,
  GameState,
  Player,
} from '../types/game';
import {
  appendInjuryHistory,
  buildActiveInjuryFromMatchDetail,
} from './injuryEngine';
import {
  MatchSimulationContext,
  MatchSimulationOutput,
  simulateMatch,
} from './matchSimulationEngine';

/**
 * Match instant simulation and idempotent application of match results,
 * player stats, injuries, standings, and cup progression prizes.
 */

export function simulateMatchInstant(
  fixture: Fixture,
  clubs: Record<string, Club>,
  players: Record<string, Player>,
  rng?: () => number,
  context?: MatchSimulationContext,
): MatchSimulationOutput {
  return simulateMatch(fixture, clubs, players, {
    ...context,
    rng: rng ?? context?.rng,
    includeFullReport: context?.includeFullReport ?? true,
  });
}

export interface RoundApplyBuffers {
  players: Record<string, Player>;
  fixtures: Fixture[];
  fixtureIndexById: Map<string, number>;
  standings: GameState['standings'];
  clonedLeagues: Set<string>;
}

export function applyMatchResultCore(
  state: GameState,
  fixtureId: string,
  result: Omit<MatchSimulationOutput, 'seed'> & { seed?: number },
  buffers?: RoundApplyBuffers,
): GameState {
  const targetIdx = buffers
    ? buffers.fixtureIndexById.get(fixtureId) ?? -1
    : state.fixtures.findIndex((f) => f.id === fixtureId);
  const targetBefore = targetIdx >= 0 ? (buffers ? buffers.fixtures[targetIdx] : state.fixtures[targetIdx]) : undefined;
  // Strict idempotency guard: never apply an already played fixture twice
  if (!targetBefore || targetBefore.played) return state;

  const nextPlayers = buffers ? buffers.players : { ...state.players };
  let nextStandings = buffers ? buffers.standings : state.standings;

  let winnerClubId = result.winnerClubId;
  let penaltiesScore = result.penaltiesScore;
  if (targetBefore.isKnockout && !winnerClubId) {
    if (result.homeGoals > result.awayGoals) {
      winnerClubId = targetBefore.homeClubId;
    } else if (result.awayGoals > result.homeGoals) {
      winnerClubId = targetBefore.awayClubId;
    } else {
      const homeWinsPen = Math.random() < 0.52;
      winnerClubId = homeWinsPen ? targetBefore.homeClubId : targetBefore.awayClubId;
      penaltiesScore = homeWinsPen ? '5-4 pên.' : '4-5 pên.';
    }
  }

  const targetFixture: Fixture = {
    ...targetBefore,
    played: true,
    homeGoals: result.homeGoals,
    awayGoals: result.awayGoals,
    homeXg: result.homeXg,
    awayXg: result.awayXg,
    winnerClubId,
    penaltiesScore,
    events: result.events,
    report: result.report ?? targetBefore.report,
  };

  let nextFixtures: Fixture[];
  if (buffers) {
    buffers.fixtures[targetIdx] = targetFixture;
    nextFixtures = buffers.fixtures;
  } else {
    nextFixtures = state.fixtures.slice();
    nextFixtures[targetIdx] = targetFixture;
  }

  // Only regular league matches update league standings
  if (!targetFixture.isKnockout && nextStandings[targetFixture.leagueId]) {
    const prevLeague = nextStandings[targetFixture.leagueId];
    const prevHome = prevLeague[targetFixture.homeClubId];
    const prevAway = prevLeague[targetFixture.awayClubId];

    if (prevHome && prevAway) {
      const homeSt = { ...prevHome };
      const awaySt = { ...prevAway };
      homeSt.played++;
      awaySt.played++;
      homeSt.goalsFor += result.homeGoals;
      homeSt.goalsAgainst += result.awayGoals;
      awaySt.goalsFor += result.awayGoals;
      awaySt.goalsAgainst += result.homeGoals;

      if (result.homeGoals > result.awayGoals) {
        homeSt.won++;
        homeSt.points += 3;
        homeSt.form = [...homeSt.form.slice(-4), 'V'];
        awaySt.lost++;
        awaySt.form = [...awaySt.form.slice(-4), 'D'];
      } else if (result.homeGoals < result.awayGoals) {
        awaySt.won++;
        awaySt.points += 3;
        awaySt.form = [...awaySt.form.slice(-4), 'V'];
        homeSt.lost++;
        homeSt.form = [...homeSt.form.slice(-4), 'D'];
      } else {
        homeSt.drawn++;
        awaySt.drawn++;
        homeSt.points += 1;
        awaySt.points += 1;
        homeSt.form = [...homeSt.form.slice(-4), 'E'];
        awaySt.form = [...awaySt.form.slice(-4), 'E'];
      }

      if (buffers) {
        let leagueObj = prevLeague;
        if (!buffers.clonedLeagues.has(targetFixture.leagueId)) {
          leagueObj = { ...prevLeague };
          nextStandings[targetFixture.leagueId] = leagueObj;
          buffers.clonedLeagues.add(targetFixture.leagueId);
        }
        leagueObj[targetFixture.homeClubId] = homeSt;
        leagueObj[targetFixture.awayClubId] = awaySt;
      } else {
        nextStandings = {
          ...state.standings,
          [targetFixture.leagueId]: {
            ...prevLeague,
            [targetFixture.homeClubId]: homeSt,
            [targetFixture.awayClubId]: awaySt,
          },
        };
      }
    }
  }

  for (const [playerId, mStats] of Object.entries(result.playerMatchStats)) {
    const prev = nextPlayers[playerId];
    if (!prev) continue;
    const s = prev.seasonStats;
    const computedEndFitness =
      typeof mStats.endFitness === 'number'
        ? Math.max(58, Math.min(prev.fitness, mStats.endFitness - (mStats.injured ? 6 : 0)))
        : Math.max(66, prev.fitness - 6);

    let nextActiveInjury = prev.activeInjury ?? null;
    let nextInjuryHistory = prev.injuryHistory ?? [];
    if (mStats.injuryDetail) {
      const detail = mStats.injuryDetail;
      const injRound = targetBefore.round ?? state.currentRound ?? 1;
      const built = buildActiveInjuryFromMatchDetail(
        detail,
        playerId,
        fixtureId,
        state.season,
        injRound,
      );
      if (detail.rounds > 0 || detail.severity === 'monitoring') {
        nextActiveInjury = built;
      }
      nextInjuryHistory = appendInjuryHistory(nextInjuryHistory, {
        id: built.id,
        family: detail.family,
        severity: detail.severity,
        bodyArea: detail.bodyArea,
        label: detail.label,
        origin: 'match',
        season: state.season,
        round: injRound,
        roundsMissed: detail.rounds,
        isRecurrence: detail.isRecurrence,
      });
    }

    nextPlayers[playerId] = {
      ...prev,
      fitness: computedEndFitness,
      activeInjury: nextActiveInjury,
      injuryHistory: nextInjuryHistory,
      morale: Math.min(
        99,
        Math.max(40, prev.morale + (mStats.rating >= 7.2 ? 3 : mStats.rating < 6.0 ? -3 : 0)),
      ),
      form: [...prev.form.slice(-4), mStats.rating],
      seasonStats: {
        ...s,
        matches: s.matches + 1,
        minutes: s.minutes + mStats.minutes,
        goals: s.goals + mStats.goals,
        assists: s.assists + mStats.assists,
        xg: Number((s.xg + mStats.xg).toFixed(2)),
        xa: Number((s.xa + mStats.xa).toFixed(2)),
        shots: s.shots + mStats.shots,
        shotsOnTarget: s.shotsOnTarget + mStats.shotsOnTarget,
        passesAttempted: s.passesAttempted + mStats.passesAttempted,
        passesCompleted: s.passesCompleted + mStats.passesCompleted,
        tackles: s.tackles + mStats.tackles,
        interceptions: s.interceptions + mStats.interceptions,
        saves: s.saves + mStats.saves,
        yellowCards: s.yellowCards + mStats.yellowCards,
        redCards: s.redCards + mStats.redCards,
        ratingSum: Number((s.ratingSum + mStats.rating).toFixed(2)),
        ratingCount: s.ratingCount + 1,
      },
    };
  }

  return {
    ...state,
    players: nextPlayers,
    standings: nextStandings,
    fixtures: nextFixtures,
    lastMatchResult:
      targetFixture.homeClubId === state.userClubId || targetFixture.awayClubId === state.userClubId
        ? targetFixture
        : state.lastMatchResult,
  };
}

export function applyMatchResultToState(
  state: GameState,
  fixtureId: string,
  result: Omit<MatchSimulationOutput, 'seed'> & { seed?: number },
): GameState {
  return applyMatchResultCore(state, fixtureId, result);
}
