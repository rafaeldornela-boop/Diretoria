import type {
  Club,
  CupCompetitionId,
  CupTournament,
  Fixture,
  GameState,
  League,
  LeagueStanding,
  Player,
  SeasonAward,
  StateCupId,
} from '../types/game';
import { ROUNDS_PER_SEASON_INDEX } from './injuryEngine';
import { isSeniorSquadPlayer } from './playerEligibility';

/**
 * Competition schedules, cup brackets, league standings sorting,
 * promotion/relegation rules, and season awards.
 * Neutral module with zero dependency on seasonEngine or matchReportNarrative.
 */

export const TOTAL_SEASON_ROUNDS = ROUNDS_PER_SEASON_INDEX;

// 22 conflict-free calendar rounds for 12-team Brazilian Série A–D double round-robin
// (European 8-team leagues use the first 14 slots)
export const LEAGUE_CALENDAR_ROUNDS = [
  4, 5, 6, 7, 9, 10, 12, 13, 15, 16, 17, 19, 20, 22, 23, 24, 26, 27, 29, 30, 31, 32,
];

const STATE_CUP_CONFIG: Record<
  StateCupId,
  { name: string; shortName: string; prizePerWin: number; prizeChampion: number }
> = {
  est_sp: { name: 'Campeonato Paulista', shortName: 'Paulistão', prizePerWin: 380_000, prizeChampion: 3_500_000 },
  est_rj: { name: 'Campeonato Carioca', shortName: 'Cariocão', prizePerWin: 340_000, prizeChampion: 2_800_000 },
  est_mg: { name: 'Campeonato Mineiro', shortName: 'Mineiro', prizePerWin: 300_000, prizeChampion: 2_200_000 },
  est_sul: { name: 'Copa Sul-Brasileira', shortName: 'Copa Sul', prizePerWin: 320_000, prizeChampion: 2_500_000 },
  est_ne: { name: 'Copa do Nordeste', shortName: 'Nordestão', prizePerWin: 340_000, prizeChampion: 2_800_000 },
  est_nco: { name: 'Copa Verde Regional', shortName: 'Copa Verde', prizePerWin: 260_000, prizeChampion: 1_800_000 },
};

export function generateLeagueSchedule(
  leagueId: string,
  clubIds: string[],
  leagueName?: string,
): Fixture[] {
  const teams = [...clubIds];
  if (teams.length % 2 !== 0) {
    teams.push('BYE');
  }
  const n = teams.length;
  const half = n / 2;
  const firstHalfRounds: Fixture[] = [];
  const secondHalfRounds: Fixture[] = [];

  const rotating = teams.slice(1);
  for (let roundIdx = 0; roundIdx < n - 1; roundIdx++) {
    const current = [teams[0], ...rotating];
    const firstCalRound = LEAGUE_CALENDAR_ROUNDS[roundIdx] ?? roundIdx + 4;
    const secondCalRound = LEAGUE_CALENDAR_ROUNDS[roundIdx + (n - 1)] ?? roundIdx + n + 3;

    for (let i = 0; i < half; i++) {
      const a = current[i];
      const b = current[n - 1 - i];
      if (a === 'BYE' || b === 'BYE') continue;

      const swap = (roundIdx + i) % 2 === 1;
      const home = swap ? b : a;
      const away = swap ? a : b;

      firstHalfRounds.push({
        id: `${leagueId}_r${roundIdx + 1}_${home}_${away}`,
        leagueId,
        competitionName: leagueName,
        stageName: `Rodada ${roundIdx + 1}`,
        round: firstCalRound,
        homeClubId: home,
        awayClubId: away,
        played: false,
        homeGoals: null,
        awayGoals: null,
        homeXg: 0,
        awayXg: 0,
      });

      secondHalfRounds.push({
        id: `${leagueId}_r${roundIdx + n}_${away}_${home}`,
        leagueId,
        competitionName: leagueName,
        stageName: `Rodada ${roundIdx + n}`,
        round: secondCalRound,
        homeClubId: away,
        awayClubId: home,
        played: false,
        homeGoals: null,
        awayGoals: null,
        homeXg: 0,
        awayXg: 0,
      });
    }

    const last = rotating.pop()!;
    rotating.unshift(last);
  }

  return [...firstHalfRounds, ...secondHalfRounds];
}


export function buildInitialCupBrackets(
  clubs: Record<string, Club>,
  userClubId: string,
  season: number,
  prevBrAOrder?: string[],
  prevBrBOrder?: string[],
): { cups: CupTournament[]; cupFixtures: Fixture[] } {
  const cups: CupTournament[] = [];
  const cupFixtures: Fixture[] = [];
  const allClubs = Object.values(clubs);
  const brClubs = allClubs.filter((c) => c.leagueId.startsWith('br_'));

  const makeKnockoutFixtures = (
    cupId: CupCompetitionId,
    cupName: string,
    stageName: string,
    calendarRound: number,
    clubPairIds: string[],
  ): Fixture[] => {
    const out: Fixture[] = [];
    for (let i = 0; i + 1 < clubPairIds.length; i += 2) {
      const home = clubPairIds[i];
      const away = clubPairIds[i + 1];
      out.push({
        id: `cup_${cupId}_s${season}_r${calendarRound}_${i / 2}_${home}_${away}`,
        leagueId: cupId,
        cupId,
        competitionName: cupName,
        stageName,
        isKnockout: true,
        round: calendarRound,
        homeClubId: home,
        awayClubId: away,
        played: false,
        homeGoals: null,
        awayGoals: null,
        homeXg: 0,
        awayXg: 0,
      });
    }
    return out;
  };

  // 1. State / Regional Cups (Campeonatos Estaduais / Regionais) — Rounds 1–3
  const stateCupIds: StateCupId[] = ['est_sp', 'est_rj', 'est_mg', 'est_sul', 'est_ne', 'est_nco'];
  for (const scId of stateCupIds) {
    const cfg = STATE_CUP_CONFIG[scId];
    const eligible = brClubs
      .filter((c) => c.stateCupId === scId)
      .sort((a, b) => b.reputation - a.reputation);

    const use8 = eligible.length >= 8;
    const count = use8 ? 8 : 4;
    let selected = eligible.slice(0, count).map((c) => c.id);

    // Always guarantee user's Brazilian club participates in its regional cup
    const userClub = clubs[userClubId];
    if (userClub?.stateCupId === scId && !selected.includes(userClubId)) {
      selected[selected.length - 1] = userClubId;
    }

    if (selected.length < 4) continue;

    if (use8) {
      const qf = makeKnockoutFixtures(scId, cfg.name, 'Quartas de Final', 1, selected);
      cupFixtures.push(...qf);
      cups.push({
        id: scId,
        name: cfg.name,
        shortName: cfg.shortName,
        category: 'estadual',
        season,
        prizePerWin: cfg.prizePerWin,
        prizeChampion: cfg.prizeChampion,
        rounds: [
          { stageName: 'Quartas de Final', calendarRound: 1, fixtureIds: qf.map((f) => f.id) },
          { stageName: 'Semifinal', calendarRound: 2, fixtureIds: [] },
          { stageName: 'Final', calendarRound: 3, fixtureIds: [] },
        ],
        championClubId: null,
      });
    } else {
      const sf = makeKnockoutFixtures(scId, cfg.name, 'Semifinal', 1, selected.slice(0, 4));
      cupFixtures.push(...sf);
      cups.push({
        id: scId,
        name: cfg.name,
        shortName: cfg.shortName,
        category: 'estadual',
        season,
        prizePerWin: cfg.prizePerWin,
        prizeChampion: cfg.prizeChampion,
        rounds: [
          { stageName: 'Semifinal', calendarRound: 1, fixtureIds: sf.map((f) => f.id) },
          { stageName: 'Final', calendarRound: 3, fixtureIds: [] },
        ],
        championClubId: null,
      });
    }
  }

  // 2. Copa do Brasil (16 Brazilian Clubs across Série A, B, C, D) — Rounds 8, 14, 21, 28
  const brA = brClubs.filter((c) => c.leagueId === 'br_a').sort((a, b) => b.reputation - a.reputation);
  const brB = brClubs.filter((c) => c.leagueId === 'br_b').sort((a, b) => b.reputation - a.reputation);
  const brC = brClubs.filter((c) => c.leagueId === 'br_c').sort((a, b) => b.reputation - a.reputation);
  const brD = brClubs.filter((c) => c.leagueId === 'br_d').sort((a, b) => b.reputation - a.reputation);

  const cdbPool: string[] = [
    ...brA.slice(0, 8).map((c) => c.id),
    ...brB.slice(0, 4).map((c) => c.id),
    ...brC.slice(0, 2).map((c) => c.id),
    ...brD.slice(0, 2).map((c) => c.id),
  ];
  if (clubs[userClubId]?.leagueId.startsWith('br_') && !cdbPool.includes(userClubId)) {
    cdbPool[cdbPool.length - 1] = userClubId;
  }
  // Interleave high seeds vs lower seeds for authentic David vs Goliath ties
  const cdbOrdered: string[] = [];
  for (let i = 0; i < 8; i++) {
    cdbOrdered.push(cdbPool[15 - i], cdbPool[i]);
  }
  const cdbR16 = makeKnockoutFixtures('copa_brasil', 'Copa do Brasil', 'Oitavas de Final', 8, cdbOrdered);
  cupFixtures.push(...cdbR16);
  cups.push({
    id: 'copa_brasil',
    name: 'Copa do Brasil',
    shortName: 'Copa do Brasil',
    category: 'nacional',
    season,
    prizePerWin: 1_800_000,
    prizeChampion: 14_000_000,
    rounds: [
      { stageName: 'Oitavas de Final', calendarRound: 8, fixtureIds: cdbR16.map((f) => f.id) },
      { stageName: 'Quartas de Final', calendarRound: 14, fixtureIds: [] },
      { stageName: 'Semifinal', calendarRound: 21, fixtureIds: [] },
      { stageName: 'Final', calendarRound: 28, fixtureIds: [] },
    ],
    championClubId: null,
  });

  // 3. Copa Libertadores da América (Top 4 Série A + 4 Conmebol Giants) — Rounds 11, 18, 25
  const brARanked = prevBrAOrder && prevBrAOrder.length >= 8
    ? prevBrAOrder.filter((id) => Boolean(clubs[id]))
    : brA.map((c) => c.id);
  const conmebolIds = allClubs
    .filter((c) => c.leagueId === 'conmebol_ext')
    .map((c) => c.id);

  const libTop4 = brARanked.slice(0, 4);
  const libTeams: string[] = [];
  for (let i = 0; i < 4; i++) {
    if (libTop4[i] && conmebolIds[i]) {
      libTeams.push(libTop4[i], conmebolIds[i]);
    }
  }
  if (libTeams.length === 8) {
    const libQF = makeKnockoutFixtures('libertadores', 'Copa Libertadores', 'Quartas de Final', 11, libTeams);
    cupFixtures.push(...libQF);
    cups.push({
      id: 'libertadores',
      name: 'Copa Libertadores da América',
      shortName: 'Libertadores',
      category: 'continental',
      season,
      prizePerWin: 2_800_000,
      prizeChampion: 24_000_000,
      rounds: [
        { stageName: 'Quartas de Final', calendarRound: 11, fixtureIds: libQF.map((f) => f.id) },
        { stageName: 'Semifinal', calendarRound: 18, fixtureIds: [] },
        { stageName: 'Final', calendarRound: 25, fixtureIds: [] },
      ],
      championClubId: null,
    });
  }

  // 4. Copa Sul-Americana (5th–8th Série A + Top 4 Série B) — Rounds 11, 18, 25
  const brBRanked = prevBrBOrder && prevBrBOrder.length >= 4
    ? prevBrBOrder.filter((id) => Boolean(clubs[id]))
    : brB.map((c) => c.id);
  const sulaBrA = brARanked.slice(4, 8);
  const sulaBrB = brBRanked.filter((id) => !libTop4.includes(id) && !sulaBrA.includes(id)).slice(0, 4);
  const sulaTeams: string[] = [];
  for (let i = 0; i < 4; i++) {
    if (sulaBrA[i] && sulaBrB[i]) {
      sulaTeams.push(sulaBrA[i], sulaBrB[i]);
    }
  }
  if (sulaTeams.length === 8) {
    const sulaQF = makeKnockoutFixtures('sul_americana', 'Copa Sul-Americana', 'Quartas de Final', 11, sulaTeams);
    cupFixtures.push(...sulaQF);
    cups.push({
      id: 'sul_americana',
      name: 'Copa Sul-Americana',
      shortName: 'Sul-Americana',
      category: 'continental',
      season,
      prizePerWin: 1_400_000,
      prizeChampion: 10_500_000,
      rounds: [
        { stageName: 'Quartas de Final', calendarRound: 11, fixtureIds: sulaQF.map((f) => f.id) },
        { stageName: 'Semifinal', calendarRound: 18, fixtureIds: [] },
        { stageName: 'Final', calendarRound: 25, fixtureIds: [] },
      ],
      championClubId: null,
    });
  }

  return { cups, cupFixtures };
}

export function createInitialStandings(
  clubs: Record<string, Club>,
): Record<string, Record<string, LeagueStanding>> {
  const standings: Record<string, Record<string, LeagueStanding>> = {};
  for (const club of Object.values(clubs)) {
    if (club.leagueId === 'conmebol_ext') continue;
    if (!standings[club.leagueId]) {
      standings[club.leagueId] = {};
    }
    standings[club.leagueId][club.id] = {
      clubId: club.id,
      played: 0,
      won: 0,
      drawn: 0,
      lost: 0,
      goalsFor: 0,
      goalsAgainst: 0,
      points: 0,
      form: [],
    };
  }
  return standings;
}

export function advanceCupBracketsAfterRound(state: GameState, completedRound: number): GameState {
  let nextFixtures = [...state.fixtures];
  const nextClubs: Record<string, Club> = { ...state.clubs };
  const nextFinances = [...state.finances];
  const nextTrophies = [...state.trophyCabinet];
  const userClubId = state.userClubId;
  let town = state.town;

  const nextCups = state.cups.map((cup) => {
    const stageIdx = cup.rounds.findIndex((r) => r.calendarRound === completedRound);
    if (stageIdx < 0) return cup;

    const isFinal = stageIdx === cup.rounds.length - 1;
    // Strict idempotency: skip if final was already crowned or next stage was already seeded
    if (isFinal && cup.championClubId !== null) {
      return cup;
    }
    if (!isFinal && cup.rounds[stageIdx + 1].fixtureIds.length > 0) {
      return cup;
    }

    const currentStage = cup.rounds[stageIdx];
    const stageFixtures = currentStage.fixtureIds
      .map((id) => nextFixtures.find((f) => f.id === id))
      .filter((f): f is Fixture => Boolean(f && f.played))
      .sort((a, b) => a.id.localeCompare(b.id));

    if (stageFixtures.length === 0) return cup;

    const winners = stageFixtures
      .map((f) => f.winnerClubId || (f.homeGoals! >= f.awayGoals! ? f.homeClubId : f.awayClubId))
      .filter(Boolean);

    // Award cup progression prize money to EVERY winning club (user AND AI equally)
    for (const winnerId of winners) {
      const club = nextClubs[winnerId];
      if (!club || cup.prizePerWin <= 0) continue;
      const isUser = winnerId === userClubId;
      const budgetShare = isUser
        ? Math.round(cup.prizePerWin * 0.45)
        : club.balance + cup.prizePerWin > 0
          ? Math.round(cup.prizePerWin * 0.35)
          : 0;
      nextClubs[winnerId] = {
        ...club,
        balance: club.balance + cup.prizePerWin,
        transferBudget: club.transferBudget + budgetShare,
      };
      if (isUser) {
        const winFinId = `fin_cupwin_${cup.id}_s${state.season}_r${completedRound}`;
        if (!nextFinances.some((r) => r.id === winFinId)) {
          nextFinances.unshift({
            id: winFinId,
            round: completedRound,
            season: state.season,
            category: 'Premiação',
            description: `Classificação em ${cup.shortName} (${currentStage.stageName})`,
            amount: cup.prizePerWin,
          });
        }
      }
    }

    // If this was the Final, crown the champion and pay championship prize (user AND AI)
    if (isFinal) {
      const championId = winners[0] || null;
      const championClub = championId ? nextClubs[championId] : null;
      if (championId && championClub) {
        const isUserChamp = championId === userClubId;
        const repBoost = cup.category === 'continental' ? 4 : 2;
        const champBudgetShare = isUserChamp
          ? Math.round(cup.prizeChampion * 0.55)
          : championClub.balance + cup.prizeChampion > 0
            ? Math.round(cup.prizeChampion * 0.4)
            : 0;
        nextClubs[championId] = {
          ...championClub,
          balance: championClub.balance + cup.prizeChampion,
          transferBudget: championClub.transferBudget + champBudgetShare,
          reputation: Math.min(95, championClub.reputation + repBoost),
        };
        if (isUserChamp) {
          const champFinId = `fin_cupchamp_${cup.id}_s${state.season}`;
          if (!nextFinances.some((r) => r.id === champFinId)) {
            nextFinances.unshift({
              id: champFinId,
              round: completedRound,
              season: state.season,
              category: 'Premiação',
              description: `CAMPEÃO: ${cup.name} (Temporada ${state.season})!`,
              amount: cup.prizeChampion,
            });
          }
          nextTrophies.unshift({
            season: state.season,
            title: cup.name,
            clubName: championClub.name,
          });
          town = {
            ...town,
            happiness: Math.min(100, town.happiness + 10),
            population: town.population + 3_500,
            npcs: town.npcs.map((n) => ({ ...n, approval: Math.min(100, n.approval + 8) })),
          };
        }
      }
      return {
        ...cup,
        championClubId: championId,
      };
    }

    // Otherwise seed the next knockout stage
    const nextStage = cup.rounds[stageIdx + 1];
    const generated: Fixture[] = [];
    for (let i = 0; i + 1 < winners.length; i += 2) {
      const home = winners[i];
      const away = winners[i + 1];
      generated.push({
        id: `cup_${cup.id}_s${state.season}_r${nextStage.calendarRound}_${i / 2}_${home}_${away}`,
        leagueId: cup.id,
        cupId: cup.id,
        competitionName: cup.name,
        stageName: nextStage.stageName,
        isKnockout: true,
        round: nextStage.calendarRound,
        homeClubId: home,
        awayClubId: away,
        played: false,
        homeGoals: null,
        awayGoals: null,
        homeXg: 0,
        awayXg: 0,
      });
    }

    nextFixtures = [...nextFixtures, ...generated];
    const updatedRounds = cup.rounds.map((r, idx) =>
      idx === stageIdx + 1 ? { ...r, fixtureIds: generated.map((f) => f.id) } : r,
    );

    return {
      ...cup,
      rounds: updatedRounds,
    };
  });

  return {
    ...state,
    cups: nextCups,
    fixtures: nextFixtures,
    finances: nextFinances,
    trophyCabinet: nextTrophies,
    town,
    clubs: nextClubs,
  };
}

/**
 * Computes end-of-season league standing prize from existing league `prizePoolFirst`.
 * Preserves the canonical rank distribution (`Math.max(0.18, 1 - (rank - 1) * step)`).
 */
export function computeLeagueStandingPrize(
  league: League,
  rank: number,
  totalTeams: number = 12,
): number {
  const safeRank = Math.max(1, rank);
  const step = totalTeams <= 8 ? 0.11 : 0.08;
  const mult = Math.max(0.18, 1 - (safeRank - 1) * step);
  return Math.round(league.prizePoolFirst * mult);
}

export interface LeaguePrizePayoutEntry {
  clubId: string;
  leagueId: string;
  rank: number;
  amount: number;
}

/**
 * Pays end-of-season league standings prizes to ALL clubs across ALL 9 leagues
 * (plus a continental domestic/participation distribution for `conmebol_ext` giants
 * whose domestic leagues are off-screen).
 *
 * Strictly deterministic and idempotent (`lastLeaguePrizesSeason`).
 */
export function settleEndOfSeasonLeaguePrizes(params: {
  clubs: Record<string, Club>;
  leagues: League[];
  standings: Record<string, Record<string, LeagueStanding>>;
  userClubId: string;
  finishedSeason: number;
  lastLeaguePrizesSeason?: number;
}): {
  clubs: Record<string, Club>;
  payoutsByClubId: Record<string, LeaguePrizePayoutEntry>;
  userPrizeMoney: number;
  userLeagueRank: number;
  totalDistributed: number;
  alreadySettled: boolean;
} {
  const { clubs, leagues, standings, userClubId, finishedSeason, lastLeaguePrizesSeason } = params;

  const userClub = clubs[userClubId];
  const userTable = sortLeagueStandings(standings[userClub?.leagueId] || {});
  const userLeagueRank = Math.max(
    1,
    userTable.findIndex((s) => s.clubId === userClubId) + 1,
  );
  const userLeagueObj = leagues.find((l) => l.id === userClub?.leagueId);
  const userPrizeMoney = userLeagueObj
    ? computeLeagueStandingPrize(userLeagueObj, userLeagueRank, userTable.length || 12)
    : 0;

  if (lastLeaguePrizesSeason === finishedSeason) {
    return {
      clubs: { ...clubs },
      payoutsByClubId: {},
      userPrizeMoney,
      userLeagueRank,
      totalDistributed: 0,
      alreadySettled: true,
    };
  }

  const nextClubs: Record<string, Club> = { ...clubs };
  const payoutsByClubId: Record<string, LeaguePrizePayoutEntry> = {};
  let totalDistributed = 0;

  const sortedLeagues = [...leagues].sort((a, b) => a.id.localeCompare(b.id));
  for (const league of sortedLeagues) {
    const table = sortLeagueStandings(standings[league.id] || {});
    const totalTeams = table.length;
    for (let i = 0; i < totalTeams; i++) {
      const entry = table[i];
      const club = nextClubs[entry.clubId];
      if (!club) continue;
      const rank = i + 1;
      const amount = computeLeagueStandingPrize(league, rank, totalTeams);
      const isUser = club.id === userClubId;
      const budgetShare = isUser
        ? Math.round(amount * 0.55)
        : club.balance + amount > 0
          ? Math.round(amount * 0.4)
          : 0;

      nextClubs[club.id] = {
        ...club,
        balance: club.balance + amount,
        transferBudget: club.transferBudget + budgetShare,
        reputation:
          rank === 1 && !isUser ? Math.min(96, club.reputation + 1) : club.reputation,
      };
      payoutsByClubId[club.id] = {
        clubId: club.id,
        leagueId: league.id,
        rank,
        amount,
      };
      totalDistributed += amount;
    }
  }

  // Conmebol external giants (off-screen domestic league merit & Libertadores participation share)
  const conmebolClubIds = Object.keys(nextClubs)
    .filter((id) => nextClubs[id].leagueId === 'conmebol_ext')
    .sort();
  for (let i = 0; i < conmebolClubIds.length; i++) {
    const cid = conmebolClubIds[i];
    const club = nextClubs[cid];
    if (!club || payoutsByClubId[cid]) continue;
    const amount =
      Math.round((14_000_000 + Math.max(0, club.reputation - 76) * 1_800_000) / 100_000) *
      100_000;
    const budgetShare = club.balance + amount > 0 ? Math.round(amount * 0.35) : 0;
    nextClubs[cid] = {
      ...club,
      balance: club.balance + amount,
      transferBudget: club.transferBudget + budgetShare,
    };
    payoutsByClubId[cid] = {
      clubId: cid,
      leagueId: 'conmebol_ext',
      rank: i + 1,
      amount,
    };
    totalDistributed += amount;
  }

  return {
    clubs: nextClubs,
    payoutsByClubId,
    userPrizeMoney,
    userLeagueRank,
    totalDistributed,
    alreadySettled: false,
  };
}

export function sortLeagueStandings(
  standings: Record<string, LeagueStanding>,
): LeagueStanding[] {
  return Object.values(standings).sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.won !== a.won) return b.won - a.won; // Brasileirão tiebreaker: wins first!
    const gdA = a.goalsFor - a.goalsAgainst;
    const gdB = b.goalsFor - b.goalsAgainst;
    if (gdB !== gdA) return gdB - gdA;
    return b.goalsFor - a.goalsFor;
  });
}

export function computeBrazilianPromotionsAndRelegations(state: GameState) {
  const promotions: Array<{ clubId: string; clubName: string; fromLeague: string; toLeague: string; isUser: boolean }> = [];
  const relegations: Array<{ clubId: string; clubName: string; fromLeague: string; toLeague: string; isUser: boolean }> = [];

  const pairs: Array<{ upper: string; lower: string; upperName: string; lowerName: string }> = [
    { upper: 'br_a', lower: 'br_b', upperName: 'Série A', lowerName: 'Série B' },
    { upper: 'br_b', lower: 'br_c', upperName: 'Série B', lowerName: 'Série C' },
    { upper: 'br_c', lower: 'br_d', upperName: 'Série C', lowerName: 'Série D' },
  ];

  for (const pair of pairs) {
    const upperSorted = sortLeagueStandings(state.standings[pair.upper] || {});
    const lowerSorted = sortLeagueStandings(state.standings[pair.lower] || {});

    const relegated = upperSorted.slice(-3);
    const promoted = lowerSorted.slice(0, 3);

    for (const s of promoted) {
      const c = state.clubs[s.clubId];
      if (c) {
        promotions.push({
          clubId: c.id,
          clubName: c.name,
          fromLeague: pair.lowerName,
          toLeague: pair.upperName,
          isUser: c.id === state.userClubId,
        });
      }
    }
    for (const s of relegated) {
      const c = state.clubs[s.clubId];
      if (c) {
        relegations.push({
          clubId: c.id,
          clubName: c.name,
          fromLeague: pair.upperName,
          toLeague: pair.lowerName,
          isUser: c.id === state.userClubId,
        });
      }
    }
  }

  return { promotions, relegations };
}

export function computeSeasonAwards(state: GameState, leagueId: string): SeasonAward {
  const sorted = sortLeagueStandings(state.standings[leagueId] || {});
  const championId = sorted[0]?.clubId || state.userClubId;
  const leagueClubIds = new Set(
    Object.values(state.clubs)
      .filter((c) => c.leagueId === leagueId)
      .map((c) => c.id),
  );

  const leaguePlayers = Object.values(state.players).filter(
    (p) => isSeniorSquadPlayer(p) && p.clubId && leagueClubIds.has(p.clubId) && p.seasonStats.matches > 0,
  );

  const topScorerP = [...leaguePlayers].sort(
    (a, b) => b.seasonStats.goals - a.seasonStats.goals,
  )[0];
  const topAssisterP = [...leaguePlayers].sort(
    (a, b) => b.seasonStats.assists - a.seasonStats.assists,
  )[0];

  const avgRating = (p: Player) =>
    p.seasonStats.ratingCount > 0 ? p.seasonStats.ratingSum / p.seasonStats.ratingCount : 6.5;

  const mvpP = [...leaguePlayers].sort((a, b) => avgRating(b) - avgRating(a))[0];
  const youngP =
    [...leaguePlayers]
      .filter((p) => p.age <= 22)
      .sort((a, b) => avgRating(b) - avgRating(a))[0] || mvpP;

  const cupChampions = state.cups
    .filter((c) => c.championClubId)
    .map((c) => ({
      cupName: c.shortName,
      championName: state.clubs[c.championClubId!]?.name || '-',
      isUser: c.championClubId === state.userClubId,
    }));

  const { promotions, relegations } = computeBrazilianPromotionsAndRelegations(state);

  return {
    season: state.season,
    leagueId,
    championClubId: championId,
    championName: state.clubs[championId]?.name || '',
    topScorer: {
      playerId: topScorerP?.id || '',
      name: topScorerP?.name || '-',
      clubName: topScorerP?.clubId ? state.clubs[topScorerP.clubId]?.shortName || '' : '',
      goals: topScorerP?.seasonStats.goals || 0,
    },
    topAssister: {
      playerId: topAssisterP?.id || '',
      name: topAssisterP?.name || '-',
      clubName: topAssisterP?.clubId ? state.clubs[topAssisterP.clubId]?.shortName || '' : '',
      assists: topAssisterP?.seasonStats.assists || 0,
    },
    mvp: {
      playerId: mvpP?.id || '',
      name: mvpP?.name || '-',
      clubName: mvpP?.clubId ? state.clubs[mvpP.clubId]?.shortName || '' : '',
      avgRating: mvpP ? Number(avgRating(mvpP).toFixed(2)) : 6.5,
    },
    youngPlayer: {
      playerId: youngP?.id || '',
      name: youngP?.name || '-',
      clubName: youngP?.clubId ? state.clubs[youngP.clubId]?.shortName || '' : '',
      avgRating: youngP ? Number(avgRating(youngP).toFixed(2)) : 6.5,
      age: youngP?.age || 20,
    },
    cupChampions,
    promotions,
    relegations,
  };
}
