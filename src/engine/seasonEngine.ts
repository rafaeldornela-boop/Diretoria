import {
  Club,
  CupCompetitionId,
  CupTournament,
  CustomClubOptions,
  FinancialRecord,
  Fixture,
  GameState,
  LeagueStanding,
  MatchEvent,
  Player,
  ScoutReport,
  SeasonAward,
  StateCupId,
} from '../types/game';
import {
  calculateMarketValue,
  calculateWeeklyWage,
  emptySeasonStats,
  generateWorldDatabase,
} from '../data/worldDatabase';
import { autoPickBestLineup, computeTacticalMetrics } from './tacticsEngine';
import {
  createInitialTownAndOwner,
  generateRoundProposals,
} from './hometownEngine';
import { createInitialConversations } from './presidentConversationEngine';
import {
  createInitialNewsFeed,
  createTransferNewsArticle,
  generateRoundNewsArticles,
  prependNewsArticles,
} from './newsEngine';
import { formatMoney } from '../utils/format';

export const TOTAL_SEASON_ROUNDS = 32;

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

function buildInitialCupBrackets(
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

export function createNewGameState(
  userClubId = 'flamengo',
  customClub?: CustomClubOptions,
): GameState {
  const { leagues, clubs, players, scouts } = generateWorldDatabase(customClub);
  const targetClubId = customClub ? 'hometown_fc' : userClubId;
  const userClub = clubs[targetClubId] || Object.values(clubs)[0];

  const standings = createInitialStandings(clubs);
  const fixtures: Fixture[] = [];

  for (const league of leagues) {
    const clubIds = Object.values(clubs)
      .filter((c) => c.leagueId === league.id)
      .map((c) => c.id);
    fixtures.push(...generateLeagueSchedule(league.id, clubIds, league.name));
  }

  const { cups, cupFixtures } = buildInitialCupBrackets(clubs, userClub.id, 1);
  fixtures.push(...cupFixtures);

  // Seed 6 initial scout reports (Brazilian/South American gems + European targets)
  const initialReports: ScoutReport[] = [];
  const saGems = Object.values(players)
    .filter((p) => p.clubId === null && p.region === 'América do Sul')
    .slice(0, 4);
  const euGems = Object.values(players)
    .filter((p) => p.clubId === null && p.region === 'Europa Ocidental')
    .slice(0, 2);
  const gems = [...saGems, ...euGems];
  gems.forEach((gem, idx) => {
    const knowledge = idx % 2 === 0 ? 95 : 65;
    const spread = knowledge >= 90 ? 1 : 3;
    initialReports.push({
      id: `rep_init_${idx}`,
      playerId: gem.id,
      scoutId: gem.region === 'América do Sul' ? 'scout_1' : 'scout_2',
      region: gem.region,
      knowledge,
      grade: gem.potential >= 88 ? 'A+' : gem.potential >= 82 ? 'A' : 'B+',
      estimatedMinOvr: Math.max(55, gem.overall - spread),
      estimatedMaxOvr: Math.min(99, gem.overall + spread),
      estimatedMinPot: Math.max(68, gem.potential - spread),
      estimatedMaxPot: Math.min(99, gem.potential + spread),
      summary: `${gem.position} de ${gem.age} anos (${gem.nationality}) monitorado pela rede de olheiros.`,
      recommendedFee: gem.marketValue,
      shortlisted: idx === 0,
      discoveredRound: 1,
    });
  });

  const initialFinances: FinancialRecord[] = [
    {
      id: 'fin_init_1',
      round: 1,
      season: 1,
      category: 'Patrocínio',
      description: 'Adiantamento de Patrocínio Máster da Temporada',
      amount: userClub.sponsorWeekly * 4,
    },
    {
      id: 'fin_init_2',
      round: 1,
      season: 1,
      category: 'Direitos de TV',
      description: 'Cota inicial de transmissão da competição',
      amount: userClub.tvRightsWeekly * 3,
    },
  ];

  const { town, owner } = createInitialTownAndOwner(userClub, customClub?.ownerName);

  const baseState: GameState = {
    season: 1,
    currentRound: 1,
    totalRounds: TOTAL_SEASON_ROUNDS,
    userClubId: userClub.id,
    leagues,
    clubs,
    players,
    standings,
    fixtures,
    cups,
    scouts,
    scoutReports: initialReports,
    finances: initialFinances,
    awardsHistory: [],
    lastMatchResult: null,
    town,
    owner,
    proposals: [],
    trophyCabinet: [],
    conversations: {},
    playerTrust: {},
    newsFeed: [],
  };

  baseState.proposals = generateRoundProposals(baseState);
  baseState.conversations = createInitialConversations(baseState);
  baseState.newsFeed = createInitialNewsFeed(baseState);
  return baseState;
}

export function simulateMatchInstant(
  fixture: Fixture,
  clubs: Record<string, Club>,
  players: Record<string, Player>,
  rng: () => number = Math.random,
): {
  homeGoals: number;
  awayGoals: number;
  homeXg: number;
  awayXg: number;
  winnerClubId?: string;
  penaltiesScore?: string;
  events: MatchEvent[];
  playerMatchStats: Record<string, {
    minutes: number;
    goals: number;
    assists: number;
    xg: number;
    xa: number;
    shots: number;
    shotsOnTarget: number;
    passesAttempted: number;
    passesCompleted: number;
    tackles: number;
    interceptions: number;
    saves: number;
    yellowCards: number;
    redCards: number;
    rating: number;
  }>;
} {
  const homeClub = clubs[fixture.homeClubId];
  const awayClub = clubs[fixture.awayClubId];

  const homeMetrics = computeTacticalMetrics(homeClub.tactics, players);
  const awayMetrics = computeTacticalMetrics(awayClub.tactics, players);

  const homeAttack = (homeMetrics.attackPower + homeMetrics.midfieldControl * 0.45) / 1.45 + 3.0;
  const awayAttack = (awayMetrics.attackPower + awayMetrics.midfieldControl * 0.45) / 1.45;

  const homeDef = homeMetrics.defenseSolidity;
  const awayDef = awayMetrics.defenseSolidity;

  const homeExpected = Math.max(0.4, Math.min(3.5, 1.35 + (homeAttack - awayDef) * 0.05));
  const awayExpected = Math.max(0.35, Math.min(3.2, 1.15 + (awayAttack - homeDef) * 0.05));

  const homeStarters = homeClub.tactics.starterIds.map((id) => players[id]).filter(Boolean);
  const awayStarters = awayClub.tactics.starterIds.map((id) => players[id]).filter(Boolean);

  const statsMap: Record<string, {
    minutes: number;
    goals: number;
    assists: number;
    xg: number;
    xa: number;
    shots: number;
    shotsOnTarget: number;
    passesAttempted: number;
    passesCompleted: number;
    tackles: number;
    interceptions: number;
    saves: number;
    yellowCards: number;
    redCards: number;
    rating: number;
  }> = {};

  for (const p of [...homeStarters, ...awayStarters]) {
    const isMid = p.position === 'MC' || p.position === 'VOL' || p.position === 'MEI';
    const basePasses = isMid ? 44 + Math.floor(rng() * 24) : p.position === 'GOL' ? 22 + Math.floor(rng() * 12) : 26 + Math.floor(rng() * 20);
    const passAcc = Math.min(0.95, 0.7 + (p.attributes.passing - 58) * 0.0055);
    statsMap[p.id] = {
      minutes: 90,
      goals: 0,
      assists: 0,
      xg: 0,
      xa: 0,
      shots: 0,
      shotsOnTarget: 0,
      passesAttempted: basePasses,
      passesCompleted: Math.round(basePasses * passAcc),
      tackles: p.position === 'ZAG' || p.position === 'VOL' || p.position === 'LD' || p.position === 'LE' ? 2 + Math.floor(rng() * 4) : Math.floor(rng() * 2),
      interceptions: p.position === 'ZAG' || p.position === 'VOL' ? 2 + Math.floor(rng() * 3) : Math.floor(rng() * 2),
      saves: 0,
      yellowCards: 0,
      redCards: 0,
      rating: 6.5 + (rng() - 0.45) * 0.8,
    };
  }

  const pickShooter = (squad: Player[]): Player => {
    const weights = squad.map((p) => {
      if (p.position === 'ATA') return 6;
      if (p.position === 'PD' || p.position === 'PE') return 4.5;
      if (p.position === 'MEI') return 3.5;
      if (p.position === 'MC') return 2;
      if (p.position === 'GOL') return 0.02;
      return 0.6;
    });
    const total = weights.reduce((a, b) => a + b, 0);
    let r = rng() * total;
    for (let i = 0; i < squad.length; i++) {
      r -= weights[i];
      if (r <= 0) return squad[i];
    }
    return squad[squad.length - 1];
  };

  const pickAssister = (squad: Player[], scorerId: string): Player | null => {
    const candidates = squad.filter((p) => p.id !== scorerId && p.position !== 'GOL');
    if (candidates.length === 0) return null;
    const weights = candidates.map((p) =>
      p.position === 'MEI' || p.position === 'MC' ? 4 : p.position === 'PD' || p.position === 'PE' || p.position === 'LD' || p.position === 'LE' ? 3 : 1,
    );
    const total = weights.reduce((a, b) => a + b, 0);
    let r = rng() * total;
    for (let i = 0; i < candidates.length; i++) {
      r -= weights[i];
      if (r <= 0) return candidates[i];
    }
    return candidates[0];
  };

  let homeGoals = 0;
  let awayGoals = 0;
  let homeXg = 0;
  let awayXg = 0;
  const events: MatchEvent[] = [];

  const totalChances = 10 + Math.floor(rng() * 8);
  const homeShare = homeExpected / (homeExpected + awayExpected);

  for (let i = 0; i < totalChances; i++) {
    const minute = Math.max(2, Math.min(90, Math.round(((i + 0.5) / totalChances) * 88 + (rng() - 0.5) * 4)));
    const isHome = rng() < homeShare;
    const team = isHome ? 'home' : 'away';
    const attackers = isHome ? homeStarters : awayStarters;
    const defenders = isHome ? awayStarters : homeStarters;
    if (attackers.length === 0 || defenders.length === 0) continue;
    const shooter = pickShooter(attackers);
    const gk = defenders.find((p) => p.position === 'GOL') || defenders[0];

    const shotXg = Number((0.06 + rng() * 0.28).toFixed(2));
    if (isHome) homeXg += shotXg;
    else awayXg += shotXg;

    const shooterStats = statsMap[shooter.id];
    if (shooterStats) {
      shooterStats.shots++;
      shooterStats.xg += shotXg;
    }

    const conversionProb = Math.min(
      0.5,
      Math.max(0.08, shotXg * (0.95 + (shooter.attributes.finishing - 70) * 0.012) - (gk.attributes.goalkeeping - 70) * 0.004),
    );
    const roll = rng();

    if (roll < conversionProb) {
      if (isHome) homeGoals++;
      else awayGoals++;

      const assister = rng() < 0.78 ? pickAssister(attackers, shooter.id) : null;
      if (shooterStats) {
        shooterStats.goals++;
        shooterStats.shotsOnTarget++;
        shooterStats.rating += 1.05;
      }
      if (assister && statsMap[assister.id]) {
        statsMap[assister.id].assists++;
        statsMap[assister.id].xa += Number((shotXg * 0.85).toFixed(2));
        statsMap[assister.id].rating += 0.65;
      }

      events.push({
        minute,
        team,
        type: 'goal',
        playerId: shooter.id,
        playerName: shooter.name,
        assistPlayerId: assister?.id,
        assistPlayerName: assister?.name,
        xg: shotXg,
        description: assister
          ? `GOL! ${shooter.name} finaliza com precisão após passe de ${assister.name}.`
          : `GOL! ${shooter.name} abre espaço e manda no fundo da rede.`,
        x: isHome ? 88 + rng() * 8 : 4 + rng() * 8,
        y: 35 + rng() * 30,
      });
    } else if (roll < conversionProb + 0.38) {
      if (shooterStats) shooterStats.shotsOnTarget++;
      if (gk && statsMap[gk.id]) {
        statsMap[gk.id].saves++;
        statsMap[gk.id].rating += 0.28;
      }
      events.push({
        minute,
        team,
        type: 'shot_saved',
        playerId: shooter.id,
        playerName: shooter.name,
        xg: shotXg,
        description: `Grande defesa de ${gk?.name || 'Goleiro'} após finalização de ${shooter.name}.`,
      });
    } else {
      events.push({
        minute,
        team,
        type: 'shot_off',
        playerId: shooter.id,
        playerName: shooter.name,
        xg: shotXg,
        description: `${shooter.name} arrisca o chute, mas a bola sai pela linha de fundo.`,
      });
    }
  }

  for (const p of [...homeStarters, ...awayStarters]) {
    if (p.position !== 'GOL' && rng() < 0.085) {
      statsMap[p.id].yellowCards = 1;
      statsMap[p.id].rating -= 0.25;
      events.push({
        minute: 15 + Math.floor(rng() * 72),
        team: homeStarters.includes(p) ? 'home' : 'away',
        type: 'yellow_card',
        playerId: p.id,
        playerName: p.name,
        description: `Cartão amarelo para ${p.name} por falta tática.`,
      });
    }
  }

  for (const p of homeStarters) {
    if (awayGoals === 0 && (p.position === 'GOL' || p.position === 'ZAG')) {
      statsMap[p.id].rating += 0.55;
    }
    statsMap[p.id].rating = Number(Math.max(4.8, Math.min(9.9, statsMap[p.id].rating)).toFixed(1));
  }
  for (const p of awayStarters) {
    if (homeGoals === 0 && (p.position === 'GOL' || p.position === 'ZAG')) {
      statsMap[p.id].rating += 0.55;
    }
    statsMap[p.id].rating = Number(Math.max(4.8, Math.min(9.9, statsMap[p.id].rating)).toFixed(1));
  }

  let winnerClubId: string | undefined;
  let penaltiesScore: string | undefined;
  if (fixture.isKnockout) {
    if (homeGoals > awayGoals) {
      winnerClubId = fixture.homeClubId;
    } else if (awayGoals > homeGoals) {
      winnerClubId = fixture.awayClubId;
    } else {
      const homeWinsPen = rng() < 0.52;
      const winScore = 4 + Math.floor(rng() * 2); // 4 or 5
      const loseScore = winScore - 1 - Math.floor(rng() * 2);
      const hp = homeWinsPen ? winScore : Math.max(2, loseScore);
      const ap = homeWinsPen ? Math.max(2, loseScore) : winScore;
      winnerClubId = homeWinsPen ? fixture.homeClubId : fixture.awayClubId;
      penaltiesScore = `${hp}-${ap} pên.`;
      events.push({
        minute: 90,
        team: homeWinsPen ? 'home' : 'away',
        type: 'goal',
        playerId: (homeWinsPen ? homeStarters[0] : awayStarters[0])?.id || '',
        playerName: homeWinsPen ? homeClub.shortName : awayClub.shortName,
        description: `Decisão nos pênaltis! ${homeWinsPen ? homeClub.name : awayClub.name} vence por ${hp}-${ap}.`,
      });
    }
  }

  events.sort((a, b) => a.minute - b.minute);

  return {
    homeGoals,
    awayGoals,
    homeXg: Number(homeXg.toFixed(2)),
    awayXg: Number(awayXg.toFixed(2)),
    winnerClubId,
    penaltiesScore,
    events,
    playerMatchStats: statsMap,
  };
}

export function applyMatchResultToState(
  state: GameState,
  fixtureId: string,
  result: ReturnType<typeof simulateMatchInstant>,
): GameState {
  const nextPlayers = { ...state.players };
  const nextStandings = structuredClone(state.standings);

  const targetBefore = state.fixtures.find((f) => f.id === fixtureId);
  if (!targetBefore) return state;

  // Ensure knockout ties from 3D live match also resolve penalties if tied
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

  const nextFixtures = state.fixtures.map((f) => {
    if (f.id !== fixtureId) return f;
    return {
      ...f,
      played: true,
      homeGoals: result.homeGoals,
      awayGoals: result.awayGoals,
      homeXg: result.homeXg,
      awayXg: result.awayXg,
      winnerClubId,
      penaltiesScore,
      events: result.events,
    };
  });

  const targetFixture = nextFixtures.find((f) => f.id === fixtureId)!;

  // Only regular league matches update league standings
  if (!targetFixture.isKnockout && nextStandings[targetFixture.leagueId]) {
    const leagueStandings = nextStandings[targetFixture.leagueId];
    const homeSt = leagueStandings[targetFixture.homeClubId];
    const awaySt = leagueStandings[targetFixture.awayClubId];

    if (homeSt && awaySt) {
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
    }
  }

  for (const [playerId, mStats] of Object.entries(result.playerMatchStats)) {
    const prev = nextPlayers[playerId];
    if (!prev) continue;
    const s = prev.seasonStats;
    nextPlayers[playerId] = {
      ...prev,
      fitness: Math.max(66, prev.fitness - 6),
      morale: Math.min(99, Math.max(40, prev.morale + (mStats.rating >= 7.2 ? 3 : mStats.rating < 6.0 ? -3 : 0))),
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

function advanceCupBracketsAfterRound(state: GameState, completedRound: number): GameState {
  let nextFixtures = [...state.fixtures];
  const nextFinances = [...state.finances];
  const nextTrophies = [...state.trophyCabinet];
  let userClub = state.clubs[state.userClubId];
  let town = state.town;

  const nextCups = state.cups.map((cup) => {
    const stageIdx = cup.rounds.findIndex((r) => r.calendarRound === completedRound);
    if (stageIdx < 0) return cup;

    const currentStage = cup.rounds[stageIdx];
    const stageFixtures = currentStage.fixtureIds
      .map((id) => nextFixtures.find((f) => f.id === id))
      .filter((f): f is Fixture => Boolean(f && f.played));

    if (stageFixtures.length === 0) return cup;

    const winners = stageFixtures
      .map((f) => f.winnerClubId || (f.homeGoals! >= f.awayGoals! ? f.homeClubId : f.awayClubId))
      .filter(Boolean);

    // Award user prize money for advancing in cup
    const userWonTie = stageFixtures.some(
      (f) =>
        (f.homeClubId === userClub.id || f.awayClubId === userClub.id) &&
        f.winnerClubId === userClub.id,
    );

    if (userWonTie) {
      userClub = {
        ...userClub,
        balance: userClub.balance + cup.prizePerWin,
        transferBudget: userClub.transferBudget + Math.round(cup.prizePerWin * 0.45),
      };
      nextFinances.unshift({
        id: `fin_cupwin_${cup.id}_s${state.season}_r${completedRound}`,
        round: completedRound,
        season: state.season,
        category: 'Premiação',
        description: `Classificação em ${cup.shortName} (${currentStage.stageName})`,
        amount: cup.prizePerWin,
      });
    }

    // If this was the Final, crown the champion
    if (stageIdx === cup.rounds.length - 1) {
      const championId = winners[0] || null;
      if (championId === userClub.id) {
        userClub = {
          ...userClub,
          balance: userClub.balance + cup.prizeChampion,
          transferBudget: userClub.transferBudget + Math.round(cup.prizeChampion * 0.55),
          reputation: Math.min(95, userClub.reputation + (cup.category === 'continental' ? 4 : 2)),
        };
        nextFinances.unshift({
          id: `fin_cupchamp_${cup.id}_s${state.season}`,
          round: completedRound,
          season: state.season,
          category: 'Premiação',
          description: `CAMPEÃO: ${cup.name} (Temporada ${state.season})!`,
          amount: cup.prizeChampion,
        });
        nextTrophies.unshift({
          season: state.season,
          title: cup.name,
          clubName: userClub.name,
        });
        town = {
          ...town,
          happiness: Math.min(100, town.happiness + 10),
          population: town.population + 3_500,
          npcs: town.npcs.map((n) => ({ ...n, approval: Math.min(100, n.approval + 8) })),
        };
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
    clubs: {
      ...state.clubs,
      [userClub.id]: userClub,
    },
  };
}

export function advanceRoundAndSimulateOthers(
  state: GameState,
  userMatchFixtureId?: string,
  userMatchResult?: ReturnType<typeof simulateMatchInstant>,
): GameState {
  let working = state;

  // Hometown FC feature: If Owner delegated lineup to Head Coach, auto-pick best XI in coach's formation
  if (working.owner.delegateLineupToCoach && !userMatchFixtureId) {
    const uClub = working.clubs[working.userClubId];
    const uSquad = Object.values(working.players).filter((p) => p.clubId === uClub.id);
    const formation = working.owner.coach.preferredFormation;
    const { starterIds, benchIds } = autoPickBestLineup(uSquad, formation);
    working = {
      ...working,
      clubs: {
        ...working.clubs,
        [uClub.id]: {
          ...uClub,
          tactics: {
            ...uClub.tactics,
            formation,
            starterIds,
            benchIds,
          },
        },
      },
    };
  }

  if (userMatchFixtureId && userMatchResult) {
    working = applyMatchResultToState(working, userMatchFixtureId, userMatchResult);
  }

  // Simulate all remaining unplayed fixtures for currentRound
  const roundFixtures = working.fixtures.filter(
    (f) => f.round === working.currentRound && !f.played,
  );
  for (const fx of roundFixtures) {
    const sim = simulateMatchInstant(fx, working.clubs, working.players);
    working = applyMatchResultToState(working, fx.id, sim);
  }

  // Advance any Cup brackets that just completed a stage in currentRound
  working = advanceCupBracketsAfterRound(working, working.currentRound);

  // Recover player fitness across squads (Hometown healthPark boosts user club recovery)
  const parkBonus = working.town.projects.healthPark;
  const updatedPlayers: Record<string, Player> = { ...working.players };
  for (const p of Object.values(updatedPlayers)) {
    if (p.fitness < 99) {
      const recovery = p.clubId === working.userClubId ? 5 + parkBonus : 5;
      updatedPlayers[p.id] = {
        ...p,
        fitness: Math.min(100, p.fitness + recovery),
      };
    }
  }
  working = { ...working, players: updatedPlayers };

  // Weekly Club Finances + Hometown Symbiotic Loop
  const userClub = working.clubs[working.userClubId];
  const squad = Object.values(working.players).filter((p) => p.clubId === userClub.id);
  const weeklyWages = squad.reduce((sum, p) => sum + p.wage, 0);
  const scoutWages = working.scouts
    .filter((s) => s.hired)
    .reduce((sum, s) => sum + s.weeklyWage, 0);
  const staffWages = working.owner.coach.weeklyWage + working.owner.sportingDirector.weeklyWage;

  const userFixture = working.fixtures.find(
    (f) =>
      f.round === working.currentRound &&
      (f.homeClubId === userClub.id || f.awayClubId === userClub.id),
  );
  const isHomeGame = userFixture?.homeClubId === userClub.id;
  const fansNpc = working.town.npcs.find((n) => n.id === 'npc_fans');
  const fanAttendanceBoost = ((fansNpc?.approval ?? 70) - 50) * 0.004;
  const transportBoost = working.town.projects.transport * 0.035;
  const fillRate = Math.min(0.99, Math.max(0.55, 0.72 + fanAttendanceBoost + transportBoost));
  const avgTicketPrice = userClub.leagueId === 'br_d' ? 35 : userClub.leagueId === 'br_c' ? 48 : userClub.leagueId === 'br_b' ? 62 : 85;
  const ticketIncome = isHomeGame ? Math.round(userClub.stadiumCapacity * fillRate * avgTicketPrice) : 0;

  const newFinances: FinancialRecord[] = [...working.finances];
  if (ticketIncome > 0) {
    newFinances.unshift({
      id: `fin_ticket_s${working.season}_r${working.currentRound}`,
      round: working.currentRound,
      season: working.season,
      category: 'Bilheteria',
      description: `Renda em ${userClub.stadiumName} (${Math.round(fillRate * 100)}% lotação)`,
      amount: ticketIncome,
    });
  }
  newFinances.unshift(
    {
      id: `fin_tv_s${working.season}_r${working.currentRound}`,
      round: working.currentRound,
      season: working.season,
      category: 'Direitos de TV',
      description: `Parcela semanal de transmissão (${userClub.name})`,
      amount: userClub.tvRightsWeekly,
    },
    {
      id: `fin_spon_s${working.season}_r${working.currentRound}`,
      round: working.currentRound,
      season: working.season,
      category: 'Patrocínio',
      description: `Receita comercial e patrocinadores`,
      amount: userClub.sponsorWeekly,
    },
    {
      id: `fin_wage_s${working.season}_r${working.currentRound}`,
      round: working.currentRound,
      season: working.season,
      category: 'Salários',
      description: `Folha do elenco (${squad.length}) + comissão técnica`,
      amount: -(weeklyWages + staffWages),
    },
  );
  if (scoutWages > 0) {
    newFinances.unshift({
      id: `fin_scout_s${working.season}_r${working.currentRound}`,
      round: working.currentRound,
      season: working.season,
      category: 'Olheiros',
      description: `Operação global de observação`,
      amount: -scoutWages,
    });
  }

  const netCash =
    ticketIncome + userClub.tvRightsWeekly + userClub.sponsorWeekly - weeklyWages - staffWages - scoutWages;
  const updatedClub: Club = {
    ...userClub,
    balance: userClub.balance + netCash,
  };

  // Owner weekly income (dividends + passive assets) & Town mood update
  const passiveIncome = working.owner.assets
    .filter((a) => a.owned)
    .reduce((sum, a) => sum + a.weeklyPassiveIncome, 0);
  const ownerDividend = Math.max(
    35_000,
    Math.round((userClub.sponsorWeekly + userClub.tvRightsWeekly) * 0.04),
  );
  const userWonRound =
    userFixture &&
    userFixture.played &&
    ((userFixture.homeClubId === userClub.id && (userFixture.homeGoals ?? 0) > (userFixture.awayGoals ?? 0)) ||
      (userFixture.awayClubId === userClub.id && (userFixture.awayGoals ?? 0) > (userFixture.homeGoals ?? 0)) ||
      userFixture.winnerClubId === userClub.id);
  const userLostRound =
    userFixture &&
    userFixture.played &&
    !userWonRound &&
    ((userFixture.homeClubId === userClub.id && (userFixture.homeGoals ?? 0) < (userFixture.awayGoals ?? 0)) ||
      (userFixture.awayClubId === userClub.id && (userFixture.awayGoals ?? 0) < (userFixture.homeGoals ?? 0)));

  const updatedTown = {
    ...working.town,
    population: working.town.population + (userWonRound ? 650 : 120),
    happiness: Math.max(
      25,
      Math.min(100, working.town.happiness + (userWonRound ? 2 : userLostRound ? -2 : 0)),
    ),
    npcs: working.town.npcs.map((npc) =>
      npc.id === 'npc_fans'
        ? {
            ...npc,
            approval: Math.max(
              20,
              Math.min(100, npc.approval + (userWonRound ? 3 : userLostRound ? -2 : 0)),
            ),
          }
        : npc,
    ),
  };

  const updatedOwner = {
    ...working.owner,
    personalWealth: working.owner.personalWealth + ownerDividend + passiveIncome,
  };

  // Global Scout Missions Progress
  let nextReports = [...working.scoutReports];
  const nextScouts = working.scouts.map((scout) => {
    if (!scout.hired || !scout.assignedRegion) return scout;
    const gain = 28 + scout.adaptability * 1.4;
    let nextProg = scout.missionProgress + gain;

    if (nextProg >= 100) {
      nextProg -= 100;
      const regionCandidates = Object.values(working.players).filter(
        (p) =>
          p.region === scout.assignedRegion &&
          p.clubId !== working.userClubId &&
          (scout.missionFocus === 'wonderkids' ? p.age <= 22 : true),
      );
      if (regionCandidates.length > 0) {
        const existingMap = new Map(nextReports.map((r) => [r.playerId, r]));
        const undiscovered = regionCandidates.filter((p) => !existingMap.has(p.id));
        const target =
          undiscovered.length > 0
            ? undiscovered[Math.floor(Math.random() * undiscovered.length)]
            : regionCandidates[Math.floor(Math.random() * regionCandidates.length)];

        const prevReport = existingMap.get(target.id);
        const newKnowledge = prevReport
          ? Math.min(100, prevReport.knowledge + 35)
          : Math.min(95, 45 + scout.judgingAbility * 2);

        const errorMargin = Math.max(
          0,
          Math.round((100 - newKnowledge) / 14) + Math.max(0, 18 - scout.judgingPotential),
        );

        const grade: ScoutReport['grade'] =
          target.potential >= 88
            ? 'A+'
            : target.potential >= 82
              ? 'A'
              : target.overall >= 76
                ? 'B+'
                : target.overall >= 68
                  ? 'B'
                  : 'C';

        const updatedReport: ScoutReport = {
          id: prevReport ? prevReport.id : `rep_s${working.season}_r${working.currentRound}_${target.id}`,
          playerId: target.id,
          scoutId: scout.id,
          region: target.region,
          knowledge: newKnowledge,
          grade,
          estimatedMinOvr: Math.max(54, target.overall - errorMargin),
          estimatedMaxOvr: Math.min(99, target.overall + errorMargin),
          estimatedMinPot: Math.max(64, target.potential - errorMargin),
          estimatedMaxPot: Math.min(99, target.potential + errorMargin),
          summary:
            target.potential >= 84
              ? `Talento de alto potencial observado em ${target.region}.`
              : `Relatório positivo para ${target.position} (${target.trait}).`,
          recommendedFee: Math.round(target.marketValue * 1.05),
          shortlisted: prevReport ? prevReport.shortlisted : false,
          discoveredRound: working.currentRound,
        };

        nextReports = [
          updatedReport,
          ...nextReports.filter((r) => r.playerId !== target.id),
        ];
      }
    }

    return {
      ...scout,
      missionProgress: Math.round(nextProg),
    };
  });

  const nextRound = working.currentRound + 1;

  const afterTick: GameState = {
    ...working,
    currentRound: nextRound,
    clubs: {
      ...working.clubs,
      [updatedClub.id]: updatedClub,
    },
    town: updatedTown,
    owner: updatedOwner,
    scouts: nextScouts,
    scoutReports: nextReports,
    finances: newFinances.slice(0, 90),
  };

  // Refresh President's Desk executive proposals if low
  if (afterTick.proposals.length < 2 && nextRound <= afterTick.totalRounds) {
    const fresh = generateRoundProposals(afterTick);
    const existingTypes = new Set(afterTick.proposals.map((p) => p.type));
    const toAdd = fresh.filter((p) => !existingTypes.has(p.type)).slice(0, 2 - afterTick.proposals.length);
    afterTick.proposals = [...afterTick.proposals, ...toAdd];
  }

  // Daily Sports Press: generate round match report, transfer buzz, and board pulse
  const roundNews = generateRoundNewsArticles(afterTick, working.currentRound);
  afterTick.newsFeed = prependNewsArticles(afterTick.newsFeed, roundNews);

  return afterTick;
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

function computeBrazilianPromotionsAndRelegations(state: GameState) {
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
    (p) => p.clubId && leagueClubIds.has(p.clubId) && p.seasonStats.matches > 0,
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

export function startNextSeason(state: GameState): GameState {
  const userClub = state.clubs[state.userClubId];
  const userLeagueAward = computeSeasonAwards(state, userClub.leagueId);
  const leagueRank =
    sortLeagueStandings(state.standings[userClub.leagueId] || {}).findIndex(
      (s) => s.clubId === userClub.id,
    ) + 1;

  const leagueObj = state.leagues.find((l) => l.id === userClub.leagueId)!;
  const prizeMoney = Math.round(
    leagueObj.prizePoolFirst * Math.max(0.18, 1 - (leagueRank - 1) * 0.08),
  );

  // Archive player stats, progress/regress OVR, age +1
  const nextPlayers: Record<string, Player> = {};
  for (const p of Object.values(state.players)) {
    const club = p.clubId ? state.clubs[p.clubId] : null;
    const league = club ? state.leagues.find((l) => l.id === club.leagueId) : null;
    const avg =
      p.seasonStats.ratingCount > 0
        ? Number((p.seasonStats.ratingSum / p.seasonStats.ratingCount).toFixed(2))
        : 6.5;

    const historyEntry =
      p.seasonStats.matches > 0
        ? [
            {
              season: state.season,
              clubName: club?.shortName || 'Livre',
              leagueName: league?.name || 'Mundial',
              matches: p.seasonStats.matches,
              goals: p.seasonStats.goals,
              assists: p.seasonStats.assists,
              avgRating: avg,
              xg: p.seasonStats.xg,
            },
          ]
        : [];

    let ovrDelta = 0;
    if (p.age <= 23 && p.overall < p.potential) {
      const trainingBoost = club ? club.facilities.training * 0.4 : 0.5;
      ovrDelta = p.seasonStats.matches >= 8 && avg >= 6.8 ? Math.min(3, Math.round(1 + trainingBoost)) : 1;
    } else if (p.age >= 33) {
      ovrDelta = p.age >= 36 ? -2 : -1;
    }

    const nextOvr = Math.max(55, Math.min(96, p.overall + ovrDelta));
    const nextAge = p.age + 1;

    nextPlayers[p.id] = {
      ...p,
      age: nextAge,
      overall: nextOvr,
      marketValue: calculateMarketValue(nextOvr, p.potential, nextAge),
      wage: calculateWeeklyWage(nextOvr),
      fitness: 100,
      seasonStats: emptySeasonStats(),
      careerHistory: [...p.careerHistory, ...historyEntry],
    };
  }

  // Apply Brazilian Pyramid Promotion & Relegation (Top 3 up, Bottom 3 down)
  const nextClubs: Record<string, Club> = { ...state.clubs };
  const prevBrAOrder = sortLeagueStandings(state.standings['br_a'] || {}).map((s) => s.clubId);
  const prevBrBOrder = sortLeagueStandings(state.standings['br_b'] || {}).map((s) => s.clubId);

  const promotionMap: Record<string, string> = {
    br_d: 'br_c',
    br_c: 'br_b',
    br_b: 'br_a',
  };
  const relegationMap: Record<string, string> = {
    br_a: 'br_b',
    br_b: 'br_c',
    br_c: 'br_d',
  };

  const tvMultipliers: Record<string, number> = {
    br_d: 65_000,
    br_c: 160_000,
    br_b: 380_000,
    br_a: 1_250_000,
  };

  const newFinances = [...state.finances];
  const nextTrophies = [...state.trophyCabinet];

  if (leagueRank === 1) {
    nextTrophies.unshift({
      season: state.season,
      title: leagueObj.name,
      clubName: userClub.name,
    });
  }

  // Gather promoted & relegated club IDs first so swaps are simultaneous
  const movedUp: Array<{ id: string; toLeague: string }> = [];
  const movedDown: Array<{ id: string; toLeague: string }> = [];

  for (const [fromL, toL] of Object.entries(promotionMap)) {
    const sorted = sortLeagueStandings(state.standings[fromL] || {});
    sorted.slice(0, 3).forEach((s) => movedUp.push({ id: s.clubId, toLeague: toL }));
  }
  for (const [fromL, toL] of Object.entries(relegationMap)) {
    const sorted = sortLeagueStandings(state.standings[fromL] || {});
    sorted.slice(-3).forEach((s) => movedDown.push({ id: s.clubId, toLeague: toL }));
  }

  for (const m of movedUp) {
    const c = nextClubs[m.id];
    if (!c) continue;
    nextClubs[m.id] = {
      ...c,
      leagueId: m.toLeague,
      reputation: Math.min(92, c.reputation + 4),
      tvRightsWeekly: Math.max(c.tvRightsWeekly, tvMultipliers[m.toLeague] || c.tvRightsWeekly),
      sponsorWeekly: Math.round(c.sponsorWeekly * 1.35),
    };
  }
  for (const m of movedDown) {
    const c = nextClubs[m.id];
    if (!c) continue;
    nextClubs[m.id] = {
      ...c,
      leagueId: m.toLeague,
      reputation: Math.max(52, c.reputation - 3),
      tvRightsWeekly: Math.round(c.tvRightsWeekly * 0.72),
      sponsorWeekly: Math.round(c.sponsorWeekly * 0.8),
    };
  }

  const updatedUserClub = nextClubs[userClub.id];
  nextClubs[userClub.id] = {
    ...updatedUserClub,
    balance: updatedUserClub.balance + prizeMoney,
    transferBudget: updatedUserClub.transferBudget + Math.round(prizeMoney * 0.55),
  };

  // Age Owner & Heirs (+1 year per season for Multi-Generational Dynasty)
  const nextOwner = {
    ...state.owner,
    age: state.owner.age + 1,
    heirs: state.owner.heirs.map((h) => ({ ...h, age: h.age + 1 })),
  };

  const nextSeasonNum = state.season + 1;
  const nextStandings = createInitialStandings(nextClubs);
  const nextFixtures: Fixture[] = [];

  for (const league of state.leagues) {
    const clubIds = Object.values(nextClubs)
      .filter((c) => c.leagueId === league.id)
      .map((c) => c.id);
    nextFixtures.push(...generateLeagueSchedule(league.id, clubIds, league.name));
  }

  const { cups: nextCups, cupFixtures } = buildInitialCupBrackets(
    nextClubs,
    userClub.id,
    nextSeasonNum,
    prevBrAOrder,
    prevBrBOrder,
  );
  nextFixtures.push(...cupFixtures);

  const userPromoted = movedUp.some((m) => m.id === userClub.id);
  const userRelegated = movedDown.some((m) => m.id === userClub.id);

  newFinances.unshift({
    id: `fin_prize_s${nextSeasonNum}`,
    round: 1,
    season: nextSeasonNum,
    category: 'Premiação',
    description: userPromoted
      ? `ACESSO GARANTIDO! Premiação (${leagueRank}º lugar — Temp. ${state.season})`
      : userRelegated
        ? `Premiação de encerramento (${leagueRank}º lugar — Rebaixado)`
        : `Premiação por ${leagueRank}º lugar na Temporada ${state.season}`,
    amount: prizeMoney,
  });

  const nextState: GameState = {
    ...state,
    season: nextSeasonNum,
    currentRound: 1,
    totalRounds: TOTAL_SEASON_ROUNDS,
    clubs: nextClubs,
    players: nextPlayers,
    standings: nextStandings,
    fixtures: nextFixtures,
    cups: nextCups,
    owner: nextOwner,
    trophyCabinet: nextTrophies,
    awardsHistory: [...state.awardsHistory, userLeagueAward],
    finances: newFinances.slice(0, 90),
    proposals: [],
  };

  nextState.proposals = generateRoundProposals(nextState);
  const newSeasonHeadline = createInitialNewsFeed(nextState)[0];
  const nextLeagueName =
    nextState.leagues.find((l) => l.id === nextClubs[userClub.id].leagueId)?.name ||
    'nova temporada';
  const seasonTransitionArticle = {
    ...newSeasonHeadline,
    id: `news_newseason_s${nextSeasonNum}`,
    headline: userPromoted
      ? `Acesso celebrado! ${userClub.name} inicia Temporada ${nextSeasonNum} na ${nextLeagueName}`
      : userRelegated
        ? `Recomeço na ${nextLeagueName}: ${userClub.name} vira a página na Temporada ${nextSeasonNum}`
        : `Temporada ${nextSeasonNum} aberta: ${userClub.name} mira novos títulos na ${nextLeagueName}`,
    summary: `Após encerrar a Temporada ${state.season} em ${leagueRank}º lugar e receber ${formatMoney(prizeMoney)} em premiação, o presidente ${nextOwner.name} inicia novo ciclo no ${userClub.stadiumName}.`,
  };
  nextState.newsFeed = prependNewsArticles(nextState.newsFeed, [seasonTransitionArticle]);
  return nextState;
}

export function evaluateTransferOffer(
  player: Player,
  sellingClub: Club | null,
  buyingClub: Club,
  offerFee: number,
  offeredWage: number,
): { accepted: boolean; reason: string; counterFee?: number } {
  if (offerFee > buyingClub.transferBudget) {
    return {
      accepted: false,
      reason: 'Orçamento de transferências insuficiente para esta proposta.',
    };
  }
  if (offeredWage < Math.round(player.wage * 0.85)) {
    return {
      accepted: false,
      reason: `${player.name} recusou a proposta salarial (mínimo esperado: ${formatMoney(Math.round(player.wage * 0.95), false)}/sem).`,
    };
  }

  const askingMultiplier = sellingClub
    ? player.isTransferListed
      ? 0.92
      : 1.12 + (sellingClub.reputation - buyingClub.reputation) * 0.005
    : 0.88;
  const minAcceptable = Math.round(player.marketValue * Math.max(0.85, askingMultiplier));

  if (offerFee >= minAcceptable) {
    return {
      accepted: true,
      reason: sellingClub
        ? `${sellingClub.name} aceitou a proposta de ${formatMoney(offerFee)} e ${player.name} assinou contrato!`
        : `${player.name} aceitou os termos contratuais e chega ao elenco!`,
    };
  }

  return {
    accepted: false,
    reason: sellingClub
      ? `${sellingClub.name} considerou o valor abaixo do esperado e pede ${formatMoney(minAcceptable)}.`
      : `Taxa de assinatura recusada. Valor mínimo pedido: ${formatMoney(minAcceptable)}.`,
    counterFee: minAcceptable,
  };
}

export function executeTransfer(
  state: GameState,
  playerId: string,
  fee: number,
  newWage: number,
  contractYears: number,
): GameState {
  const player = state.players[playerId];
  const buyingClub = state.clubs[state.userClubId];
  const sellingClub = player.clubId ? state.clubs[player.clubId] : null;

  const updatedPlayer: Player = {
    ...player,
    clubId: buyingClub.id,
    wage: newWage,
    contractYears,
    isTransferListed: false,
    morale: 88,
  };

  const nextPlayers = {
    ...state.players,
    [playerId]: updatedPlayer,
  };

  const nextClubs = { ...state.clubs };
  nextClubs[buyingClub.id] = {
    ...buyingClub,
    transferBudget: buyingClub.transferBudget - fee,
    balance: buyingClub.balance - fee,
    tactics: {
      ...buyingClub.tactics,
      benchIds:
        buyingClub.tactics.benchIds.length < 7
          ? [...buyingClub.tactics.benchIds, playerId]
          : buyingClub.tactics.benchIds,
    },
  };

  if (sellingClub) {
    const sellerSquad = Object.values(nextPlayers).filter((p) => p.clubId === sellingClub.id);
    const { starterIds, benchIds } = autoPickBestLineup(
      sellerSquad,
      sellingClub.tactics.formation,
    );
    nextClubs[sellingClub.id] = {
      ...sellingClub,
      transferBudget: sellingClub.transferBudget + fee,
      balance: sellingClub.balance + fee,
      tactics: {
        ...sellingClub.tactics,
        starterIds,
        benchIds,
      },
    };
  }

  const transferArticle = createTransferNewsArticle(
    state,
    'buy',
    updatedPlayer,
    sellingClub,
    fee,
  );

  return {
    ...state,
    clubs: nextClubs,
    players: nextPlayers,
    newsFeed: prependNewsArticles(state.newsFeed, [transferArticle]),
    finances: [
      {
        id: `fin_buy_${playerId}_${Date.now()}`,
        round: state.currentRound,
        season: state.season,
        category: 'Transferência',
        description: `Contratação de ${player.name} (${sellingClub?.shortName || 'Agente Livre'})`,
        amount: -fee,
      },
      ...state.finances,
    ],
  };
}

export function sellUserPlayer(state: GameState, playerId: string): GameState {
  const player = state.players[playerId];
  const userClub = state.clubs[state.userClubId];
  if (!player || player.clubId !== userClub.id) return state;

  const userSquad = Object.values(state.players).filter((p) => p.clubId === userClub.id);
  if (userSquad.length <= 13) return state;

  const saleFee = Math.round(player.marketValue * 0.95);
  const otherClubs = Object.values(state.clubs).filter((c) => c.id !== userClub.id);
  const buyer = otherClubs[Math.floor(Math.random() * otherClubs.length)];

  const nextPlayers: Record<string, Player> = {
    ...state.players,
    [playerId]: {
      ...player,
      clubId: buyer.id,
      isTransferListed: false,
    },
  };

  const remainingUserSquad = Object.values(nextPlayers).filter((p) => p.clubId === userClub.id);
  const { starterIds, benchIds } = autoPickBestLineup(
    remainingUserSquad,
    userClub.tactics.formation,
  );

  const nextClubs = {
    ...state.clubs,
    [userClub.id]: {
      ...userClub,
      transferBudget: userClub.transferBudget + saleFee,
      balance: userClub.balance + saleFee,
      tactics: {
        ...userClub.tactics,
        starterIds,
        benchIds,
      },
    },
  };

  const saleArticle = createTransferNewsArticle(
    state,
    'sell',
    player,
    buyer,
    saleFee,
  );

  return {
    ...state,
    clubs: nextClubs,
    players: nextPlayers,
    newsFeed: prependNewsArticles(state.newsFeed, [saleArticle]),
    finances: [
      {
        id: `fin_sell_${playerId}_${Date.now()}`,
        round: state.currentRound,
        season: state.season,
        category: 'Transferência',
        description: `Venda de ${player.name} para ${buyer.shortName}`,
        amount: saleFee,
      },
      ...state.finances,
    ],
  };
}
