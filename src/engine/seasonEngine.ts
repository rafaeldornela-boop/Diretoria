import {
  Club,
  CupTournament,
  CustomClubOptions,
  FinancialRecord,
  Fixture,
  GameState,
  Player,
  ScoutReport,
} from '../types/game';
import { formatMoney } from '../utils/format';
import { generateWorldDatabase } from '../data/worldDatabase';
import type { PreMatchMedicalAdvisory } from '../types/coachDecision';
import {
  buildPreMatchMedicalAdvisoriesForSquad,
  extractRecentMatchMinutesFromLastReport,
  rotateClubMatchdayLineupForRtp,
  selectDelegatedCoachLineup,
} from './coachLineupEngine';
import { extractRecentLoadExposureFromFixtures } from './physicalLoadEngine';
import { countPostClearanceAppearancesFromFixtures } from './returnToPlayEngine';
import {
  MatchSimulationContext,
  MatchSimulationOutput,
  simulateMatch,
} from './matchSimulationEngine';
import { generatePostMatchReactions } from './matchReportNarrative';
import {
  createInitialTownAndOwner,
  generateRoundProposals,
} from './hometownEngine';
import { createInitialConversations } from './presidentConversationEngine';
import {
  createInitialNewsFeed,
  generateRoundNewsArticles,
  prependNewsArticles,
} from './newsEngine';
import { advancePressRepercussionsRound } from './pressRepercussionEngine';
import {
  advanceScoutingMissionsRound,
  buildScoutReport,
  createOrAdvanceObserverReport,
  deepenExistingScoutReport,
} from './scoutingEngine';
import {
  applyCoachOpponentPreparationToTactics,
  persistOpponentIntel,
  prepareNextMatchOpponentIntel,
} from './opponentScoutingEngine';
import {
  advanceLivingUniverseRound,
  finalizeLivingUniverseSeasonRollover,
  syncLivingUniverseRivalriesForRound,
} from './livingUniverseEngine';
import { createMatchRng, deriveMatchSeed } from './matchSeed';
import { clamp } from './deterministicRng';
import {
  advancePlayerInjuryRecovery,
  advanceProTrainingInjuriesRound,
  computeBetweenRoundsFitnessRecovery,
  type MedicalStaffSupport,
  resolveClubMedicalSupport,
} from './injuryEngine';
import {
  DEFAULT_WORLD_SEED,
  deriveCareerWorldSeed,
  ensureMinimumProfessionalSquads,
  isUnattachedYouth,
  runAnnualWorldPopulationCycle,
} from './worldPopulationEngine';
import {
  isPlayerActive,
  isSeniorSquadPlayer,
  isYouthAcademyPlayer,
} from './playerEligibility';
import {
  getYouthInfrastructureSpec,
  initializeWorldYouthAcademies,
  replenishAnnualYouthIntakes,
  runAnnualYouthDevelopmentAndAI,
} from './youthAcademyEngine';
import {
  advanceRegionalCaptureRound,
  initializeWorldCaptureNetworks,
  runAnnualCaptureMaintenance,
} from './regionalCaptureEngine';
import { advanceYouthDevelopmentRound } from './youthDevelopmentEngine';
import {
  initializeFootballEcosystem,
  runAnnualFootballEcosystemCycle,
} from './footballEcosystemEngine';
import {
  createInitialNegotiationState,
  processAnnualNegotiationCommitments,
  processRoundNegotiationConsequences,
} from './negotiationEngine';
import {
  processRoundLoanUpdates,
  processSeasonEndLoans,
} from './loanEngine';
import {
  advanceBehavioralRound,
  advanceBehavioralSeason,
  computeMatchBehavioralModifiers,
  initializeBehavioralSystem,
} from './playerBehaviorEngine';
import {
  advanceAutonomousMarketRound,
  advanceAutonomousMarketSeason,
  initializeAutonomousMarketState,
} from './autonomousMarketEngine';
import { migrateClubPresidentState } from '../ai/presidentAI';
import { migratePlayerAIDialoguesState } from '../ai/playerAI';
import { migrateStaffAIState } from '../ai/staffAI';
import { migratePressAIState } from '../ai/pressAI';
import { expireStaleProposals, migrateGovernanceState } from './governanceEngine';
import {
  advanceStrategicProjectsRound,
  ensureFinancialGovernanceFields,
} from './financialGovernanceEngine';
import {
  ensureStaffMarketState,
  generateProceduralScouts,
  refreshStaffMarket,
} from './staffMarketEngine';
import {
  buildCoachMatchProfile,
  buildDeterministicOpponentCoach,
} from './coachDecisionInfrastructure';
import {
  advanceCupBracketsAfterRound,
  buildInitialCupBrackets,
  computeSeasonAwards,
  createInitialStandings,
  generateLeagueSchedule,
  LEAGUE_CALENDAR_ROUNDS,
  settleEndOfSeasonLeaguePrizes,
  sortLeagueStandings,
  TOTAL_SEASON_ROUNDS,
} from './seasonCompetitions';
import {
  applyMatchResultCore,
  applyMatchResultToState,
  type RoundApplyBuffers,
  simulateMatchInstant,
} from './matchResultApplication';
import {
  evaluateTransferOffer,
  executeTransfer,
  sellUserPlayer,
} from './seasonTransferActions';
import {
  deepenMissionCandidateObservation,
  requestScoutReportForPlayer,
  toggleObservePlayer,
} from './seasonScoutingActions';
import {
  applyAnnualClubEconomicSettlement,
  applyWeeklyClubFinancesAndTownLoop,
  computeAllClubsFinancialSnapshots,
} from './seasonRoundFinances';

// Re-export cohesive domain APIs to preserve full backward compatibility for all consumers.
export {
  computeSeasonAwards,
  createInitialStandings,
  generateLeagueSchedule,
  LEAGUE_CALENDAR_ROUNDS,
  sortLeagueStandings,
  TOTAL_SEASON_ROUNDS,
};
export { applyMatchResultToState, simulateMatchInstant };
export { evaluateTransferOffer, executeTransfer, sellUserPlayer };
export {
  deepenMissionCandidateObservation,
  requestScoutReportForPlayer,
  toggleObservePlayer,
};

export interface CreateNewGameOptions {
  worldSeed?: number;
  ownerName?: string;
}

export function createNewGameState(
  userClubId = 'flamengo',
  customClub?: CustomClubOptions,
  options?: CreateNewGameOptions,
): GameState {
  const { leagues, clubs: rawClubs, players: rawPlayers } = generateWorldDatabase(customClub);
  const targetClubId = customClub ? 'hometown_fc' : userClubId;
  const worldSeed =
    options?.worldSeed ??
    deriveCareerWorldSeed(
      targetClubId,
      customClub ? `${customClub.clubName}_${customClub.cityName}` : undefined,
    );
  const resolvedOwnerName = customClub?.ownerName ?? options?.ownerName;
  const scouts = generateProceduralScouts(worldSeed, resolvedOwnerName ? [resolvedOwnerName] : []);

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

  const { town, owner } = createInitialTownAndOwner(userClub, resolvedOwnerName, worldSeed);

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
  return ensureStaffMarketState(
    ensureFinancialGovernanceFields(
      migrateGovernanceState(
        migratePressAIState(
          migrateStaffAIState(
            migratePlayerAIDialoguesState(
              migrateClubPresidentState(
                initializeAutonomousMarketState(
                  initializeBehavioralSystem(initializeFootballEcosystem(baseState)),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

export function advanceRoundAndSimulateOthers(
  state: GameState,
  userMatchFixtureId?: string,
  userMatchResult?: Omit<MatchSimulationOutput, 'seed'> & { seed?: number },
): GameState {
  let working = state;

  // Hometown FC feature: If Owner delegated lineup to Head Coach, pick XI with preventive medical advisory.
  // Also retain frozen pre-match advisories for the user club so match substitutions reuse them without recalculation.
  let userPreMatchMedicalAdvisories: Record<string, PreMatchMedicalAdvisory> | undefined;
  const userClubForPrep = working.clubs[working.userClubId];
  const userStaffList = working.owner.staff || [];
  const userFitnessCoach =
    userStaffList.find(
      (e) => e.role === 'Preparador Físico' || e.id === 'staff_fitness',
    ) || null;
  const userDoctor =
    userStaffList.find(
      (e) => e.role === 'Médico do Clube' || e.id === 'staff_doctor',
    ) || null;
  const userPhysio =
    userStaffList.find(
      (e) => e.role === 'Fisioterapeuta' || e.id === 'staff_physio',
    ) || null;
  const userHealthParkLevel = working.town?.projects?.healthPark ?? 0;
  const userRecentMinutesSource = extractRecentMatchMinutesFromLastReport(working);

  if (working.owner.delegateLineupToCoach && !userMatchFixtureId) {
    const uSquad = Object.values(working.players).filter(
      (p) => p.clubId === userClubForPrep.id && isSeniorSquadPlayer(p),
    );
    const formation = working.owner.coach.preferredFormation;
    const upcomingUserFixture = working.fixtures.find(
      (f) =>
        f.round === working.currentRound &&
        !f.played &&
        (f.homeClubId === working.userClubId || f.awayClubId === working.userClubId),
    );
    const isKnockout = Boolean(upcomingUserFixture?.isKnockout);
    let isHighStakes = isKnockout;
    if (!isHighStakes && upcomingUserFixture?.leagueId) {
      const leagueTable = working.standings[upcomingUserFixture.leagueId];
      if (leagueTable) {
        const sorted = sortLeagueStandings(leagueTable);
        const rankIdx = sorted.findIndex((entry) => entry.clubId === working.userClubId);
        if (rankIdx >= 0 && sorted.length > 4) {
          isHighStakes = rankIdx < 4 || rankIdx >= sorted.length - 3;
        }
      }
    }
    const userRecentExposure = extractRecentLoadExposureFromFixtures(
      working.fixtures,
      userClubForPrep.id,
      working.season,
      working.currentRound,
      { lookbackRounds: 5, includeCurrentRound: false },
    );
    const postClearanceAppsById: Record<string, number> = {};
    for (const p of uSquad) {
      if (Array.isArray(p.injuryHistory) && p.injuryHistory.length > 0) {
        postClearanceAppsById[p.id] = countPostClearanceAppearancesFromFixtures(
          working.fixtures,
          userClubForPrep.id,
          p,
          working.season,
          working.currentRound,
        );
      }
    }
    const { starterIds, benchIds, preMatchMedicalAdvisoriesByPlayerId } = selectDelegatedCoachLineup({
      squadPlayers: uSquad,
      formation,
      clubId: userClubForPrep.id,
      season: working.season,
      round: working.currentRound,
      coach: working.owner.coach,
      trainingLevel: userClubForPrep.facilities?.training ?? 2,
      healthParkLevel: userHealthParkLevel,
      fitnessCoach: userFitnessCoach,
      doctor: userDoctor,
      physio: userPhysio,
      recentMinutesSource: userRecentMinutesSource,
      recentExposureByPlayerId: userRecentExposure.byPlayerId,
      postClearanceAppearancesByPlayerId: postClearanceAppsById,
      isKnockout,
      isHighStakes,
      worldSeed: working.worldSeed ?? DEFAULT_WORLD_SEED,
    });
    userPreMatchMedicalAdvisories = preMatchMedicalAdvisoriesByPlayerId;
    working = {
      ...working,
      clubs: {
        ...working.clubs,
        [userClubForPrep.id]: {
          ...userClubForPrep,
          tactics: {
            ...userClubForPrep.tactics,
            formation,
            starterIds,
            benchIds,
          },
        },
      },
    };
  } else if (!userMatchFixtureId) {
    // Manual lineup: NEVER alter starterIds/benchIds, only compute frozen read-only advisories once for match substitutions
    const selectedIds = new Set<string>([
      ...(userClubForPrep.tactics.starterIds || []),
      ...(userClubForPrep.tactics.benchIds || []),
    ]);
    const matchdayPlayers = Object.values(working.players).filter(
      (p) => p.clubId === userClubForPrep.id && selectedIds.has(p.id),
    );
    if (matchdayPlayers.length > 0) {
      const postClearanceAppsById: Record<string, number> = {};
      for (const p of matchdayPlayers) {
        if (Array.isArray(p.injuryHistory) && p.injuryHistory.length > 0) {
          postClearanceAppsById[p.id] = countPostClearanceAppearancesFromFixtures(
            working.fixtures,
            userClubForPrep.id,
            p,
            working.season,
            working.currentRound,
          );
        }
      }
      userPreMatchMedicalAdvisories = buildPreMatchMedicalAdvisoriesForSquad({
        players: matchdayPlayers,
        clubId: userClubForPrep.id,
        season: working.season,
        round: working.currentRound,
        coach: working.owner.coach,
        trainingLevel: userClubForPrep.facilities?.training ?? 2,
        healthParkLevel: userHealthParkLevel,
        fitnessCoach: userFitnessCoach,
        doctor: userDoctor,
        physio: userPhysio,
        recentMatchMinutesByPlayerId: userRecentMinutesSource.minutesByPlayerId,
        postClearanceAppearancesByPlayerId: postClearanceAppsById,
        worldSeed: working.worldSeed ?? DEFAULT_WORLD_SEED,
      });
    }
  }

  // Capture pre-match season minutes to compute strictly current-round exposure
  const minutesBeforeMatches = new Map<string, number>();
  for (const pid in working.players) {
    const p = working.players[pid];
    if (isPlayerActive(p) && !isYouthAcademyPlayer(p)) {
      minutesBeforeMatches.set(pid, p.seasonStats.minutes);
    }
  }

  if (userMatchFixtureId && userMatchResult) {
    working = applyMatchResultToState(working, userMatchFixtureId, userMatchResult);
  }

  // Precompute league rank lookup for competitive context in simulation
  const rankByLeague: Record<string, { ranks: Record<string, number>; size: number }> = {};
  for (const [lgId, tableObj] of Object.entries(working.standings)) {
    const sorted = sortLeagueStandings(tableObj);
    const ranks: Record<string, number> = {};
    sorted.forEach((entry, idx) => {
      ranks[entry.clubId] = idx + 1;
    });
    rankByLeague[lgId] = { ranks, size: sorted.length };
  }
  const leagueNameMap = new Map(working.leagues.map((l) => [l.id, l.name]));

  // Simulate all remaining unplayed fixtures for currentRound through the unified engine
  const roundFixtures = working.fixtures.filter(
    (f) => f.round === working.currentRound && !f.played,
  );
  const worldSeed = working.worldSeed ?? DEFAULT_WORLD_SEED;
  const aiPreMatchAdvisoriesCache = new Map<string, Record<string, PreMatchMedicalAdvisory>>();
  const getAIClubPreMatchAdvisories = (
    clubId: string,
    aiCoach: ReturnType<typeof buildDeterministicOpponentCoach>,
  ): Record<string, PreMatchMedicalAdvisory> | undefined => {
    const cached = aiPreMatchAdvisoriesCache.get(clubId);
    if (cached) return cached;
    const club = working.clubs[clubId];
    if (!club) return undefined;

    const support = resolveClubMedicalSupport(working, clubId);
    const matchdayIds = new Set<string>([
      ...(club.tactics.starterIds || []),
      ...(club.tactics.benchIds || []),
    ]);
    const candidates: Player[] = [];
    for (const pid of matchdayIds) {
      const p = working.players[pid];
      if (!p || p.clubId !== clubId || !isSeniorSquadPlayer(p)) continue;
      if (
        p.activeInjury != null ||
        (Array.isArray(p.injuryHistory) && p.injuryHistory.length > 0) ||
        p.fitness < 82
      ) {
        candidates.push(p);
      }
    }
    if (candidates.length === 0) {
      const empty: Record<string, PreMatchMedicalAdvisory> = {};
      aiPreMatchAdvisoriesCache.set(clubId, empty);
      return empty;
    }

    const postClearanceAppsById: Record<string, number> = {};
    for (const p of candidates) {
      if (Array.isArray(p.injuryHistory) && p.injuryHistory.length > 0) {
        postClearanceAppsById[p.id] = countPostClearanceAppearancesFromFixtures(
          working.fixtures,
          clubId,
          p,
          working.season,
          working.currentRound,
        );
      }
    }

    const advisories = buildPreMatchMedicalAdvisoriesForSquad({
      players: candidates,
      clubId,
      season: working.season,
      round: working.currentRound,
      coach: aiCoach,
      trainingLevel: support.trainingLevel,
      healthParkLevel: support.healthParkLevel,
      fitnessCoach:
        support.fitnessCoachRating !== null
          ? {
              name: 'Preparador Físico (suporte implícito IA)',
              rating: support.fitnessCoachRating,
              trust: 60,
              specialty: 'Condicionamento',
            }
          : null,
      doctor:
        support.doctorRating !== null
          ? {
              name: 'Médico do Clube (suporte implícito IA)',
              rating: support.doctorRating,
              trust: 60,
              specialty: 'Medicina esportiva',
            }
          : null,
      physio:
        support.physioRating !== null
          ? {
              name: 'Fisioterapeuta (suporte implícito IA)',
              rating: support.physioRating,
              trust: 60,
              specialty: 'Fisioterapia',
            }
          : null,
      postClearanceAppearancesByPlayerId: postClearanceAppsById,
      worldSeed,
    });
    aiPreMatchAdvisoriesCache.set(clubId, advisories);
    return advisories;
  };

  // Prepare single-pass round buffers & senior-squad ID index to avoid O(F*P) clones/scans
  const roundBuffers: RoundApplyBuffers = {
    players: { ...working.players },
    fixtures: working.fixtures.slice(),
    fixtureIndexById: new Map(working.fixtures.map((f, idx) => [f.id, idx])),
    standings: { ...working.standings },
    clonedLeagues: new Set<string>(),
  };
  const seniorIdsByClub = new Map<string, string[]>();
  for (const pid in roundBuffers.players) {
    const p = roundBuffers.players[pid];
    if (!p.clubId || !isSeniorSquadPlayer(p)) continue;
    let ids = seniorIdsByClub.get(p.clubId);
    if (!ids) {
      ids = [];
      seniorIdsByClub.set(p.clubId, ids);
    }
    ids.push(pid);
  }
  const resolveClubSeniorSquad = (clubId: string): Player[] => {
    const ids = seniorIdsByClub.get(clubId);
    if (!ids) return [];
    const list: Player[] = [];
    for (const id of ids) {
      const p = roundBuffers.players[id];
      if (p && p.clubId === clubId && isSeniorSquadPlayer(p)) list.push(p);
    }
    return list;
  };

  for (const fx of roundFixtures) {
    const isUserFx = fx.homeClubId === working.userClubId || fx.awayClubId === working.userClubId;
    const lgMeta = rankByLeague[fx.leagueId];
    const homeIsUser = fx.homeClubId === working.userClubId;
    const awayIsUser = fx.awayClubId === working.userClubId;
    const rawHomeCoach = homeIsUser
      ? working.owner.coach
      : buildDeterministicOpponentCoach(working.clubs[fx.homeClubId], working.season, worldSeed);
    const rawAwayCoach = awayIsUser
      ? working.owner.coach
      : buildDeterministicOpponentCoach(working.clubs[fx.awayClubId], working.season, worldSeed);
    const homeCoach = buildCoachMatchProfile(rawHomeCoach, {
      clubId: fx.homeClubId,
      side: 'home',
      season: working.season,
      isUserClub: homeIsUser,
    });
    const awayCoach = buildCoachMatchProfile(rawAwayCoach, {
      clubId: fx.awayClubId,
      side: 'away',
      season: working.season,
      isUserClub: awayIsUser,
    });
    const homePreMatchMedicalAdvisories = homeIsUser
      ? userPreMatchMedicalAdvisories
      : getAIClubPreMatchAdvisories(fx.homeClubId, rawHomeCoach);
    const awayPreMatchMedicalAdvisories = awayIsUser
      ? userPreMatchMedicalAdvisories
      : getAIClubPreMatchAdvisories(fx.awayClubId, rawAwayCoach);
    const isFxKnockout = Boolean(fx.isKnockout);
    let simClubs = working.clubs;
    if (!homeIsUser && homePreMatchMedicalAdvisories) {
      const homeClubObj = working.clubs[fx.homeClubId];
      const homeRot = rotateClubMatchdayLineupForRtp({
        starterIds: homeClubObj.tactics.starterIds || [],
        benchIds: homeClubObj.tactics.benchIds || [],
        players: working.players,
        preMatchMedicalAdvisoriesByPlayerId: homePreMatchMedicalAdvisories,
        coach: rawHomeCoach,
        isKnockout: isFxKnockout,
        currentRound: fx.round,
        currentSeason: working.season,
      });
      if (homeRot.rotatedOutIds.length > 0) {
        simClubs = {
          ...simClubs,
          [fx.homeClubId]: {
            ...homeClubObj,
            tactics: {
              ...homeClubObj.tactics,
              starterIds: homeRot.starterIds,
              benchIds: homeRot.benchIds,
            },
          },
        };
      }
    }
    if (!awayIsUser && awayPreMatchMedicalAdvisories) {
      const awayClubObj = working.clubs[fx.awayClubId];
      const awayRot = rotateClubMatchdayLineupForRtp({
        starterIds: awayClubObj.tactics.starterIds || [],
        benchIds: awayClubObj.tactics.benchIds || [],
        players: working.players,
        preMatchMedicalAdvisoriesByPlayerId: awayPreMatchMedicalAdvisories,
        coach: rawAwayCoach,
        isKnockout: isFxKnockout,
        currentRound: fx.round,
        currentSeason: working.season,
      });
      if (awayRot.rotatedOutIds.length > 0) {
        simClubs = {
          ...simClubs,
          [fx.awayClubId]: {
            ...awayClubObj,
            tactics: {
              ...awayClubObj.tactics,
              starterIds: awayRot.starterIds,
              benchIds: awayRot.benchIds,
            },
          },
        };
      }
    }
    if (isUserFx && working.owner?.coach) {
      const userClubId = working.userClubId;
      const alreadyApplied =
        working.opponentScouting?.appliedFixtureIds?.includes(fx.id) ?? false;
      const intel = prepareNextMatchOpponentIntel(working, fx.id);
      if (intel) {
        if (!alreadyApplied) {
          const userClubObj = simClubs[userClubId];
          if (userClubObj) {
            const prep = applyCoachOpponentPreparationToTactics(
              userClubObj.tactics,
              intel.interpretation,
            );
            if (prep.tactics !== userClubObj.tactics) {
              simClubs = {
                ...simClubs,
                [userClubId]: {
                  ...userClubObj,
                  tactics: prep.tactics,
                },
              };
            }
          }
          working = persistOpponentIntel(working, intel, true);
        } else if (!intel.reusedFromCache) {
          working = persistOpponentIntel(working, intel, false);
        }
      }
    }
    const sim = simulateMatch(fx, simClubs, working.players, {
      season: working.season,
      worldSeed,
      competitionName: fx.competitionName || leagueNameMap.get(fx.leagueId) || 'Campeonato',
      stageName: fx.stageName || `Rodada ${fx.round}`,
      homeRank: lgMeta?.ranks[fx.homeClubId],
      awayRank: lgMeta?.ranks[fx.awayClubId],
      leagueSize: lgMeta?.size,
      includeFullReport: isUserFx,
      homeBehavioral:
        homeIsUser
          ? computeMatchBehavioralModifiers(working, fx.homeClubId)
          : undefined,
      awayBehavioral:
        awayIsUser
          ? computeMatchBehavioralModifiers(working, fx.awayClubId)
          : undefined,
      homeCoach,
      awayCoach,
      homePreMatchMedicalAdvisories,
      awayPreMatchMedicalAdvisories,
      precomputedHomeSeniorSquad: resolveClubSeniorSquad(fx.homeClubId),
      precomputedAwaySeniorSquad: resolveClubSeniorSquad(fx.awayClubId),
    });
    working = applyMatchResultCore(working, fx.id, sim, roundBuffers);
  }

  // Compute actual minutes played in THIS round only (never season totals)
  const roundMinutesByPlayerId = new Map<string, number>();
  for (const [pid, beforeMin] of minutesBeforeMatches.entries()) {
    const p = working.players[pid];
    if (!p) continue;
    const delta = p.seasonStats.minutes - beforeMin;
    if (delta > 0) {
      roundMinutesByPlayerId.set(pid, delta);
    }
  }

  // Advance any Cup brackets that just completed a stage in currentRound
  working = advanceCupBracketsAfterRound(working, working.currentRound);

  // Sync dynamic club-to-club rivalries BEFORE post-match reactions so the just-played
  // clash informs press, fans, coach, and board narratives without double-processing later.
  working = syncLivingUniverseRivalriesForRound(working, working.currentRound);

  // Enrich user's completed fixture report with contextual multi-character post-match reactions
  const completedUserFx = working.fixtures.find(
    (f) =>
      f.round === working.currentRound &&
      f.played &&
      f.report &&
      (f.homeClubId === working.userClubId || f.awayClubId === working.userClubId),
  );
  if (completedUserFx && completedUserFx.report && completedUserFx.report.reactions.length === 0) {
    const reactions = generatePostMatchReactions(completedUserFx.report, working);
    const enrichedFixture: Fixture = {
      ...completedUserFx,
      report: {
        ...completedUserFx.report,
        reactions,
      },
    };
    working = {
      ...working,
      fixtures: working.fixtures.map((f) => (f.id === enrichedFixture.id ? enrichedFixture : f)),
      lastMatchResult:
        working.lastMatchResult?.id === enrichedFixture.id
          ? enrichedFixture
          : working.lastMatchResult,
    };
  }

  // Recover player fitness (via dedicated muscleRecovery) & advance active injuries
  const userClubRef = working.clubs[working.userClubId];
  const supportByClubId = new Map<string, MedicalStaffSupport>();
  const getClubMedicalSupport = (cid: string): MedicalStaffSupport => {
    let cached = supportByClubId.get(cid);
    if (!cached) {
      cached = resolveClubMedicalSupport(working, cid);
      supportByClubId.set(cid, cached);
    }
    return cached;
  };
  const youthRecoveryBonus = getYouthInfrastructureSpec(userClubRef.facilities.youth).recoveryBonus;
  const userStarterSet = new Set(userClubRef.tactics.starterIds);
  const updatedPlayers: Record<string, Player> = { ...working.players };
  const clearedThisRoundIds = new Set<string>();
  for (const pid in updatedPlayers) {
    const p = updatedPlayers[pid];
    if (!isPlayerActive(p)) continue;
    const isYouth = isYouthAcademyPlayer(p);
    const isUser = p.clubId === working.userClubId;
    const playerClub = p.clubId ? working.clubs[p.clubId] : undefined;
    const clubSupport = p.clubId ? getClubMedicalSupport(p.clubId) : null;
    const proRecovery = p.specialTraits?.includes('Profissional exemplar') ? 2 : 0;
    const baseRecovery = isYouth
      ? 5 + (isUser ? youthRecoveryBonus : 1) + proRecovery
      : computeBetweenRoundsFitnessRecovery({
          player: p,
          club: playerClub,
          hasFitnessCoach: clubSupport ? clubSupport.fitnessCoachRating !== null : false,
          fitnessCoachRating: clubSupport?.fitnessCoachRating ?? null,
          physioRating: clubSupport?.physioRating ?? null,
          healthParkLevel: clubSupport?.healthParkLevel ?? 0,
          isUserClub: isUser,
        });

    // Youth academy injuries are ticked solely inside advanceYouthDevelopmentRound()
    // so both full-season ticks and standalone calls stay free of double-decrement.
    const injAdvance =
      !isYouth && p.activeInjury
        ? advancePlayerInjuryRecovery(
            p,
            working.season,
            working.currentRound,
            clubSupport?.trainingLevel ?? playerClub?.facilities?.training ?? 2,
            clubSupport ? clubSupport.fitnessCoachRating !== null : false,
            clubSupport
              ? {
                  medicalSupport: {
                    fitnessCoachRating: clubSupport.fitnessCoachRating,
                    doctorRating: clubSupport.doctorRating,
                    physioRating: clubSupport.physioRating,
                    healthParkLevel: clubSupport.healthParkLevel,
                  },
                }
              : undefined,
          )
        : null;
    if (injAdvance?.recovered) {
      clearedThisRoundIds.add(p.id);
    }

    let nextMorale = p.morale;

    if (isUser && !isYouth) {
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

    if (p.fitness < 99 || nextMorale !== p.morale || injAdvance !== null) {
      updatedPlayers[p.id] = {
        ...p,
        fitness: Math.min(100, p.fitness + baseRecovery),
        morale: nextMorale,
        ...(injAdvance
          ? {
              activeInjury: injAdvance.activeInjury,
              injuryHistory: injAdvance.injuryHistory,
            }
          : {}),
      };
    }
  }
  working = { ...working, players: updatedPlayers };

  // Etapa 7.2: Professional squad training injuries (user + AI clubs).
  // Runs AFTER between-rounds fitness recovery and active injury recovery so newly
  // sustained training injuries never receive recovery in the same cycle.
  working = advanceProTrainingInjuriesRound(working, {
    round: working.currentRound,
    recentMatchMinutesByPlayerId: roundMinutesByPlayerId,
    excludePlayerIds: clearedThisRoundIds,
  });


  const {
    updatedClub,
    updatedClubs,
    updatedTown,
    updatedOwner,
    newFinances,
    settlementKey,
  } = applyWeeklyClubFinancesAndTownLoop(working);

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
      const regionCandidates = Object.values(working.players)
        .filter(
          (p) =>
            isPlayerActive(p) &&
            !isUnattachedYouth(p) &&
            (isSeniorSquadPlayer(p) || p.age >= 17) &&
            p.region === scout.assignedRegion &&
            p.clubId !== working.userClubId &&
            (scout.missionFocus === 'wonderkids' ? p.age <= 22 : true),
        )
        .sort((a, b) => a.id.localeCompare(b.id));
      if (regionCandidates.length > 0) {
        const existingMap = new Map(nextReports.map((r) => [r.playerId, r]));
        const undiscovered = regionCandidates.filter((p) => !existingMap.has(p.id));
        const pool = undiscovered.length > 0 ? undiscovered : regionCandidates;
        const scoutRng = createMatchRng(
          deriveMatchSeed(
            `regional_scout_${scout.id}_${scout.assignedRegion}_r${working.currentRound}`,
            working.season ?? 1,
            working.worldSeed ?? DEFAULT_WORLD_SEED,
          ),
        );
        const target = pool[Math.floor(scoutRng() * pool.length)];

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
    clubs: updatedClubs,
    town: updatedTown,
    owner: updatedOwner,
    scouts: nextScouts,
    scoutReports: nextReports,
    observerReports: nextObserverReports,
    observedPlayerIds: activeObservedIds,
    finances: newFinances.slice(0, 90),
    lastFinancialSettlementKey: settlementKey,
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

  // Behavioral layer: personality reactions, coach relations, dressing room, personal life & agents
  const afterBehavior = advanceBehavioralRound(afterLoans, working.currentRound);

  // Autonomous transfer market: windows, AI transfers/loans/free agents, replacements, incoming offers & agent pitches
  const afterMarket = advanceAutonomousMarketRound(afterBehavior, working.currentRound);

  // Governance Etapa 1: Expire stale proposals and refresh CEO approval desk if low
  const afterProposalExpiry = expireStaleProposals(afterMarket);
  if (afterProposalExpiry.proposals.length < 2 && nextRound <= afterProposalExpiry.totalRounds) {
    const fresh = generateRoundProposals(afterProposalExpiry);
    const existingTypes = new Set(afterProposalExpiry.proposals.map((p) => p.type));
    const toAdd = fresh
      .filter((p) => !existingTypes.has(p.type))
      .slice(0, 2 - afterProposalExpiry.proposals.length);
    afterProposalExpiry.proposals = [...afterProposalExpiry.proposals, ...toAdd];
  }

  // Daily Sports Press: generate round match report, transfer buzz, and board pulse
  const roundNews = generateRoundNewsArticles(afterProposalExpiry, working.currentRound);
  afterProposalExpiry.newsFeed = prependNewsArticles(afterProposalExpiry.newsFeed, roundNews);

  // Etapa 3.3 + 5.1: Living Universe (92 clubs) & dynamic multi-outlet press coverage
  const afterLivingUniverse = advanceLivingUniverseRound(
    afterProposalExpiry,
    working.currentRound,
  );

  // Etapa 5: Deterministic, offline press repercussion & contextual editorial cycle (zero Gemini calls)
  const afterPress = advancePressRepercussionsRound(
    migratePressAIState(afterLivingUniverse),
    working.currentRound,
  );

  return advanceStrategicProjectsRound(afterPress);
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

  const leagueObj = state.leagues.find((l) => l.id === userClub.leagueId)!;
  const nextSeasonNum = state.season + 1;
  const worldSeed = state.worldSeed ?? DEFAULT_WORLD_SEED;

  // Settle end-of-season league standings prizes for ALL 9 leagues (plus Conmebol solidarity)
  const prizeSettlement = settleEndOfSeasonLeaguePrizes({
    clubs: state.clubs,
    leagues: state.leagues,
    standings: state.standings,
    userClubId: state.userClubId,
    finishedSeason: state.season,
    lastLeaguePrizesSeason: state.lastLeaguePrizesSeason,
  });
  const leagueRank = prizeSettlement.userLeagueRank;
  const prizeMoney = prizeSettlement.userPrizeMoney;

  // Compute real financial snapshots after prizes so AI youth decisions reflect real solvency
  const preYouthSnapshots = computeAllClubsFinancialSnapshots({
    ...state,
    clubs: prizeSettlement.clubs,
  });

  // Phase A: Youth Academy annual development, age-bracket transitions, and AI club academy decisions
  const youthPre = runAnnualYouthDevelopmentAndAI({
    finishedSeason: state.season,
    nextSeason: nextSeasonNum,
    worldSeed,
    userClubId: state.userClubId,
    leagues: state.leagues,
    clubs: prizeSettlement.clubs,
    players: state.players,
    financialSnapshotsByClub: preYouthSnapshots,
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
    };
  }
  for (const m of movedDown) {
    const c = nextClubs[m.id];
    if (!c) continue;
    nextClubs[m.id] = {
      ...c,
      leagueId: m.toLeague,
      reputation: Math.max(52, c.reputation - 3),
    };
  }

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

  if (!prizeSettlement.alreadySettled) {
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
  }

  const promotedClubIds = new Set(movedUp.map((m) => m.id));
  const relegatedClubIds = new Set(movedDown.map((m) => m.id));

  const nextStateBeforeAnnualEcon: GameState = {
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
    lastProTrainingInjurySeason: nextSeasonNum,
    lastProTrainingInjuryRound: 0,
    lastLeaguePrizesSeason: state.season,
  };

  // Annual non-youth structural/operational upkeep, debt service, and division-anchored TV/sponsor calibration
  // Pro-rated strictly by the fraction of weekly rounds actually played in the finished season
  // (1.0 in every complete 32-round season; prevents billing full-year expenses when rollover is invoked with 0 rounds played)
  const finishedRoundsPlayed = Math.max(0, Math.min(state.totalRounds, state.currentRound - 1));
  const annualEcon = applyAnnualClubEconomicSettlement({
    state: nextStateBeforeAnnualEcon,
    finishedSeason: state.season,
    nextSeason: nextSeasonNum,
    promotedClubIds,
    relegatedClubIds,
    championClubIds,
    previousStandings: state.standings,
    accrualFraction: finishedRoundsPlayed / Math.max(1, state.totalRounds),
  });
  const nextState = annualEcon.state;

  nextState.proposals = generateRoundProposals(nextState);
  const newSeasonHeadline = createInitialNewsFeed(nextState)[0];
  const nextLeagueName =
    nextState.leagues.find((l) => l.id === nextState.clubs[userClub.id].leagueId)?.name ||
    'nova temporada';
  const seasonTransitionArticle = {
    ...newSeasonHeadline,
    id: `news_newseason_s${nextSeasonNum}`,
    headline: userPromoted
      ? `Acesso celebrado! ${userClub.name} inicia Temporada ${nextSeasonNum} na ${nextLeagueName}`
      : userRelegated
        ? `Recomeço na ${nextLeagueName}: ${userClub.name} vira a página na Temporada ${nextSeasonNum}`
        : `Temporada ${nextSeasonNum} aberta: ${userClub.name} mira novos títulos na ${nextLeagueName}`,
    summary: `Após encerrar a Temporada ${state.season} em ${leagueRank}º lugar e receber ${formatMoney(prizeMoney)} em premiação, o CEO ${nextOwner.name} inicia novo ciclo no ${userClub.stadiumName}.`,
  };
  nextState.newsFeed = prependNewsArticles(nextState.newsFeed, [seasonTransitionArticle]);
  const maintained = runAnnualCaptureMaintenance(nextState);
  const afterLoans = processSeasonEndLoans(maintained, {
    finishedSeason: state.season,
    nextSeason: nextSeasonNum,
    relegatedClubIds,
  });
  const postLoanMinSquad = ensureMinimumProfessionalSquads({
    season: nextSeasonNum,
    worldSeed,
    populationSequence: afterLoans.populationSequence ?? youthPost.populationSequence,
    clubs: afterLoans.clubs,
    players: afterLoans.players,
    leagues: afterLoans.leagues,
    rngSeedTag: 'post_loan_season_start',
    originType: 'club_youth_intake',
    rebuildInvalidLineups: true,
  });
  const afterPostLoanSquads: GameState =
    postLoanMinSquad.generatedPlayerIds.length === 0
      ? afterLoans
      : {
          ...afterLoans,
          clubs: postLoanMinSquad.clubs,
          players: postLoanMinSquad.players,
          populationSequence: postLoanMinSquad.populationSequence,
        };
  const postLoanSnapshots = computeAllClubsFinancialSnapshots(afterPostLoanSquads);
  const afterEcosystem = runAnnualFootballEcosystemCycle({
    state: afterPostLoanSquads,
    finishedSeason: state.season,
    nextSeason: nextSeasonNum,
    championClubIds,
    relegatedClubIds,
    finishedAwards: [userLeagueAward],
    newlyPromotedPlayerIds: youthPre.promotedToSeniorIds,
    financialSnapshotsByClub: postLoanSnapshots,
  });
  const afterLivingSeason = finalizeLivingUniverseSeasonRollover(
    afterEcosystem,
    state.season,
    {
      championClubIds: Array.from(championClubIds),
      promotedClubIds: movedUp.map((m) => ({
        clubId: m.id,
        fromLeagueId: state.clubs[m.id]?.leagueId || '',
        toLeagueId: m.toLeague,
      })),
      relegatedClubIds: movedDown.map((m) => ({
        clubId: m.id,
        fromLeagueId: state.clubs[m.id]?.leagueId || '',
        toLeagueId: m.toLeague,
      })),
    },
  );
  const afterNegs = processAnnualNegotiationCommitments(afterLivingSeason, {
    finishedSeason: state.season,
    nextSeason: nextSeasonNum,
    userWonLeague: leagueRank === 1,
    userPromoted,
  });
  const afterBehaviorSeason = advanceBehavioralSeason(afterNegs, state.season, nextSeasonNum);
  return refreshStaffMarket(
    ensureFinancialGovernanceFields(
      migrateGovernanceState(
        migratePressAIState(
          migrateStaffAIState(
            migratePlayerAIDialoguesState(
              migrateClubPresidentState(
                advanceAutonomousMarketSeason(afterBehaviorSeason, state.season, nextSeasonNum),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}
