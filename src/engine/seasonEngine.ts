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
import { generateWorldDatabase } from '../data/worldDatabase';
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
import {
  advanceScoutingMissionsRound,
  buildScoutReport,
  createOrAdvanceObserverReport,
  deepenExistingScoutReport,
  MAX_SIMULTANEOUS_OBSERVATIONS,
} from './scoutingEngine';
import { clamp } from './playerIdentityEngine';
import {
  DEFAULT_WORLD_SEED,
  deriveCareerWorldSeed,
  isPlayerActive,
  isSeniorSquadPlayer,
  isUnattachedYouth,
  isYouthAcademyPlayer,
  runAnnualWorldPopulationCycle,
} from './worldPopulationEngine';
import {
  computeClubYouthWeeklyCost,
  getYouthInfrastructureSpec,
  initializeWorldYouthAcademies,
  replenishAnnualYouthIntakes,
  runAnnualYouthDevelopmentAndAI,
} from './youthAcademyEngine';
import {
  advanceRegionalCaptureRound,
  computeClubCaptureWeeklyCost,
  initializeWorldCaptureNetworks,
  runAnnualCaptureMaintenance,
} from './regionalCaptureEngine';
import { advanceYouthDevelopmentRound } from './youthDevelopmentEngine';
import {
  applyPermanentTransferWithEcosystem,
  computeClubEffectiveWeeklyWages,
  initializeFootballEcosystem,
  runAnnualFootballEcosystemCycle,
} from './footballEcosystemEngine';
import {
  createInitialNegotiationState,
  processAnnualNegotiationCommitments,
  processRoundNegotiationConsequences,
  settleSellOnClauseOnSale,
} from './negotiationEngine';
import {
  processRoundLoanUpdates,
  processSeasonEndLoans,
} from './loanEngine';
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

export interface CreateNewGameOptions {
  worldSeed?: number;
}

export function createNewGameState(
  userClubId = 'flamengo',
  customClub?: CustomClubOptions,
  options?: CreateNewGameOptions,
): GameState {
  const { leagues, clubs: rawClubs, players: rawPlayers, scouts } = generateWorldDatabase(customClub);
  const targetClubId = customClub ? 'hometown_fc' : userClubId;
  const worldSeed =
    options?.worldSeed ??
    deriveCareerWorldSeed(
      targetClubId,
      customClub ? `${customClub.clubName}_${customClub.cityName}` : undefined,
    );

  const youthInit = initializeWorldYouthAcademies({
    clubs: rawClubs,
    players: rawPlayers,
    leagues,
    season: 1,
    worldSeed,
    populationSequence: 1,
    userClubId: targetClubId,
  });
  const clubs = youthInit.clubs;
  const players = youthInit.players;
  const initialPopSeq = youthInit.populationSequence;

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

  // Seed 6 initial scout reports using multi-source uncertainty model (0-10 ranges + qualitative potential)
  const initialReports: ScoutReport[] = [];
  const saGems = Object.values(players)
    .filter((p) => isSeniorSquadPlayer(p) && p.clubId === null && p.region === 'América do Sul')
    .slice(0, 4);
  const euGems = Object.values(players)
    .filter((p) => isSeniorSquadPlayer(p) && p.clubId === null && p.region === 'Europa Ocidental')
    .slice(0, 2);
  const gems = [...saGems, ...euGems];
  gems.forEach((gem, idx) => {
    const scoutId = gem.region === 'América do Sul' ? 'scout_1' : 'scout_2';
    const scoutObj = scouts.find((s) => s.id === scoutId) ?? scouts[0];
    const knowledge = idx % 2 === 0 ? 78 : 52;
    initialReports.push(
      buildScoutReport({
        player: gem,
        scout: scoutObj,
        round: 1,
        knowledge,
        existingId: `rep_init_${idx}`,
        shortlisted: idx === 0,
      }),
    );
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

  const captureInit = initializeWorldCaptureNetworks({
    clubs,
    players,
    leagues,
    town,
    userClubId: userClub.id,
    season: 1,
    worldSeed,
    populationSequence: initialPopSeq,
  });

  const baseState: GameState = {
    season: 1,
    currentRound: 1,
    totalRounds: TOTAL_SEASON_ROUNDS,
    userClubId: userClub.id,
    leagues,
    clubs: captureInit.clubs,
    players: captureInit.players,
    standings,
    fixtures,
    cups,
    scouts,
    scoutReports: initialReports,
    scoutingMissions: [],
    observerReports: {},
    observedPlayerIds: [],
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
    worldSeed,
    populationSequence: captureInit.populationSequence,
    negotiations: createInitialNegotiationState(),
  };

  baseState.proposals = generateRoundProposals(baseState);
  baseState.conversations = createInitialConversations(baseState);
  baseState.newsFeed = createInitialNewsFeed(baseState);
  return initializeFootballEcosystem(baseState);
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
    const builderBonus =
      p.playingProfile === 'Zagueiro Construtor' ||
      p.playingProfile === 'Volante Construtor' ||
      p.playingProfile === 'Armador'
        ? 10
        : 0;
    const basePasses =
      (isMid ? 44 + Math.floor(rng() * 24) : p.position === 'GOL' ? 22 + Math.floor(rng() * 12) : 26 + Math.floor(rng() * 20)) +
      builderBonus;
    const passAcc = Math.min(
      0.96,
      0.66 + (p.attributes.passing - 56) * 0.0046 + (p.attributes.vision - 60) * 0.0018,
    );
    const defBase =
      p.position === 'ZAG' || p.position === 'VOL' || p.position === 'LD' || p.position === 'LE'
        ? 1 + Math.floor(((p.attributes.tackling + p.attributes.marking) / 140) * 3.2 + rng() * 2.4)
        : Math.floor(rng() * 2);
    const destroyerBonus =
      p.playingProfile === 'Zagueiro Destruidor' ||
      p.playingProfile === 'Volante Marcador' ||
      p.playingProfile === 'Zagueiro de Antecipação'
        ? 1
        : 0;
    const inconsistentSwing = p.specialTraits?.includes('Inconsistente')
      ? (rng() - 0.5) * 1.1
      : 0;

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
      tackles: defBase + destroyerBonus,
      interceptions:
        p.position === 'ZAG' || p.position === 'VOL'
          ? 1 + Math.floor((p.attributes.marking / 85) * 2.5 + rng() * 2) + (p.playingProfile === 'Zagueiro de Antecipação' ? 1 : 0)
          : Math.floor(rng() * 2),
      saves: 0,
      yellowCards: 0,
      redCards: 0,
      rating: 6.5 + (rng() - 0.45) * 0.75 + inconsistentSwing,
    };
  }

  const pickShooter = (squad: Player[]): Player => {
    const weights = squad.map((p) => {
      let w =
        p.position === 'ATA'
          ? 6
          : p.position === 'PD' || p.position === 'PE'
            ? 4.4
            : p.position === 'MEI'
              ? 3.4
              : p.position === 'MC'
                ? 2
                : p.position === 'GOL'
                  ? 0.02
                  : 0.55;
      if (p.playingProfile === 'Finalizador' || p.playingProfile === 'Centroavante de Referência') w *= 1.2;
      if (p.specialTraits?.includes('Individualista')) w *= 1.18;
      w *= 0.75 + (p.attributes.finishing / 100) * 0.45 + (p.attributes.pace / 100) * 0.15;
      return w;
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
    const weights = candidates.map((p) => {
      let w =
        p.position === 'MEI' || p.position === 'MC'
          ? 3.8
          : p.position === 'PD' || p.position === 'PE' || p.position === 'LD' || p.position === 'LE'
            ? 2.8
            : 1.0;
      if (p.playingProfile === 'Armador' || p.playingProfile === 'Lateral Ofensivo') w *= 1.3;
      if (p.specialTraits?.includes('Individualista')) w *= 0.8;
      w *= 0.7 + (p.attributes.vision / 100) * 0.45 + (p.attributes.passing / 100) * 0.35;
      return w;
    });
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

    const isPressure = Boolean(fixture.isKnockout) || (minute >= 70 && Math.abs(homeGoals - awayGoals) <= 1);
    let mentalAdj = 0;
    if (isPressure) {
      if (shooter.specialTraits?.includes('Decisivo')) mentalAdj += 0.04;
      if (shooter.specialTraits?.includes('Bom em jogos decisivos') && fixture.isKnockout) mentalAdj += 0.045;
      if (shooter.specialTraits?.includes('Treme em grandes jogos')) mentalAdj -= 0.05;
    }
    // Late stamina fade if player has low stamina
    const lateFade = minute >= 75 && shooter.attributes.stamina < 65 ? -0.025 : 0;

    const conversionProb = Math.min(
      0.52,
      Math.max(
        0.06,
        shotXg * (0.94 + (shooter.attributes.finishing - 70) * 0.013) -
          (gk.attributes.goalkeeping - 70) * 0.0044 +
          mentalAdj +
          lateFade,
      ),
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
    const cardRisk =
      0.075 +
      (p.specialTraits?.includes('Temperamental') ? 0.065 : 0) +
      (p.playingProfile === 'Zagueiro Destruidor' || p.playingProfile === 'Volante Marcador' ? 0.025 : 0) -
      (p.specialTraits?.includes('Profissional exemplar') ? 0.02 : 0);
    if (p.position !== 'GOL' && rng() < cardRisk) {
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
    const uSquad = Object.values(working.players).filter(
      (p) => p.clubId === uClub.id && isSeniorSquadPlayer(p),
    );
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

  // Recover player fitness & update ambition/personality morale dynamics
  const parkBonus = working.town.projects.healthPark;
  const userClubRef = working.clubs[working.userClubId];
  const youthRecoveryBonus = getYouthInfrastructureSpec(userClubRef.facilities.youth).recoveryBonus;
  const userStarterSet = new Set(userClubRef.tactics.starterIds);
  const updatedPlayers: Record<string, Player> = { ...working.players };
  for (const p of Object.values(updatedPlayers)) {
    if (!isPlayerActive(p)) continue;
    const isYouth = isYouthAcademyPlayer(p);
    const proRecovery = p.specialTraits?.includes('Profissional exemplar') ? 2 : 0;
    const staminaRecovery = p.attributes.stamina >= 80 ? 1 : 0;
    const baseRecovery = isYouth
      ? 5 + (p.clubId === working.userClubId ? youthRecoveryBonus : 1) + proRecovery
      : p.clubId === working.userClubId
        ? 5 + parkBonus + proRecovery + staminaRecovery
        : 5;
    let nextMorale = p.morale;

    if (p.clubId === working.userClubId && !isYouth) {
      const isStarting = userStarterSet.has(p.id);
      if (!isStarting && (p.ambition === 'Quer ser titular' || p.ambition === 'Quer ser a estrela do time')) {
        nextMorale = clamp(nextMorale - 2, 30, 100);
      } else if (isStarting && (p.ambition === 'Quer ser titular' || p.ambition === 'Quer ser a estrela do time')) {
        nextMorale = clamp(nextMorale + 1, 30, 100);
      } else if (!isStarting && p.ambition === 'Aceita ser reserva') {
        nextMorale = clamp(nextMorale + (nextMorale < 75 ? 1 : 0), 40, 100);
      }
      if (p.specialTraits?.includes('Leal ao clube') && nextMorale < 72) {
        nextMorale = clamp(nextMorale + 1, 45, 100);
      }
    }

    if (p.fitness < 99 || nextMorale !== p.morale) {
      updatedPlayers[p.id] = {
        ...p,
        fitness: Math.min(100, p.fitness + baseRecovery),
        morale: nextMorale,
      };
    }
  }
  working = { ...working, players: updatedPlayers };

  // Weekly Club Finances + Hometown Symbiotic Loop
  const userClub = working.clubs[working.userClubId];
  const squad = Object.values(working.players).filter(
    (p) => p.clubId === userClub.id && isSeniorSquadPlayer(p),
  );
  const wageBreakdown = computeClubEffectiveWeeklyWages(userClub.id, working.players);
  const weeklyWages = wageBreakdown.totalWeeklyWages;
  const youthCost = computeClubYouthWeeklyCost(userClub, working.players);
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
  const loanWageNote =
    wageBreakdown.loanedInCount > 0 || wageBreakdown.loanedOutCount > 0
      ? ` (${wageBreakdown.loanedInCount} emp. receb., ${wageBreakdown.loanedOutCount} emp. ced.)`
      : '';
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
      description: `Folha do elenco (${squad.length})${loanWageNote} + comissão técnica`,
      amount: -(weeklyWages + staffWages),
    },
  );
  const captureCost = computeClubCaptureWeeklyCost(userClub);
  if (youthCost.totalWeeklyCost > 0) {
    newFinances.unshift({
      id: `fin_youth_s${working.season}_r${working.currentRound}`,
      round: working.currentRound,
      season: working.season,
      category: 'Base & Formação',
      description: `Categorias de Base (${youthCost.activeCategoryCount} cat. · ${youthCost.totalYouthPlayers} atletas · Nível ${userClub.facilities.youth}/5)`,
      amount: -youthCost.totalWeeklyCost,
    });
  }
  if (captureCost.totalWeeklyCost > 0) {
    newFinances.unshift({
      id: `fin_capture_s${working.season}_r${working.currentRound}`,
      round: working.currentRound,
      season: working.season,
      category: 'Base & Formação',
      description: `Rede de Captação (${captureCost.activePartnershipsCount} parceiros · ${captureCost.hiredScoutsCount} captadores)`,
      amount: -captureCost.totalWeeklyCost,
    });
  }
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
    ticketIncome +
    userClub.tvRightsWeekly +
    userClub.sponsorWeekly -
    weeklyWages -
    staffWages -
    youthCost.totalWeeklyCost -
    captureCost.totalWeeklyCost -
    scoutWages;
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

  // Global Scout Missions Progress (structured missions run in advanceScoutingMissionsRound;
  // scouts without an active structured mission preserve their existing regional sweep)
  const busyMissionScoutIds = new Set(
    (working.scoutingMissions ?? [])
      .filter((m) => m.status === 'ativa')
      .map((m) => m.scoutId),
  );
  let nextReports = [...working.scoutReports];
  const nextScouts = working.scouts.map((scout) => {
    if (!scout.hired || !scout.assignedRegion || busyMissionScoutIds.has(scout.id)) return scout;
    const gain = 28 + scout.adaptability * 1.4;
    let nextProg = scout.missionProgress + gain;

    if (nextProg >= 100) {
      nextProg -= 100;
      const regionCandidates = Object.values(working.players).filter(
        (p) =>
          isPlayerActive(p) &&
          !isUnattachedYouth(p) &&
          (isSeniorSquadPlayer(p) || p.age >= 17) &&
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
        const updatedReport = prevReport
          ? deepenExistingScoutReport(prevReport, target, scout, working.currentRound)
          : buildScoutReport({
              player: target,
              scout,
              round: working.currentRound,
            });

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

  // Individual Observer Progressive Reports
  const nextObserverReports = { ...(working.observerReports || {}) };
  const activeObservedIds = (working.observedPlayerIds || []).filter((pid) => {
    const p = working.players[pid];
    return Boolean(p && isPlayerActive(p) && p.clubId !== working.userClubId);
  });
  const chiefScout = working.owner.staff.find((s) => s.role === 'Chefe de Olheiros');
  const observerName = chiefScout
    ? `Observação · Equipe ${chiefScout.name.split(' ')[0]}`
    : 'Celso Alencar (Observador)';
  const observerQuality = chiefScout
    ? clamp(Math.round(chiefScout.rating / 5), 10, 19)
    : 13;
  for (const pid of activeObservedIds) {
    const target = working.players[pid];
    if (!target) continue;
    nextObserverReports[pid] = createOrAdvanceObserverReport({
      player: target,
      existing: nextObserverReports[pid],
      round: working.currentRound,
      observerName,
      analyticsLevel: updatedClub.facilities.analytics,
      observerQuality,
    });
  }

  const nextRound = working.currentRound + 1;

  const afterTickBeforeMissions: GameState = {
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
    observerReports: nextObserverReports,
    observedPlayerIds: activeObservedIds,
    finances: newFinances.slice(0, 90),
  };

  // Advance structured observation missions on the calendar round
  const afterTick = advanceScoutingMissionsRound({
    ...afterTickBeforeMissions,
    currentRound: working.currentRound,
  });
  afterTick.currentRound = nextRound;

  // Continuous Etapa 3 Regional Capture + Etapa 4 Individual Youth Development cycle (user & AI clubs)
  const afterCapture = advanceYouthDevelopmentRound(advanceRegionalCaptureRound(afterTick));

  // Etapa 2: Evaluate role promises & conditional contract/transfer bonuses on the completed round
  const afterNegotiations = processRoundNegotiationConsequences(afterCapture, working.currentRound);

  // Etapa 3: Track loan stats, trigger buy obligations, and resolve option deadlines
  const afterLoans = processRoundLoanUpdates(afterNegotiations, working.currentRound);

  // Refresh President's Desk executive proposals if low
  if (afterLoans.proposals.length < 2 && nextRound <= afterLoans.totalRounds) {
    const fresh = generateRoundProposals(afterLoans);
    const existingTypes = new Set(afterLoans.proposals.map((p) => p.type));
    const toAdd = fresh.filter((p) => !existingTypes.has(p.type)).slice(0, 2 - afterLoans.proposals.length);
    afterLoans.proposals = [...afterLoans.proposals, ...toAdd];
  }

  // Daily Sports Press: generate round match report, transfer buzz, and board pulse
  const roundNews = generateRoundNewsArticles(afterLoans, working.currentRound);
  afterLoans.newsFeed = prependNewsArticles(afterLoans.newsFeed, roundNews);

  return afterLoans;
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

export function startNextSeason(state: GameState): GameState {
  const userClub = state.clubs[state.userClubId];
  const userLeagueAward = computeSeasonAwards(state, userClub.leagueId);
  const championClubIds = new Set<string>();
  for (const lg of state.leagues) {
    const table = sortLeagueStandings(state.standings[lg.id] || {});
    if (table[0]?.clubId) championClubIds.add(table[0].clubId);
  }
  for (const cup of state.cups) {
    if (cup.championClubId) championClubIds.add(cup.championClubId);
  }

  const leagueRank =
    sortLeagueStandings(state.standings[userClub.leagueId] || {}).findIndex(
      (s) => s.clubId === userClub.id,
    ) + 1;

  const leagueObj = state.leagues.find((l) => l.id === userClub.leagueId)!;
  const prizeMoney = Math.round(
    leagueObj.prizePoolFirst * Math.max(0.18, 1 - (leagueRank - 1) * 0.08),
  );

  const nextSeasonNum = state.season + 1;
  const worldSeed = state.worldSeed ?? DEFAULT_WORLD_SEED;

  // Phase A: Youth Academy annual development, age-bracket transitions, and AI club academy decisions
  const youthPre = runAnnualYouthDevelopmentAndAI({
    finishedSeason: state.season,
    nextSeason: nextSeasonNum,
    worldSeed,
    userClubId: state.userClubId,
    leagues: state.leagues,
    clubs: state.clubs,
    players: state.players,
  });

  // Steps 1-7 of annual world population cycle (senior universe):
  // archive history -> evolve/regress -> age -> retirements -> generate & replenish -> revalue -> rebuild lineups
  const popCycle = runAnnualWorldPopulationCycle({
    finishedSeason: state.season,
    nextSeason: nextSeasonNum,
    worldSeed,
    populationSequence: state.populationSequence ?? 1,
    userClubId: state.userClubId,
    leagues: state.leagues,
    clubs: youthPre.clubs,
    players: youthPre.players,
    scoutReports: state.scoutReports,
    observedPlayerIds: state.observedPlayerIds || [],
    observerReports: state.observerReports || {},
  });

  // Phase B: Annual youth intakes for all clubs (respecting capacity and reusing worldPopulationEngine)
  const youthPost = replenishAnnualYouthIntakes({
    nextSeason: nextSeasonNum,
    worldSeed,
    populationSequence: popCycle.populationSequence,
    userClubId: state.userClubId,
    leagues: state.leagues,
    clubs: popCycle.clubs,
    players: popCycle.players,
  });

  const nextPlayers = youthPost.players;

  // Apply Brazilian Pyramid Promotion & Relegation (Top 3 up, Bottom 3 down)
  const nextClubs: Record<string, Club> = { ...youthPost.clubs };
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
    scoutReports: popCycle.scoutReports,
    scoutingMissions: (state.scoutingMissions ?? []).map((m) => ({
      ...m,
      results: m.results.filter((c) => isPlayerActive(nextPlayers[c.playerId])),
    })),
    observedPlayerIds: popCycle.observedPlayerIds,
    observerReports: popCycle.observerReports,
    owner: nextOwner,
    trophyCabinet: nextTrophies,
    awardsHistory: [...state.awardsHistory, userLeagueAward],
    finances: newFinances.slice(0, 90),
    proposals: [],
    worldSeed,
    populationSequence: youthPost.populationSequence,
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
  const maintained = runAnnualCaptureMaintenance(nextState);
  const relegatedClubIds = new Set(movedDown.map((m) => m.id));
  const afterLoans = processSeasonEndLoans(maintained, {
    finishedSeason: state.season,
    nextSeason: nextSeasonNum,
    relegatedClubIds,
  });
  const afterEcosystem = runAnnualFootballEcosystemCycle({
    state: afterLoans,
    finishedSeason: state.season,
    nextSeason: nextSeasonNum,
    championClubIds,
    finishedAwards: [userLeagueAward],
  });
  return processAnnualNegotiationCommitments(afterEcosystem, {
    finishedSeason: state.season,
    nextSeason: nextSeasonNum,
    userWonLeague: leagueRank === 1,
    userPromoted,
  });
}

export function evaluateTransferOffer(
  player: Player,
  sellingClub: Club | null,
  buyingClub: Club,
  offerFee: number,
  offeredWage: number,
): { accepted: boolean; reason: string; counterFee?: number } {
  if (!isPlayerActive(player)) {
    return {
      accepted: false,
      reason: `${player.name} já encerrou a carreira e não pode ser contratado.`,
    };
  }
  if (player.activeLoan) {
    return {
      accepted: false,
      reason: `${player.name} está atualmente emprestado (${player.activeLoan.originClubName} → ${player.activeLoan.loanClubName}) até o fim da Temporada ${player.activeLoan.endSeason}.`,
    };
  }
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
  if (!player || !isPlayerActive(player) || player.activeLoan) return state;
  const buyingClub = state.clubs[state.userClubId];
  if (player.clubId === buyingClub.id) return state;
  const sellingClub = player.clubId ? state.clubs[player.clubId] || null : null;

  const ecoRes = applyPermanentTransferWithEcosystem({
    state,
    playerId,
    buyingClubId: buyingClub.id,
    fee,
    newWage,
    contractYears,
    rebuildSellerLineup: Boolean(sellingClub),
    addToBuyerBenchIfRoom: true,
  });

  const movedPlayer = ecoRes.state.players[playerId];
  const updatedPlayer: Player = {
    ...movedPlayer,
    morale: 88,
  };

  const transferArticle = createTransferNewsArticle(
    state,
    'buy',
    updatedPlayer,
    sellingClub,
    fee,
  );

  return {
    ...ecoRes.state,
    players: {
      ...ecoRes.state.players,
      [playerId]: updatedPlayer,
    },
    newsFeed: prependNewsArticles(ecoRes.state.newsFeed, [transferArticle]),
  };
}

export function sellUserPlayer(state: GameState, playerId: string): GameState {
  const player = state.players[playerId];
  const userClub = state.clubs[state.userClubId];
  if (!player || !isPlayerActive(player) || player.activeLoan || player.clubId !== userClub.id) {
    return state;
  }

  const userSquad = Object.values(state.players).filter(
    (p) => p.clubId === userClub.id && isSeniorSquadPlayer(p),
  );
  if (userSquad.length <= 13) return state;

  const saleFee = Math.round(player.marketValue * 0.95);
  const otherClubs = Object.values(state.clubs).filter((c) => c.id !== userClub.id);
  const affordableBuyers = otherClubs
    .filter((c) => c.transferBudget >= saleFee && c.balance >= saleFee)
    .sort((a, b) => b.reputation - a.reputation);
  const candidatePool =
    affordableBuyers.length > 0
      ? affordableBuyers
      : [...otherClubs].sort((a, b) => b.transferBudget - a.transferBudget);
  const buyer =
    candidatePool[Math.floor(Math.random() * Math.min(8, candidatePool.length))] || otherClubs[0];

  const ecoRes = applyPermanentTransferWithEcosystem({
    state,
    playerId,
    buyingClubId: buyer.id,
    fee: saleFee,
    rebuildSellerLineup: true,
    fullUserSellerBudget: true,
  });
  const movedPlayer = ecoRes.state.players[playerId];

  const saleArticle = createTransferNewsArticle(
    state,
    'sell',
    movedPlayer,
    buyer,
    saleFee,
  );

  const settledState = settleSellOnClauseOnSale(ecoRes.state, playerId, saleFee);

  return {
    ...settledState,
    newsFeed: prependNewsArticles(settledState.newsFeed, [saleArticle]),
  };
}

export function toggleObservePlayer(
  state: GameState,
  playerId: string,
): { state: GameState; message: string; active: boolean } {
  const player = state.players[playerId];
  const userClub = state.clubs[state.userClubId];
  if (!player || !isPlayerActive(player)) {
    return {
      state,
      message: 'Jogadores aposentados não podem ser colocados em observação.',
      active: false,
    };
  }
  if (player.clubId === userClub.id) {
    return {
      state,
      message: 'Apenas atletas de fora do elenco precisam de observação individual.',
      active: false,
    };
  }

  const currentObserved = state.observedPlayerIds || [];
  if (currentObserved.includes(playerId)) {
    return {
      state: {
        ...state,
        observedPlayerIds: currentObserved.filter((id) => id !== playerId),
      },
      message: `Observador liberado do acompanhamento de ${player.name}.`,
      active: false,
    };
  }

  if (currentObserved.length >= MAX_SIMULTANEOUS_OBSERVATIONS) {
    return {
      state,
      message: `Limite de ${MAX_SIMULTANEOUS_OBSERVATIONS} alvos simultâneos em observação individual atingido.`,
      active: false,
    };
  }

  const chiefScout = state.owner.staff.find((s) => s.role === 'Chefe de Olheiros');
  const observerName = chiefScout
    ? `Observação · Equipe ${chiefScout.name.split(' ')[0]}`
    : 'Celso Alencar (Observador)';
  const observerQuality = chiefScout
    ? clamp(Math.round(chiefScout.rating / 5), 10, 19)
    : 13;

  const existing = state.observerReports?.[playerId];
  const initialObs =
    existing ??
    createOrAdvanceObserverReport({
      player,
      round: state.currentRound,
      observerName,
      analyticsLevel: userClub.facilities.analytics,
      observerQuality,
    });

  return {
    state: {
      ...state,
      observedPlayerIds: [...currentObserved, playerId],
      observerReports: {
        ...(state.observerReports || {}),
        [playerId]: initialObs,
      },
    },
    message: `Observador designado para acompanhar ${player.name}. Relatório inicial disponível.`,
    active: true,
  };
}

/**
 * Starts individual observation for a candidate discovered inside a ScoutingMission
 * without mixing general missions with individual tracking.
 */
export function deepenMissionCandidateObservation(
  state: GameState,
  playerId: string,
  sourceMissionId?: string,
): { state: GameState; ok: boolean; message: string } {
  const player = state.players[playerId];
  const userClub = state.clubs[state.userClubId];
  if (!player || !isPlayerActive(player) || player.clubId === userClub.id) {
    return {
      state,
      ok: false,
      message: 'Este jogador não está disponível para observação individual.',
    };
  }

  const currentObserved = state.observedPlayerIds || [];
  if (currentObserved.includes(playerId)) {
    return {
      state,
      ok: true,
      message: `${player.name} já está em acompanhamento individual na aba Observador.`,
    };
  }
  if (currentObserved.length >= MAX_SIMULTANEOUS_OBSERVATIONS) {
    return {
      state,
      ok: false,
      message: `Limite de ${MAX_SIMULTANEOUS_OBSERVATIONS} alvos simultâneos em observação individual atingido. Libere uma vaga na aba Observador.`,
    };
  }

  const sourceMission = sourceMissionId
    ? (state.scoutingMissions ?? []).find((m) => m.id === sourceMissionId)
    : undefined;
  const chiefScout = state.owner.staff.find((s) => s.role === 'Chefe de Olheiros');
  const observerName = sourceMission
    ? `${sourceMission.scoutName} (Acompanhamento)`
    : chiefScout
      ? `Observação · Equipe ${chiefScout.name.split(' ')[0]}`
      : 'Celso Alencar (Observador)';
  const observerQuality =
    sourceMission?.scoutQuality ??
    (chiefScout ? clamp(Math.round(chiefScout.rating / 5), 10, 19) : 13);

  const existing = state.observerReports?.[playerId];
  const report =
    existing ??
    createOrAdvanceObserverReport({
      player,
      round: state.currentRound,
      observerName,
      analyticsLevel: userClub.facilities.analytics,
      observerQuality,
      sourceMissionId,
    });

  return {
    state: {
      ...state,
      observedPlayerIds: [...currentObserved, playerId],
      observerReports: {
        ...(state.observerReports || {}),
        [playerId]: report,
      },
    },
    ok: true,
    message: `${player.name} encaminhado para Observação Individual. Avance rodadas para aprofundar o dossiê.`,
  };
}

export function requestScoutReportForPlayer(
  state: GameState,
  playerId: string,
): { state: GameState; message: string } {
  const player = state.players[playerId];
  const userClub = state.clubs[state.userClubId];
  const cost = 60_000;
  if (!player || !isPlayerActive(player)) {
    return { state, message: 'Jogador aposentado não pode receber relatório de contratação.' };
  }
  if (player.clubId === userClub.id) {
    return { state, message: 'Jogador já pertence ao seu elenco.' };
  }
  if (userClub.balance < cost) {
    return { state, message: 'Saldo insuficiente para deslocar um olheiro (R$ 60 mil).' };
  }

  const hiredScouts = state.scouts.filter((s) => s.hired);
  const matchingScout =
    hiredScouts.find((s) => s.specialtyRegion === player.region) ??
    hiredScouts[0] ??
    state.scouts[0];

  const existing = state.scoutReports.find((r) => r.playerId === playerId);
  const report = existing
    ? deepenExistingScoutReport(existing, player, matchingScout, state.currentRound)
    : buildScoutReport({
        player,
        scout: matchingScout,
        round: state.currentRound,
      });

  return {
    state: {
      ...state,
      clubs: {
        ...state.clubs,
        [userClub.id]: {
          ...userClub,
          balance: userClub.balance - cost,
        },
      },
      scoutReports: [
        report,
        ...state.scoutReports.filter((r) => r.playerId !== playerId),
      ],
      finances: [
        {
          id: `fin_scout_req_${playerId}_${Date.now()}`,
          round: state.currentRound,
          season: state.season,
          category: 'Olheiros' as const,
          description: `Relatório de olheiro: ${player.name} (${matchingScout.name})`,
          amount: -cost,
        },
        ...state.finances,
      ].slice(0, 90),
    },
    message: existing
      ? `Relatório de ${player.name} atualizado por ${matchingScout.name} (${report.knowledge}% de leitura).`
      : `${matchingScout.name} enviou o primeiro relatório de ${player.name}.`,
  };
}

