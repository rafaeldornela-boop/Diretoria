import React, { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from 'react';
import {
  Activity,
  ArrowLeft,
  BarChart3,
  Binoculars,
  Building2,
  Calendar,
  Crown,
  DollarSign,
  GraduationCap,
  Home,
  Landmark,
  LayoutDashboard,
  Menu,
  MessageSquare,
  Newspaper,
  Play,
  ShoppingBag,
  SkipForward,
  Sliders,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  BoardStatementType,
  CaptureOfferTier,
  ClubFacilities,
  ClubStaffCoach,
  ClubTransferOffer,
  CoachCandidate,
  ConversationCategory,
  CustomClubOptions,
  GameScreen,
  GameState,
  LoanOfferTerms,
  PersonalContractOffer,
  Player,
  PlayingProfile,
  Position,
  Scout,
  ScoutingMissionCriteria,
  ScoutingRegion,
  StaffCandidate,
  TacticsConfig,
  TownProjects,
  WorkspaceTab,
  YouthCategoryId,
  YouthContractType,
  YouthSpecialProgramType,
  YouthStaffTier,
  YouthTrainingIntensity,
  YouthTrainingPlanId,
} from './types/game';
import {
  advanceRoundAndSimulateOthers,
  computeSeasonAwards,
  createNewGameState,
  requestScoutReportForPlayer,
  sellUserPlayer,
  sortLeagueStandings,
  deepenMissionCandidateObservation,
  startNextSeason,
  toggleObservePlayer,
} from './engine/seasonEngine';
import {
  buyOwnerAsset,
  createInitialClubStaff,
  hireClubCoach,
  injectOwnerCapital,
  passTorchToHeir,
  promoteHeirToSquad,
  resolveExecutiveProposal,
  upgradeTownProject,
} from './engine/hometownEngine';
import {
  dismissClubCoach,
  dismissClubScout,
  dismissClubStaffMember,
  ensureStaffMarketState,
  hireClubStaffMember,
  refreshStaffMarket,
} from './engine/staffMarketEngine';
import {
  ensureCoachCompetencies,
  ensureCoachPersonalityTraits,
} from './engine/coachDecisionInfrastructure';
import { migrateInjurySystemState } from './engine/injuryEngine';
import {
  COACH_CONTACT_ID,
  createInitialConversations,
  executePresidentConversation,
} from './engine/presidentConversationEngine';
import {
  createInitialNewsFeed,
  publishBoardStatement,
} from './engine/newsEngine';
import { migrateGameStateIdentity } from './engine/playerIdentityEngine';
import {
  cancelScoutingMission,
  createScoutingMission,
  deepenExistingScoutReport,
  migrateScoutingState,
  updateScoutingMission,
} from './engine/scoutingEngine';
import { isSeniorSquadPlayer } from './engine/worldPopulationEngine';
import {
  computeClubYouthWeeklyCost,
  getClubYouthPlayers,
  migrateYouthAcademyState,
  moveYouthPlayerCategory,
  offerYouthContract,
  promoteYouthPlayerToSenior,
  releaseYouthPlayer,
  updateYouthCategoryStaffTier,
  upgradeClubYouthInfrastructure,
  YOUTH_CATEGORY_SPECS,
} from './engine/youthAcademyEngine';
import {
  assignCaptureScout,
  computeClubCaptureWeeklyCost,
  investInGrassrootsPartnership,
  inviteProspectToTrial,
  migrateCaptureNetworkState,
  offerAcademySpotToProspect,
  organizeOpenTrial,
  syncClubCaptureNetwork,
  toggleGrassrootsPartnership,
  toggleHireCaptureScout,
  toggleTrackCaptureProspect,
} from './engine/regionalCaptureEngine';
import {
  assignYouthTrainingPlan,
  migrateYouthDevelopmentState,
  startYouthSpecialProgram,
} from './engine/youthDevelopmentEngine';
import {
  migrateFootballEcosystemState,
} from './engine/footballEcosystemEngine';
import {
  cancelActiveNegotiation,
  migrateNegotiationState,
  openOrResumeNegotiation,
  submitClubOffer,
  submitPersonalOffer,
} from './engine/negotiationEngine';
import {
  declineLoanBuyOption,
  executeLoanAgreement,
  exerciseLoanBuyOption,
  migrateLoanSystemState,
} from './engine/loanEngine';
import {
  advanceChainedDialogueTurn,
  countUrgentBehavioralAlerts,
  migrateBehavioralSystemState,
  onPlayerJoinedUserClub,
  resolvePersonalLeaveRequest,
  startChainedDialogue,
} from './engine/playerBehaviorEngine';
import {
  countPendingMarketDecisions,
  migrateAutonomousMarketState,
  recordUserMarketMove,
  respondToIncomingOffer,
  respondToMarketAgentPitch,
} from './engine/autonomousMarketEngine';
import {
  CLUB_PRESIDENT_CONTACT_ID,
  migrateClubPresidentState,
  recordPresidentInstitutionalDecision,
} from './ai/presidentAI';
import { migratePlayerAIDialoguesState } from './ai/playerAI';
import { migrateStaffAIState } from './ai/staffAI';
import {
  migratePressAIState,
  recordOfficialBoardStatementInPressMemory,
} from './ai/pressAI';
import { migrateGovernanceState } from './engine/governanceEngine';
import {
  applyCEOSeasonPlan,
  approveAndStartStrategicProject,
  cancelStrategicProject,
  ensureFinancialGovernanceFields,
  executeAuthorizedBudgetReallocation,
  executeAuthorizedFacilityUpgrade,
  executeAuthorizedYouthInvestment,
  executeRoutineMaintenance,
  proposeStrategicProject,
  removeInstitutionalObjective,
  requestGovernanceAdjustment,
  submitProjectForApproval,
  updateFinancialPolicy,
  upsertInstitutionalObjective,
  type CEOSeasonPlanInput,
} from './engine/financialGovernanceEngine';
import { getYouthFacilityUpgradeCost } from './engine/youthAcademyEngine';
import {
  reduceAIStateStore,
  type AIStateMutationOperation,
  type AIStateOperationOutcome,
  type AIStateTransactionStore,
} from './ai/aiStateTransaction';
import { formatMoney } from './utils/format';
import { TitleScreen } from './components/TitleScreen';
import { ClubCrest } from './components/ClubCrest';
import { ClubHubView } from './components/ClubHubView';
import { CalendarView } from './components/CalendarView';
import { SquadView } from './components/SquadView';
import { YouthAcademyView } from './components/YouthAcademyView';
import { NewsView } from './components/NewsView';
import { ConversationsView, ConversationTarget } from './components/ConversationsView';
import { HometownView } from './components/HometownView';
import { BoardAndStaffView, BoardStaffSubTab } from './components/BoardAndStaffView';
import { OwnerProfileView } from './components/OwnerProfileView';
import { TacticsView } from './components/TacticsView';
import { PostMatchReportView } from './components/PostMatchReportView';
import { LiveMatchView } from './components/LiveMatchView';
import { TransfersView } from './components/TransfersView';
import { ScoutingView } from './components/ScoutingView';
import { FinancesView } from './components/FinancesView';
import { InfrastructureView } from './components/InfrastructureView';
import { StatsAndLeaguesView } from './components/StatsAndLeaguesView';
import { PlayerDetailModal } from './components/PlayerDetailModal';
import { TransferNegotiationModal } from './components/TransferNegotiationModal';
import { SeasonEndModal } from './components/SeasonEndModal';
import { SeasonPlanningModal } from './components/SeasonPlanningModal';
import { UrgentCEODecisionsModal } from './components/UrgentCEODecisionsModal';
import {
  getBlockingUrgentCEODecisions,
  type CEOPendingDecisionItem,
} from './engine/ceoCabinetEngine';

const STORAGE_KEY = 'tatica_pro_3d_save_v2';
const IDB_NAME = 'diretoria_saves_db';
const IDB_STORE = 'saves';

function migrateParsedSave(parsed: GameState | null | undefined): GameState | null {
  try {
    if (
      parsed &&
      parsed.clubs &&
      parsed.players &&
      parsed.userClubId &&
      parsed.town &&
      parsed.owner &&
      Array.isArray(parsed.cups)
    ) {
      const club = parsed.clubs[parsed.userClubId];
      const isLowerTier = club?.leagueId === 'br_d' || club?.leagueId === 'br_c';
      if (
        (!Array.isArray(parsed.owner.staff) || parsed.owner.staff.length === 0) &&
        (!Array.isArray(parsed.owner.vacantStaffRoles) || parsed.owner.vacantStaffRoles.length === 0)
      ) {
        parsed.owner.staff = createInitialClubStaff(
          isLowerTier,
          `${parsed.userClubId}_${parsed.worldSeed ?? 2026}`,
          [parsed.owner.name, parsed.owner.coach?.name].filter(Boolean),
          club?.reputation,
        );
      }
      if (parsed.owner.coach) {
        if (parsed.owner.coach.trust === undefined) {
          parsed.owner.coach.trust = 76;
        }
        parsed.owner.coach = ensureCoachPersonalityTraits(
          ensureCoachCompetencies(parsed.owner.coach),
        );
      }
      if (!parsed.playerTrust) {
        parsed.playerTrust = {};
      }
      if (!parsed.conversations) {
        parsed.conversations = createInitialConversations(parsed);
      }
      if (!Array.isArray(parsed.newsFeed) || parsed.newsFeed.length === 0) {
        parsed.newsFeed = createInitialNewsFeed(parsed);
      }
      const migrated = ensureStaffMarketState(
        ensureFinancialGovernanceFields(
          migrateGovernanceState(
            migratePressAIState(
              migrateStaffAIState(
                migratePlayerAIDialoguesState(
                  migrateClubPresidentState(
                    migrateAutonomousMarketState(
                      migrateBehavioralSystemState(
                        migrateLoanSystemState(
                          migrateNegotiationState(
                            migrateScoutingState(
                              migrateFootballEcosystemState(
                                migrateYouthDevelopmentState(
                                  migrateCaptureNetworkState(
                                    migrateYouthAcademyState(
                                      migrateInjurySystemState(migrateGameStateIdentity(parsed)),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      );
      if (
        migrated.currentRound > 1 &&
        migrated.governance &&
        migrated.governance.seasonPlanCompletedSeason === undefined
      ) {
        return {
          ...migrated,
          governance: {
            ...migrated.governance,
            seasonPlanCompletedSeason: migrated.season,
          },
        };
      }
      return migrated;
    }
  } catch {
    return null;
  }
  return null;
}

function readLegacyLocalSave(): GameState | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return migrateParsedSave(JSON.parse(raw) as GameState);
  } catch {
    return null;
  }
}

function openSaveDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readSaveFromIndexedDB(): Promise<GameState | null> {
  const db = await openSaveDatabase();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const getReq = store.get(STORAGE_KEY);
      getReq.onsuccess = () => {
        const raw = getReq.result as GameState | undefined;
        resolve(migrateParsedSave(raw));
      };
      getReq.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
      tx.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function writeSaveToIndexedDB(state: GameState): Promise<boolean> {
  const db = await openSaveDatabase();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const putReq = store.put(state, STORAGE_KEY);
      putReq.onerror = () => resolve(false);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

async function persistSaveState(state: GameState): Promise<void> {
  const okIdb = await writeSaveToIndexedDB(state);
  if (okIdb) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
    return;
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export default function App() {
  const isAutostart =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('autostart') === '1';

  const legacyInitial = useMemo(() => readLegacyLocalSave(), []);
  const savedCareerRef = useRef<GameState | null>(legacyInitial);
  const [hasSavedCareer, setHasSavedCareer] = useState<boolean>(
    () => legacyInitial !== null,
  );
  const [gameStore, setGameStore] = useState<AIStateTransactionStore>(() => ({
    state: legacyInitial || createNewGameState('flamengo'),
    committedOutcomes: [],
  }));
  const gameState = gameStore.state;
  const setGameState = useCallback((updater: SetStateAction<GameState>) => {
    setGameStore((prevStore) => ({
      state: typeof updater === 'function' ? updater(prevStore.state) : updater,
      committedOutcomes: prevStore.committedOutcomes,
    }));
  }, []);
  const latestGameStateRef = useRef<GameState>(gameState);
  const careerSessionIdRef = useRef<number>(1);
  const getCareerSessionId = useCallback(() => careerSessionIdRef.current, []);
  const nextAITxIdRef = useRef<number>(1);
  const pendingAIResolversRef = useRef<
    Map<number, (outcome: AIStateOperationOutcome) => void>
  >(new Map());
  const [screen, setScreen] = useState<GameScreen>(() =>
    isAutostart ? 'playing' : 'title',
  );
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('overview');
  const [boardStaffInitialSubTab, setBoardStaffInitialSubTab] = useState<BoardStaffSubTab>('desk');
  const [youthInitialSection, setYouthInitialSection] = useState<
    'academy' | 'development' | 'capture'
  >('academy');
  const [youthDevTargetPlayerId, setYouthDevTargetPlayerId] = useState<string | null>(null);
  const [conversationTarget, setConversationTarget] = useState<ConversationTarget | null>(null);
  const [inspectedPlayer, setInspectedPlayer] = useState<Player | null>(null);
  const [negotiationTarget, setNegotiationTarget] = useState<{
    player: Player;
    mode: 'transfer' | 'loan';
    direction: 'in' | 'out';
  } | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [navDrawerOpen, setNavDrawerOpen] = useState<boolean>(false);
  const [selectedReportFixtureId, setSelectedReportFixtureId] = useState<string | null>(null);
  const matchRunLockRef = useRef<boolean>(false);

  useEffect(() => {
    let cancelled = false;
    void readSaveFromIndexedDB().then((idbSave) => {
      if (cancelled) return;
      if (idbSave) {
        savedCareerRef.current = idbSave;
        setHasSavedCareer(true);
      } else if (legacyInitial) {
        void writeSaveToIndexedDB(legacyInitial);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [legacyInitial]);

  useEffect(() => {
    document.body.dataset.state = screen === 'title' ? 'title' : 'playing';
  }, [screen]);

  const [urgentDecisionsModalOpen, setUrgentDecisionsModalOpen] = useState(false);
  const blockingUrgentDecisions = useMemo(
    () => getBlockingUrgentCEODecisions(gameState),
    [gameState],
  );

  useEffect(() => {
    if (urgentDecisionsModalOpen && blockingUrgentDecisions.length === 0) {
      setUrgentDecisionsModalOpen(false);
    }
  }, [urgentDecisionsModalOpen, blockingUrgentDecisions.length]);

  useEffect(() => {
    latestGameStateRef.current = gameState;
    if (screen !== 'playing') return;
    savedCareerRef.current = gameState;
    setHasSavedCareer(true);
    const timer = window.setTimeout(() => {
      void persistSaveState(latestGameStateRef.current);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [gameState, screen]);

  useEffect(() => {
    const handleFlush = () => {
      if (screen === 'playing') {
        void persistSaveState(latestGameStateRef.current);
      }
    };
    window.addEventListener('pagehide', handleFlush);
    return () => window.removeEventListener('pagehide', handleFlush);
  }, [screen]);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg(null), 3200);
  };

  const userClub = gameState.clubs[gameState.userClubId];
  const userLeague = gameState.leagues.find((l) => l.id === userClub.leagueId);
  const userSquad = useMemo(
    () =>
      Object.values(gameState.players).filter(
        (p) => p.clubId === userClub.id && isSeniorSquadPlayer(p),
      ),
    [gameState.players, userClub.id],
  );
  const loanedOutPlayers = useMemo(
    () =>
      Object.values(gameState.players).filter(
        (p) =>
          isSeniorSquadPlayer(p) &&
          p.activeLoan?.originClubId === userClub.id &&
          p.clubId !== userClub.id,
      ),
    [gameState.players, userClub.id],
  );

  const userYouthPlayers = useMemo(
    () => getClubYouthPlayers(gameState.players, userClub.id),
    [gameState.players, userClub.id],
  );

  const youthAlertsCount = useMemo(
    () =>
      userYouthPlayers.filter((p) => {
        if (!p.ageLimitWarning) return false;
        const cat = p.youthCategory || 'sub20';
        return cat === 'sub20' || p.age > YOUTH_CATEGORY_SPECS[cat].maxAge;
      }).length,
    [userYouthPlayers],
  );

  const youthWeeklyCost = useMemo(
    () =>
      computeClubYouthWeeklyCost(userClub, gameState.players).totalWeeklyCost +
      computeClubCaptureWeeklyCost(userClub).totalWeeklyCost,
    [userClub, gameState.players],
  );

  const leagueStandings = useMemo(
    () => sortLeagueStandings(gameState.standings[userClub.leagueId] || {}),
    [gameState.standings, userClub.leagueId],
  );

  const nextFixture = useMemo(
    () =>
      gameState.fixtures.find(
        (f) =>
          f.round === gameState.currentRound &&
          !f.played &&
          (f.homeClubId === userClub.id || f.awayClubId === userClub.id),
      ) || null,
    [gameState.fixtures, gameState.currentRound, userClub.id],
  );

  const opponentClub = useMemo(() => {
    if (!nextFixture) return null;
    const oppId =
      nextFixture.homeClubId === userClub.id
        ? nextFixture.awayClubId
        : nextFixture.homeClubId;
    return gameState.clubs[oppId] || null;
  }, [nextFixture, userClub.id, gameState.clubs]);

  const isSeasonOver = gameState.currentRound > gameState.totalRounds;

  const seasonEndAward = useMemo(() => {
    if (!isSeasonOver) return null;
    return computeSeasonAwards(gameState, userClub.leagueId);
  }, [isSeasonOver, gameState, userClub.leagueId]);

  const userRank =
    leagueStandings.findIndex((s) => s.clubId === userClub.id) + 1;

  // Career Handlers
  const handleStartNewCareer = (clubId: string, ownerName?: string) => {
    careerSessionIdRef.current += 1;
    const careerSeed = (Math.floor(Math.random() * 1_900_000_000) + 1) ^ (Date.now() & 0x3fffffff);
    const fresh = createNewGameState(clubId, undefined, {
      worldSeed: Math.abs(careerSeed) || 1,
      ownerName,
    });
    latestGameStateRef.current = fresh;
    savedCareerRef.current = fresh;
    setHasSavedCareer(true);
    void persistSaveState(fresh);
    setGameState(fresh);
    setScreen('playing');
    setActiveTab('overview');
  };

  const handleStartCustomHometown = (options: CustomClubOptions) => {
    careerSessionIdRef.current += 1;
    const careerSeed = (Math.floor(Math.random() * 1_900_000_000) + 1) ^ (Date.now() & 0x3fffffff);
    const fresh = createNewGameState('hometown_fc', options, { worldSeed: Math.abs(careerSeed) || 1 });
    latestGameStateRef.current = fresh;
    savedCareerRef.current = fresh;
    setHasSavedCareer(true);
    void persistSaveState(fresh);
    setGameState(fresh);
    setScreen('playing');
    setActiveTab('overview');
    showToast(`${options.clubName} fundado na Série D em ${options.cityName}!`);
  };

  const handleContinueCareer = () => {
    if (savedCareerRef.current) {
      careerSessionIdRef.current += 1;
      latestGameStateRef.current = savedCareerRef.current;
      setGameState(savedCareerRef.current);
    } else {
      void readSaveFromIndexedDB().then((idbSave) => {
        const recovered = idbSave || readLegacyLocalSave();
        if (recovered) {
          careerSessionIdRef.current += 1;
          savedCareerRef.current = recovered;
          latestGameStateRef.current = recovered;
          setGameState(recovered);
        }
      });
    }
    setScreen('playing');
    setActiveTab('overview');
  };

  const handleUpdateTactics = (nextTactics: TacticsConfig) => {
    setGameState((prev) => ({
      ...prev,
      clubs: {
        ...prev.clubs,
        [prev.userClubId]: {
          ...prev.clubs[prev.userClubId],
          tactics: nextTactics,
        },
      },
    }));
  };

  const handleOpenMatchReport = (fixtureId?: string) => {
    setSelectedReportFixtureId(fixtureId ?? latestGameStateRef.current.lastMatchResult?.id ?? null);
    setActiveTab('match_report');
    setNavDrawerOpen(false);
  };

  const handlePlayMatch = () => {
    if (isSeasonOver || matchRunLockRef.current) return;
    if (getBlockingUrgentCEODecisions(latestGameStateRef.current).length > 0) {
      setUrgentDecisionsModalOpen(true);
      setNavDrawerOpen(false);
      return;
    }
    matchRunLockRef.current = true;
    window.setTimeout(() => {
      matchRunLockRef.current = false;
    }, 180);

    const current = latestGameStateRef.current;
    const fx = current.fixtures.find(
      (f) =>
        f.round === current.currentRound &&
        !f.played &&
        (f.homeClubId === current.userClubId || f.awayClubId === current.userClubId),
    );

    const next = advanceRoundAndSimulateOthers(current);
    latestGameStateRef.current = next;
    setGameState(next);
    setNavDrawerOpen(false);

    if (fx) {
      const completed = next.fixtures.find((f) => f.id === fx.id) || next.lastMatchResult;
      setSelectedReportFixtureId(completed?.id ?? null);
      setActiveTab('live_match');
      if (completed && completed.homeGoals !== null && completed.awayGoals !== null) {
        const hShort = next.clubs[completed.homeClubId]?.shortName || 'MAN';
        const aShort = next.clubs[completed.awayClubId]?.shortName || 'VIS';
        showToast(
          `Partida iniciada: ${hShort} vs ${aShort}`,
        );
      }
    } else {
      showToast(`Semana ${current.currentRound} concluída!`);
    }
  };

  const handleSimulateRound = () => {
    if (isSeasonOver || matchRunLockRef.current) return;
    if (getBlockingUrgentCEODecisions(latestGameStateRef.current).length > 0) {
      setUrgentDecisionsModalOpen(true);
      setNavDrawerOpen(false);
      return;
    }
    matchRunLockRef.current = true;
    window.setTimeout(() => {
      matchRunLockRef.current = false;
    }, 180);

    const currentRoundNum = latestGameStateRef.current.currentRound;
    setGameState((prev) => {
      const next = advanceRoundAndSimulateOthers(prev);
      latestGameStateRef.current = next;
      return next;
    });
    showToast(`Semana ${currentRoundNum} concluída!`);
  };

  const handleSimulateToSeasonEnd = () => {
    if (matchRunLockRef.current) return;
    setGameState((prev) => {
      let working = prev;
      while (working.currentRound <= working.totalRounds) {
        working = advanceRoundAndSimulateOthers(working);
      }
      latestGameStateRef.current = working;
      return working;
    });
    setActiveTab('stats');
  };

  // Hometown FC Owner Handlers
  const handleUpgradeTown = (projectKey: keyof TownProjects) => {
    setGameState((prev) => upgradeTownProject(prev, projectKey));
  };

  const handleResolveProposal = (proposalId: string, approve: boolean) => {
    const current = latestGameStateRef.current;
    const currentProposal = current.proposals.find((p) => p.id === proposalId);
    const currentClub = current.clubs[current.userClubId];
    if (
      approve &&
      currentProposal &&
      currentProposal.status === 'pendente' &&
      currentProposal.cost > 0 &&
      currentClub &&
      currentClub.balance < currentProposal.cost
    ) {
      setGameState((prev) => resolveExecutiveProposal(prev, proposalId, approve));
      showToast(
        `Saldo insuficiente para aprovar "${currentProposal.title}" (custo ${formatMoney(currentProposal.cost)}, caixa ${formatMoney(currentClub.balance)}). A proposta permanece pendente.`,
      );
      return;
    }

    setGameState((prev) => {
      const proposal = prev.proposals.find((p) => p.id === proposalId);
      const next = resolveExecutiveProposal(prev, proposalId, approve);
      if (!proposal || next === prev) return next;
      const stillPending = next.proposals.some((p) => p.id === proposalId && p.status === 'pendente');
      if (stillPending) return next;
      return recordPresidentInstitutionalDecision(
        next,
        `Proposta executiva "${proposal.title}" (${proposal.senderRole}) ${
          approve ? 'aprovada' : 'recusada'
        }.`,
        approve ? 'positivo' : 'neutro',
        7,
      );
    });
  };

  const handleBuyAsset = (assetId: string) => {
    setGameState((prev) => buyOwnerAsset(prev, assetId));
  };

  const handleInjectCapital = (amount: number) => {
    setGameState((prev) => injectOwnerCapital(prev, amount));
  };

  const handleHireCoach = (coach: ClubStaffCoach | CoachCandidate) => {
    const signingFee = 'signingFee' in coach ? coach.signingFee : 0;
    setGameState((prev) => {
      const next = hireClubCoach(prev, coach, { signingFee, chargeSeverance: true });
      if (next === prev) {
        showToast('Saldo insuficiente para contratar este técnico no momento.');
        return prev;
      }
      const withCoachMemoryIsolated = migrateStaffAIState(next);
      return recordPresidentInstitutionalDecision(
        withCoachMemoryIsolated,
        `Mudança no comando técnico: ${coach.name} (${coach.style}, ${coach.preferredFormation}) assumiu a equipe.`,
        'positivo',
        8,
      );
    });
  };

  const handleDismissCoach = () => {
    const res = dismissClubCoach(latestGameStateRef.current);
    if (!res.ok) {
      showToast(res.message);
      return;
    }
    const isolated = migrateStaffAIState(res.nextState);
    const recorded = recordPresidentInstitutionalDecision(
      isolated,
      `Desligamento no comando técnico: ${latestGameStateRef.current.owner.coach.name} foi dispensado.`,
      'neutro',
      6,
    );
    latestGameStateRef.current = recorded;
    setGameState(recorded);
    showToast(res.message);
  };

  const handleDismissStaffMember = (staffId: string) => {
    const res = dismissClubStaffMember(latestGameStateRef.current, staffId);
    if (!res.ok) {
      showToast(res.message);
      return;
    }
    const isolated = migrateStaffAIState(res.nextState);
    latestGameStateRef.current = isolated;
    setGameState(isolated);
    showToast(res.message);
  };

  const handleHireStaffMember = (candidate: StaffCandidate) => {
    const res = hireClubStaffMember(latestGameStateRef.current, candidate);
    if (!res.ok) {
      showToast(res.message);
      return;
    }
    const isolated = migrateStaffAIState(res.nextState);
    latestGameStateRef.current = isolated;
    setGameState(isolated);
    showToast(res.message);
  };

  const handleRefreshStaffMarket = () => {
    setGameState((prev) => {
      const next = refreshStaffMarket(prev);
      latestGameStateRef.current = next;
      return next;
    });
  };

  const handleDismissScout = (scoutId: string) => {
    const res = dismissClubScout(latestGameStateRef.current, scoutId);
    if (!res.ok) {
      showToast(res.message);
      return;
    }
    latestGameStateRef.current = res.nextState;
    setGameState(res.nextState);
    showToast(res.message);
  };

  const handleOpenStaffManagement = () => {
    setBoardStaffInitialSubTab('staff');
    setActiveTab('board_staff');
    setNavDrawerOpen(false);
  };

  const handleToggleDelegateCoach = () => {
    setGameState((prev) => ({
      ...prev,
      owner: {
        ...prev.owner,
        delegateLineupToCoach: !prev.owner.delegateLineupToCoach,
      },
    }));
  };

  const handlePromoteHeir = (heirId: string) => {
    setGameState((prev) => promoteHeirToSquad(prev, heirId));
  };

  const handlePassTorch = (heirId: string) => {
    setGameState((prev) => passTorchToHeir(prev, heirId));
  };

  const handleOpenConversation = (
    category: ConversationCategory,
    contactId: string,
  ) => {
    setConversationTarget({ category, contactId });
    setActiveTab('conversations');
  };

  useEffect(() => {
    const pending = pendingAIResolversRef.current;
    if (pending.size === 0) return;

    for (const entry of gameStore.committedOutcomes) {
      const resolve = pending.get(entry.txId);
      if (resolve) {
        pending.delete(entry.txId);
        resolve(entry.outcome);
      }
    }
  }, [gameStore.committedOutcomes]);

  const handleDispatchAIOperation = useCallback(
    (operation: AIStateMutationOperation): Promise<AIStateOperationOutcome> => {
      const txId = nextAITxIdRef.current++;
      return new Promise((resolve) => {
        pendingAIResolversRef.current.set(txId, resolve);
        setGameStore((prevStore) =>
          reduceAIStateStore(prevStore, operation, txId, {
            currentCareerSessionId: careerSessionIdRef.current,
          }),
        );
      });
    },
    [],
  );

  const handlePresidentTalk = (
    category: ConversationCategory,
    contactId: string,
    topicId: string,
  ) => {
    const res = executePresidentConversation(gameState, category, contactId, topicId);
    if (res.error) {
      showToast(res.error);
      return;
    }
    setGameState(res.state);
    if (res.impactSummary) {
      showToast(res.impactSummary);
    }
  };

  const handleStartChainedDialogue = (params: {
    targetType: 'player' | 'agent';
    entityId: string;
    situationId?: string;
    situationKind?: import('./types/game').DialogueSituationKind;
    relatedPlayerId?: string;
  }) => {
    const res = startChainedDialogue(latestGameStateRef.current, params);
    if (res.error) {
      showToast(res.error);
      return;
    }
    setGameState(res.state);
    latestGameStateRef.current = res.state;
  };

  const handleAdvanceChainedDialogue = (entityId: string, choiceId: string) => {
    const res = advanceChainedDialogueTurn(latestGameStateRef.current, entityId, choiceId);
    setGameState(res.state);
    latestGameStateRef.current = res.state;
    if (res.session?.status === 'concluida' && res.impactSummary) {
      showToast(res.impactSummary);
    }
  };

  const handlePublishBoardStatement = (statementType: BoardStatementType) => {
    const res = publishBoardStatement(gameState, statementType);
    if (res.error) {
      showToast(res.error);
      return;
    }
    const syncedWithPressMemory = recordOfficialBoardStatementInPressMemory(
      res.state,
      statementType,
    );
    setGameState(syncedWithPressMemory);
    latestGameStateRef.current = syncedWithPressMemory;
    if (res.summary) {
      showToast(res.summary);
    }
  };

  const handleMarkNewsRead = (articleId: string) => {
    setGameState((prev) => ({
      ...prev,
      newsFeed: (prev.newsFeed || []).map((a) =>
        a.id === articleId ? { ...a, read: true } : a,
      ),
    }));
  };

  const handleMarkAllNewsRead = () => {
    setGameState((prev) => ({
      ...prev,
      newsFeed: (prev.newsFeed || []).map((a) => ({ ...a, read: true })),
    }));
  };

  // Transfers, Loans, Scouting & Finance Handlers
  const handleOpenNegotiation = (player: Player) => {
    const res = openOrResumeNegotiation(latestGameStateRef.current, player.id);
    if (!res.session) {
      showToast(res.error || 'Negociação indisponível para este atleta no momento.');
      return;
    }
    setGameState(res.state);
    latestGameStateRef.current = res.state;
    setNegotiationTarget({
      player: res.state.players[player.id] || player,
      mode: 'transfer',
      direction: 'in',
    });
  };

  const handleSubmitClubOffer = (playerId: string, offer: ClubTransferOffer) => {
    const res = submitClubOffer(latestGameStateRef.current, playerId, offer);
    setGameState(res.state);
    latestGameStateRef.current = res.state;
    if (res.error) {
      showToast(res.error);
    } else if (res.accepted) {
      showToast('Acordo entre clubes fechado! Negocie agora com jogador e agente.');
    } else if (res.session?.stage === 'encerrada') {
      showToast('O clube vendedor encerrou as conversas.');
    }
    return { accepted: res.accepted, session: res.session, error: res.error };
  };

  const handleSubmitPersonalOffer = (playerId: string, offer: PersonalContractOffer) => {
    const prevState = latestGameStateRef.current;
    const prevPlayer = prevState.players[playerId];
    const prevClub = prevPlayer?.clubId ? prevState.clubs[prevPlayer.clubId] : null;
    const prevSess = prevState.negotiations?.sessions?.[playerId];
    const pName = prevPlayer?.name || 'Jogador';
    const res = submitPersonalOffer(prevState, playerId, offer);
    let nextState = res.accepted
      ? onPlayerJoinedUserClub(res.state, playerId, 'transfer')
      : res.state;
    if (res.accepted && prevPlayer) {
      const agreed = prevSess?.agreedClubOffer;
      const buyer = nextState.clubs[nextState.userClubId];
      const totalFee = agreed ? agreed.upfrontFee + agreed.installmentsTotal : 0;
      nextState = recordUserMarketMove(nextState, {
        kind: prevClub ? 'compra' : 'livre',
        player: nextState.players[playerId] || prevPlayer,
        fromClubId: prevClub?.id ?? null,
        fromClubName: prevClub ? prevClub.name : 'Livre no Mercado',
        toClubId: buyer.id,
        toClubName: buyer.name,
        agreedFee: totalFee,
        installmentsTotal: agreed?.installmentsTotal,
        sellOnPct: agreed?.sellOnPct,
        wageWeekly: offer.weeklyWage,
        contractYears: offer.contractYears,
        rationale: prevClub
          ? `Contratação negociada pelo ${buyer.shortName}`
          : `Contratação sem taxa de jogador livre`,
      });
    }
    setGameState(nextState);
    latestGameStateRef.current = nextState;
    if (res.error) {
      showToast(res.error);
    } else if (res.accepted) {
      showToast(`${pName} contratado com sucesso!`);
    } else if (res.session?.stage === 'encerrada') {
      showToast(`As conversas com ${pName} foram encerradas.`);
    }
    return { accepted: res.accepted, session: res.session, error: res.error };
  };

  const handleCancelNegotiation = (playerId: string) => {
    setGameState((prev) => {
      const next = cancelActiveNegotiation(prev, playerId);
      latestGameStateRef.current = next;
      return next;
    });
    setNegotiationTarget((curr) => (curr?.player.id === playerId ? null : curr));
    showToast('Negociação encerrada.');
  };

  const handleCompleteLoan = (
    playerId: string,
    targetClubId: string,
    terms: LoanOfferTerms,
  ) => {
    const prevState = latestGameStateRef.current;
    const prevPlayer = prevState.players[playerId];
    const originClub = prevPlayer?.clubId ? prevState.clubs[prevPlayer.clubId] : null;
    const destClub = prevState.clubs[targetClubId];
    const res = executeLoanAgreement({
      state: prevState,
      playerId,
      targetClubId,
      terms,
    });
    if (!res.ok) {
      showToast(res.message);
      return;
    }
    let nextState = res.state;
    if (targetClubId === nextState.userClubId) {
      nextState = onPlayerJoinedUserClub(nextState, playerId, 'loan');
    }
    if (prevPlayer && originClub && destClub) {
      nextState = recordUserMarketMove(nextState, {
        kind: 'emprestimo',
        player: nextState.players[playerId] || prevPlayer,
        fromClubId: originClub.id,
        fromClubName: originClub.name,
        toClubId: destClub.id,
        toClubName: destClub.name,
        agreedFee: terms.loanFee,
        wageWeekly: Math.round(prevPlayer.wage * terms.wageSharePct),
        contractYears: terms.durationSeasons,
        loanType: terms.type,
        rationale: `Acordo de empréstimo (${Math.round(terms.wageSharePct * 100)}% salários)`,
      });
    }
    setGameState(nextState);
    latestGameStateRef.current = nextState;
    showToast(res.message);
  };

  const handleRespondIncomingOffer = (
    offerId: string,
    action: 'accept' | 'reject' | 'counter',
    counterTerms?: {
      upfrontFee: number;
      installmentsTotal: number;
      sellOnPct: number;
    },
  ) => {
    const res = respondToIncomingOffer(latestGameStateRef.current, offerId, action, counterTerms);
    setGameState(res.state);
    latestGameStateRef.current = res.state;
    showToast(res.message);
  };

  const handleRespondAgentPitch = (pitchId: string, action: 'accept' | 'decline') => {
    const res = respondToMarketAgentPitch(latestGameStateRef.current, pitchId, action);
    setGameState(res.state);
    latestGameStateRef.current = res.state;
    showToast(res.message);
    if (res.openNegotiationPlayerId) {
      const p = res.state.players[res.openNegotiationPlayerId];
      if (p) handleOpenNegotiation(p);
    } else if (res.openConversationPlayerId) {
      handleOpenConversation('players', res.openConversationPlayerId);
    }
  };

  const handleExerciseLoanOption = (playerId: string) => {
    const res = exerciseLoanBuyOption(latestGameStateRef.current, playerId);
    if (!res.ok) {
      showToast(res.message);
      return;
    }
    setGameState(res.state);
    latestGameStateRef.current = res.state;
    showToast(res.message);
  };

  const handleDeclineLoanOption = (playerId: string) => {
    const res = declineLoanBuyOption(latestGameStateRef.current, playerId);
    if (!res.ok) {
      showToast(res.message);
      return;
    }
    setGameState(res.state);
    latestGameStateRef.current = res.state;
    showToast(res.message);
  };

  const handleToggleTransferList = (playerId: string) => {
    setGameState((prev) => ({
      ...prev,
      players: {
        ...prev.players,
        [playerId]: {
          ...prev.players[playerId],
          isTransferListed: !prev.players[playerId].isTransferListed,
        },
      },
    }));
  };

  const handleSellPlayer = (playerId: string) => {
    const target = gameState.players[playerId];
    if (target?.activeLoan) {
      showToast('Atleta emprestado não pode ser vendido durante o empréstimo.');
      return;
    }
    const pName = target?.name;
    setGameState((prev) => sellUserPlayer(prev, playerId));
    showToast(`${pName} vendido e valor creditado ao caixa.`);
  };

  const handleHireScout = (scoutId: string) => {
    setGameState((prev) => ({
      ...prev,
      scouts: prev.scouts.map((s) =>
        s.id === scoutId
          ? { ...s, hired: true, assignedRegion: s.specialtyRegion, missionProgress: 20 }
          : s,
      ),
    }));
    showToast('Olheiro contratado e enviado para observação!');
  };

  const handleAssignScout = (
    scoutId: string,
    region: ScoutingRegion,
    focus: Scout['missionFocus'],
  ) => {
    setGameState((prev) => ({
      ...prev,
      scouts: prev.scouts.map((s) =>
        s.id === scoutId ? { ...s, assignedRegion: region, missionFocus: focus } : s,
      ),
    }));
  };

  const handleDeepenReport = (reportId: string) => {
    const cost = 150_000;
    if (userClub.balance < cost) {
      showToast('Saldo insuficiente para aprofundar a observação (R$ 150 mil).');
      return;
    }
    setGameState((prev) => ({
      ...prev,
      clubs: {
        ...prev.clubs,
        [prev.userClubId]: {
          ...prev.clubs[prev.userClubId],
          balance: prev.clubs[prev.userClubId].balance - cost,
        },
      },
      scoutReports: prev.scoutReports.map((r) => {
        if (r.id !== reportId) return r;
        const p = prev.players[r.playerId];
        if (!p) return r;
        const scout = prev.scouts.find((s) => s.id === r.scoutId);
        return deepenExistingScoutReport(r, p, scout, prev.currentRound);
      }),
    }));
    showToast('Dossiê aprofundado: margem de incerteza reduzida com novas observações!');
  };

  const handleToggleObservePlayer = (playerId: string) => {
    const res = toggleObservePlayer(gameState, playerId);
    setGameState(res.state);
    showToast(res.message);
  };

  const handleCreateMission = (params: {
    scoutId: string;
    criteria: ScoutingMissionCriteria;
    objective?: string;
  }): boolean => {
    const res = createScoutingMission(gameState, params);
    if (res.ok) setGameState(res.state);
    showToast(res.message);
    return res.ok;
  };

  const handleUpdateMission = (
    missionId: string,
    patch: {
      scoutId?: string;
      criteria?: ScoutingMissionCriteria;
      objective?: string;
    },
  ): boolean => {
    const res = updateScoutingMission(gameState, missionId, patch);
    if (res.ok) setGameState(res.state);
    showToast(res.message);
    return res.ok;
  };

  const handleCancelMission = (missionId: string) => {
    const res = cancelScoutingMission(gameState, missionId);
    if (res.ok) setGameState(res.state);
    showToast(res.message);
  };

  const handleDeepenCandidateObservation = (playerId: string, missionId: string) => {
    const res = deepenMissionCandidateObservation(gameState, playerId, missionId);
    if (res.ok) setGameState(res.state);
    showToast(res.message);
  };

  const handleRequestScoutReport = (playerId: string) => {
    const res = requestScoutReportForPlayer(gameState, playerId);
    setGameState(res.state);
    showToast(res.message);
  };

  const handleToggleShortlist = (reportId: string) => {
    setGameState((prev) => ({
      ...prev,
      scoutReports: prev.scoutReports.map((r) =>
        r.id === reportId ? { ...r, shortlisted: !r.shortlisted } : r,
      ),
    }));
  };

  const handleReallocateBudget = (
    newTransfer: number,
    newWage: number,
    ceoApproved = false,
  ) => {
    const res = executeAuthorizedBudgetReallocation(
      latestGameStateRef.current,
      newTransfer,
      newWage,
      ceoApproved,
    );
    setGameState(res.state);
    if (!res.ok || ceoApproved) {
      showToast(res.message);
    }
  };

  const handleMoveYouthCategory = (
    playerId: string,
    targetCategory: YouthCategoryId,
  ) => {
    const res = moveYouthPlayerCategory(gameState, playerId, targetCategory);
    if (res.ok) setGameState(res.state);
    showToast(res.message);
  };

  const handlePromoteYouth = (playerId: string) => {
    const res = promoteYouthPlayerToSenior(gameState, playerId);
    if (res.ok) {
      let nextState = onPlayerJoinedUserClub(res.state, playerId, 'youth_promotion');
      const promoted = nextState.players[playerId];
      const uClub = nextState.clubs[nextState.userClubId];
      if (promoted && uClub) {
        nextState = recordUserMarketMove(nextState, {
          kind: 'promocao_base',
          player: promoted,
          fromClubId: uClub.id,
          fromClubName: `Base (${uClub.shortName})`,
          toClubId: uClub.id,
          toClubName: uClub.name,
          agreedFee: 0,
          wageWeekly: promoted.wage,
          contractYears: promoted.contractYears,
          rationale: `Promoção interna ao elenco principal`,
        });
      }
      setGameState(nextState);
    }
    showToast(res.message);
  };

  const handleReleaseYouth = (playerId: string) => {
    const res = releaseYouthPlayer(gameState, playerId);
    if (res.ok) setGameState(res.state);
    showToast(res.message);
  };

  const handleOfferYouthContract = (
    playerId: string,
    contractType: YouthContractType,
    years?: number,
  ) => {
    const res = offerYouthContract(gameState, playerId, contractType, years);
    if (res.ok) setGameState(res.state);
    showToast(res.message);
  };

  const handleUpgradeYouthInfrastructure = (ceoApproved = false) => {
    const current = latestGameStateRef.current;
    const cost = getYouthFacilityUpgradeCost(current.clubs[current.userClubId]);
    const auth = executeAuthorizedYouthInvestment(
      current,
      'Expansão da Academia de Base',
      cost,
      ceoApproved,
    );
    if (!auth.ok) {
      setGameState(auth.state);
      showToast(auth.message);
      return;
    }
    const res = upgradeClubYouthInfrastructure(auth.state);
    if (res.ok) {
      const upgradedUser = res.state.clubs[res.state.userClubId];
      const syncedUser = syncClubCaptureNetwork(upgradedUser, res.state.town, res.state.season);
      setGameState({
        ...res.state,
        clubs: { ...res.state.clubs, [syncedUser.id]: syncedUser },
      });
    }
    showToast(res.message);
  };

  const handleUpdateYouthStaffTier = (
    categoryId: YouthCategoryId,
    tier: YouthStaffTier,
  ) => {
    const res = updateYouthCategoryStaffTier(gameState, categoryId, tier);
    if (res.ok) setGameState(res.state);
    showToast(res.message);
  };

  // Etapa 3: Regional Capture Network Handlers
  const handleTogglePartnership = (partnerId: string) => {
    const res = toggleGrassrootsPartnership(gameState, partnerId);
    if (res.ok) setGameState(res.state);
    showToast(res.message);
  };

  const handleInvestPartnership = (partnerId: string) => {
    const current = latestGameStateRef.current;
    const partner = current.clubs[current.userClubId]?.captureNetwork?.partnerships?.find(
      (p) => p.id === partnerId,
    );
    const estCost = partner ? Math.max(25_000, partner.weeklyCost * 5) : 0;
    const auth = executeAuthorizedYouthInvestment(
      current,
      `Investimento em parceria de captação (${partner?.name || partnerId})`,
      estCost,
      false,
    );
    if (!auth.ok) {
      setGameState(auth.state);
      showToast(auth.message);
      return;
    }
    const res = investInGrassrootsPartnership(auth.state, partnerId);
    if (res.ok) setGameState(res.state);
    showToast(res.message);
  };

  const handleToggleHireCaptureScout = (scoutId: string) => {
    const res = toggleHireCaptureScout(gameState, scoutId);
    if (res.ok) setGameState(res.state);
    showToast(res.message);
  };

  const handleAssignCaptureScout = (scoutId: string, locationId: string | null) => {
    const res = assignCaptureScout(gameState, scoutId, locationId);
    if (res.ok) setGameState(res.state);
    showToast(res.message);
  };

  const handleOrganizeOpenTrial = (locationId: string, targetCategory: YouthCategoryId) => {
    const res = organizeOpenTrial(gameState, locationId, targetCategory);
    if (res.ok) setGameState(res.state);
    showToast(res.message);
  };

  const handleToggleTrackProspect = (prospectId: string) => {
    const res = toggleTrackCaptureProspect(gameState, prospectId);
    if (res.ok) setGameState(res.state);
    showToast(res.message);
  };

  const handleInviteProspectToTrial = (prospectId: string) => {
    const res = inviteProspectToTrial(gameState, prospectId);
    if (res.ok) setGameState(res.state);
    showToast(res.message);
  };

  const handleOfferAcademySpot = (
    prospectId: string,
    targetCategory: YouthCategoryId,
    offerTier: CaptureOfferTier,
  ) => {
    const res = offerAcademySpotToProspect(gameState, prospectId, targetCategory, offerTier);
    if (res.outcome !== 'invalida') {
      setGameState(res.state);
    }
    showToast(res.message);
  };

  const handleAssignYouthTrainingPlan = (
    playerId: string,
    planId: YouthTrainingPlanId,
    intensity: YouthTrainingIntensity,
    targetProfile?: PlayingProfile,
    targetPosition?: Position,
  ) => {
    const res = assignYouthTrainingPlan(
      gameState,
      playerId,
      planId,
      intensity,
      targetProfile,
      targetPosition,
    );
    if (res.ok) setGameState(res.state);
    showToast(res.message);
  };

  const handleStartYouthSpecialProgram = (
    playerId: string,
    type: YouthSpecialProgramType,
  ) => {
    const res = startYouthSpecialProgram(gameState, playerId, type);
    if (res.ok) setGameState(res.state);
    showToast(res.message);
  };

  const handleUpgradeFacility = (
    key: keyof ClubFacilities,
    cost: number,
    ceoApproved = true,
  ) => {
    if (key === 'youth') {
      handleUpgradeYouthInfrastructure(ceoApproved);
      return;
    }
    const res = executeAuthorizedFacilityUpgrade(
      latestGameStateRef.current,
      key,
      cost,
      ceoApproved,
    );
    setGameState(res.state);
    showToast(res.message);
  };

  const handleUpdateFinancialPolicy = (
    policy: Partial<import('./types/game').FinancialPolicy>,
  ) => {
    const res = updateFinancialPolicy(latestGameStateRef.current, policy);
    setGameState(res.state);
    showToast(res.message);
  };

  const handleProposeStrategicProject = (
    input: Parameters<typeof proposeStrategicProject>[1],
  ) => {
    setGameState((prev) => proposeStrategicProject(prev, input));
    showToast(`Projeto "${input.name}" registrado e enviado para análise do CFO.`);
  };

  const handleSubmitProjectForApproval = (projectId: string) => {
    setGameState((prev) => submitProjectForApproval(prev, projectId));
    showToast('Projeto encaminhado para aprovação do CEO.');
  };

  const handleApproveStrategicProject = (projectId: string) => {
    const res = approveAndStartStrategicProject(latestGameStateRef.current, projectId, true);
    setGameState(res.state);
    showToast(res.message);
  };

  const handleCancelStrategicProject = (projectId: string) => {
    setGameState((prev) => cancelStrategicProject(prev, projectId));
    showToast('Projeto estratégico cancelado.');
  };

  const handleExecuteRoutineMaintenance = (facilityKey: keyof ClubFacilities) => {
    const res = executeRoutineMaintenance(latestGameStateRef.current, facilityKey);
    setGameState(res.state);
    showToast(res.message);
  };

  const handleUpsertObjective = (
    input: Parameters<typeof upsertInstitutionalObjective>[1],
  ) => {
    setGameState((prev) => upsertInstitutionalObjective(prev, input));
    showToast(`Objetivo institucional "${input.title}" salvo.`);
  };

  const handleRemoveObjective = (objectiveId: string) => {
    setGameState((prev) => removeInstitutionalObjective(prev, objectiveId));
    showToast('Objetivo institucional removido.');
  };

  const handleProposeYouthExpansion = () => {
    const current = latestGameStateRef.current;
    const c = current.clubs[current.userClubId];
    const cost = getYouthFacilityUpgradeCost(c);
    const nextLvl = Math.min(5, c.facilities.youth + 1);
    setGameState((prev) =>
      proposeStrategicProject(prev, {
        name: `Expansão da Academia de Base (Nível ${nextLvl}/5)`,
        description:
          'Proposta do Diretor da Base para ampliação estrutural de campos, alojamentos e captação.',
        proposerName: 'Diretor da Base',
        proposerRole: 'Categorias de Base',
        area: 'base',
        estimatedCost: cost,
        durationRounds: 3,
        expectedBenefits: '+1 Nível na Academia de Base · Amplia vagas e qualidade de formação.',
        targetEffect: { kind: 'youth_infrastructure_upgrade' },
        submitImmediately: true,
      }),
    );
    showToast(
      'Proposta de expansão da Base enviada para análise do CFO e aprovação do CEO em Finanças.',
    );
  };

  const handleStartNextSeason = () => {
    setGameState((prev) => {
      const next = startNextSeason(prev);
      latestGameStateRef.current = next;
      savedCareerRef.current = next;
      void persistSaveState(next);
      return next;
    });
    setActiveTab('overview');
    showToast(`Temporada ${gameState.season + 1} iniciada! Defina as metas e o orçamento.`);
  };

  const handleConfirmSeasonPlan = (plan: CEOSeasonPlanInput) => {
    setGameState((prev) => {
      const next = applyCEOSeasonPlan(prev, plan);
      latestGameStateRef.current = next;
      savedCareerRef.current = next;
      void persistSaveState(next);
      return next;
    });
    showToast(
      `Plano da Temporada ${gameState.season} definido: ${plan.objectives.length} metas · Transf. ${formatMoney(plan.transferBudget)} · Folha ${formatMoney(plan.wageBudget)}/sem.`,
    );
  };

  if (screen === 'title') {
    return (
      <TitleScreen
        leagues={gameState.leagues}
        clubs={gameState.clubs}
        hasSavedCareer={hasSavedCareer}
        onStartCareer={handleStartNewCareer}
        onStartCustomHometown={handleStartCustomHometown}
        onContinueCareer={handleContinueCareer}
      />
    );
  }

  const unreadNewsCount = (gameState.newsFeed || []).filter((n) => !n.read).length;
  const userStanding = leagueStandings.find((s) => s.clubId === userClub.id);

  const navItems: Array<{
    id: WorkspaceTab;
    label: string;
    group:
      | 'Principal'
      | 'Futebol & Campo'
      | 'Mercado & Finanças'
      | 'Governança & Clube'
      | 'Território & Dono';
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'overview', label: 'Hub do Clube', group: 'Principal', icon: LayoutDashboard },
    { id: 'calendar', label: 'Calendário', group: 'Principal', icon: Calendar },
    { id: 'squad', label: 'Elenco Principal', group: 'Futebol & Campo', icon: Users },
    { id: 'tactics', label: 'Diretrizes Táticas', group: 'Futebol & Campo', icon: Sliders },
    {
      id: 'youth',
      label: 'Categorias de Base',
      group: 'Futebol & Campo',
      icon: GraduationCap,
      badge: youthAlertsCount,
    },
    { id: 'stats', label: 'Ligas & Copas', group: 'Futebol & Campo', icon: BarChart3 },
    {
      id: 'transfers',
      label: 'Contratações',
      group: 'Mercado & Finanças',
      icon: ShoppingBag,
      badge: countPendingMarketDecisions(gameState),
    },
    { id: 'scouting', label: 'Olheiros', group: 'Mercado & Finanças', icon: Binoculars },
    { id: 'finances', label: 'Finanças', group: 'Mercado & Finanças', icon: DollarSign },
    {
      id: 'board_staff',
      label: 'Diretoria & Staff',
      group: 'Governança & Clube',
      icon: UserCheck,
      badge: gameState.proposals.length,
    },
    {
      id: 'infrastructure',
      label: 'Infraestrutura',
      group: 'Governança & Clube',
      icon: Landmark,
      badge: (gameState.governance?.projects || []).filter(
        (p) => p.status === 'aguardando_aprovacao' || p.status === 'proposto',
      ).length,
    },
    {
      id: 'conversations',
      label: 'Conversas',
      group: 'Governança & Clube',
      icon: MessageSquare,
      badge: countUrgentBehavioralAlerts(gameState),
    },
    {
      id: 'news',
      label: 'Imprensa',
      group: 'Governança & Clube',
      icon: Newspaper,
      badge: unreadNewsCount,
    },
    {
      id: 'hometown',
      label: 'Cidade',
      group: 'Território & Dono',
      icon: Building2,
    },
    {
      id: 'owner',
      label: 'Dono (Pessoa Física)',
      group: 'Território & Dono',
      icon: Crown,
    },
    { id: 'match_report', label: 'Relatório Pós-Jogo', group: 'Principal', icon: Activity },
  ];

  const drawerGroups: Array<
    | 'Principal'
    | 'Futebol & Campo'
    | 'Mercado & Finanças'
    | 'Governança & Clube'
    | 'Território & Dono'
  > = [
    'Principal',
    'Futebol & Campo',
    'Mercado & Finanças',
    'Governança & Clube',
    'Território & Dono',
  ];

  const desktopQuickLinks: Array<{ id: WorkspaceTab; label: string }> = [
    { id: 'overview', label: 'Hub' },
    { id: 'calendar', label: 'Calendário' },
    { id: 'squad', label: 'Elenco' },
    { id: 'transfers', label: 'Mercado' },
    { id: 'finances', label: 'Finanças' },
  ];

  const activeNavMeta = navItems.find((item) => item.id === activeTab);
  const isHub = activeTab === 'overview';
  const selectedReportFixture =
    (selectedReportFixtureId
      ? gameState.fixtures.find((f) => f.id === selectedReportFixtureId) || null
      : null) || gameState.lastMatchResult;

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F7F5] text-slate-900">
      {/* Clean Single-Row Top Bar */}
      <header className="h-[52px] md:h-14 px-3.5 sm:px-6 flex items-center justify-between gap-3 sticky top-0 z-30 border-b bg-white/95 backdrop-blur-md border-[#E2E8E5] text-slate-900">
        {/* Left Zone: Club Identity on Hub, or Back-to-Hub Breadcrumb on Sub-Pages */}
        <div className="flex items-center gap-2.5 min-w-0">
          {isHub ? (
            <>
              <ClubCrest
                shortName={userClub.shortName}
                primaryColor={userClub.primaryColor}
                secondaryColor={userClub.secondaryColor}
                size={28}
              />
              <span className="font-display font-bold text-sm sm:text-base text-slate-900 truncate whitespace-nowrap">
                {userClub.name}
              </span>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('overview');
                  setNavDrawerOpen(false);
                }}
                aria-label="Voltar ao Hub"
                className="min-h-[38px] px-2.5 sm:px-3 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 bg-[#F4F7F5] hover:bg-[#EDF2EF] border-[#E2E8E5] text-slate-800"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Hub</span>
              </button>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="font-display font-bold text-sm truncate text-slate-900">
                {activeNavMeta?.label || 'Clube'}
              </span>
            </>
          )}
        </div>

        {/* Center Zone (Desktop): Clean Single-Line Navigation Links */}
        <nav
          aria-label="Navegação principal"
          className="hidden lg:flex items-center gap-6 text-sm font-medium"
        >
          {desktopQuickLinks.map((link) => {
            const active = activeTab === link.id;
            return (
              <button
                key={link.id}
                type="button"
                onClick={() => {
                  setActiveTab(link.id);
                  setNavDrawerOpen(false);
                }}
                className={`py-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 border-b-2 ${
                  active
                    ? 'text-[#0F764A] border-[#0F764A] font-semibold'
                    : 'text-slate-600 border-transparent hover:text-slate-900'
                }`}
              >
                {link.label}
              </button>
            );
          })}
        </nav>

        {/* Right Zone: Desktop Drawer Trigger + Primary Match Action */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setNavDrawerOpen((open) => !open)}
            aria-label="Abrir menu de setores"
            className="hidden md:inline-flex min-h-[38px] px-3 py-1.5 rounded-lg bg-[#F4F7F5] hover:bg-[#EDF2EF] border border-[#E2E8E5] text-slate-800 text-xs font-semibold items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {navDrawerOpen ? <X className="w-3.5 h-3.5" /> : <Menu className="w-3.5 h-3.5" />}
            <span>Setores</span>
          </button>

          {activeTab === 'live_match' || activeTab === 'match_report' ? (
            <button
              type="button"
              onClick={() => {
                setActiveTab('overview');
                setNavDrawerOpen(false);
              }}
              className="min-h-[38px] px-3 sm:px-3.5 py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <SkipForward className="w-3.5 h-3.5" />
              Avançar
            </button>
          ) : nextFixture ? (
            <button
              type="button"
              onClick={handlePlayMatch}
              className="min-h-[38px] px-3 sm:px-3.5 py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span className="hidden sm:inline">Jogar vs</span>
              <span>{opponentClub?.shortName}</span>
            </button>
          ) : !isSeasonOver ? (
            <button
              type="button"
              onClick={handleSimulateRound}
              className="min-h-[38px] px-3 sm:px-3.5 py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <SkipForward className="w-3.5 h-3.5" />
              Avançar
            </button>
          ) : null}
        </div>
      </header>

      {/* Quick Navigation Drawer (Desktop & Mobile "Mais") */}
      {navDrawerOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex justify-end"
          onClick={() => setNavDrawerOpen(false)}
        >
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Navegação entre setores do clube"
            className="w-full max-w-xs bg-white border-l border-[#E2E8E5] h-full flex flex-col justify-between p-4 pb-safe shadow-2xl overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-5">
              <div className="flex items-center justify-between pb-3.5 border-b border-[#EDF2EF]">
                <div className="flex items-center gap-2.5 min-w-0">
                  <ClubCrest
                    shortName={userClub.shortName}
                    primaryColor={userClub.primaryColor}
                    secondaryColor={userClub.secondaryColor}
                    size={32}
                  />
                  <div className="min-w-0">
                    <div className="font-display font-bold text-sm text-slate-900 truncate">
                      {userClub.name}
                    </div>
                    <div className="text-xs text-slate-500 font-mono tabular-nums">
                      T{gameState.season} · S{Math.min(gameState.currentRound, gameState.totalRounds)}/{gameState.totalRounds} · {formatMoney(userClub.balance)}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setNavDrawerOpen(false)}
                  aria-label="Fechar menu"
                  className="min-h-[40px] min-w-[40px] rounded-lg bg-[#F4F7F5] hover:bg-[#EDF2EF] text-slate-700 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <nav className="space-y-4" aria-label="Setores do Clube">
                {drawerGroups.map((group) => {
                  const groupItems = navItems.filter((item) => item.group === group);
                  return (
                    <div key={group} className="space-y-1">
                      <div className="px-2.5 text-xs font-semibold text-slate-400">
                        {group}
                      </div>
                      {groupItems.map((item) => {
                        const Icon = item.icon;
                        const active = activeTab === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              setActiveTab(item.id);
                              setNavDrawerOpen(false);
                            }}
                            className={`w-full min-h-[44px] flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                              active
                                ? 'bg-[#E9F7F0] text-[#0F764A] font-semibold'
                                : 'text-slate-700 hover:bg-[#F4F7F5] hover:text-slate-900'
                            }`}
                          >
                            <span className="flex items-center gap-3">
                              <Icon
                                className={`w-4 h-4 shrink-0 ${
                                  active ? 'text-[#0F764A]' : 'text-slate-500'
                                }`}
                              />
                              {item.label}
                            </span>
                            {item.badge && item.badge > 0 ? (
                              <span
                                className={`text-xs font-mono font-bold tabular-nums ${
                                  active ? 'text-[#0F764A]' : 'text-amber-700'
                                }`}
                              >
                                {item.badge}
                              </span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </nav>
            </div>

            <div className="pt-4 mt-4 border-t border-[#EDF2EF]">
              <button
                type="button"
                onClick={() => {
                  setNavDrawerOpen(false);
                  setScreen('title');
                }}
                className="w-full min-h-[44px] flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[#F4F7F5] hover:bg-[#EDF2EF] border border-[#E2E8E5] text-xs font-semibold text-slate-800 cursor-pointer"
              >
                <Home className="w-4 h-4 text-slate-600" />
                Trocar de Clube
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Toast Notification */}
      {toastMsg && (
        <div className="fixed bottom-20 md:bottom-5 right-4 left-4 sm:left-auto z-50 bg-slate-900 text-white px-4 py-3 rounded-xl shadow-xl text-xs font-semibold text-center sm:text-left border border-slate-700">
          {toastMsg}
        </div>
      )}

      {/* Active View */}
      <main className="p-4 sm:p-6 lg:p-8 pb-24 md:pb-10 max-w-7xl w-full mx-auto flex-1">
        {activeTab === 'live_match' && (
          <LiveMatchView
            state={gameState}
            fixture={selectedReportFixture}
            onOpenFullReport={(fxId) => {
              setSelectedReportFixtureId(fxId);
              setActiveTab('match_report');
            }}
            onFinishToHub={() => setActiveTab('overview')}
          />
        )}

        {activeTab === 'match_report' && (
          <PostMatchReportView
            state={gameState}
            fixture={selectedReportFixture}
            onSelectFixture={(fxId) => setSelectedReportFixtureId(fxId)}
            onBackToHub={() => setActiveTab('overview')}
            onInspectPlayer={(playerId) => {
              const p = gameState.players[playerId];
              if (p) setInspectedPlayer(p);
            }}
            onOpenCalendar={() => setActiveTab('calendar')}
          />
        )}

        {activeTab === 'overview' && (
          <ClubHubView
            state={gameState}
            leagueName={userLeague?.name || 'Liga'}
            userRank={userRank}
            userStanding={userStanding}
            squadCount={userSquad.length}
            loanedOutCount={loanedOutPlayers.length}
            youthCount={userYouthPlayers.length}
            youthAlertsCount={youthAlertsCount}
            activeScoutsCount={gameState.scouts.length}
            scoutReportsCount={gameState.scoutReports.length}
            unreadNewsCount={unreadNewsCount}
            pendingProposalsCount={gameState.proposals.length}
            nextFixture={nextFixture}
            opponentClub={opponentClub}
            lastMatch={gameState.lastMatchResult}
            onNavigate={(tab) => {
              if (tab === 'board_staff') setBoardStaffInitialSubTab('desk');
              setActiveTab(tab);
            }}
            onOpenPresidentOffice={() =>
              handleOpenConversation('president', CLUB_PRESIDENT_CONTACT_ID)
            }
            onOpenStaffManagement={handleOpenStaffManagement}
            onOpenConversation={handleOpenConversation}
            onResolveProposal={handleResolveProposal}
            onApproveProject={handleApproveStrategicProject}
            onCancelProject={handleCancelStrategicProject}
            onRespondIncomingOffer={handleRespondIncomingOffer}
            onExerciseLoanOption={handleExerciseLoanOption}
            onDeclineLoanOption={handleDeclineLoanOption}
            onRequestAdjustment={(item) => {
              const categoryByKind = {
                executive_proposal: 'institutional_recommendations',
                strategic_project: 'infrastructure_investment',
                financial_policy_exception: 'budget_definition',
                market_action: 'player_signing',
                dressing_room_escalation: 'lineup_and_tactics',
              } as const;
              setGameState((prev) =>
                requestGovernanceAdjustment(prev, {
                  title: item.title,
                  category: categoryByKind[item.kind],
                  projectId: item.projectId,
                  requestedBy: item.requesterRole,
                  financialImpact: item.financialImpact,
                }),
              );
              showToast(`Ajuste registrado e encaminhado para "${item.title}".`);
              setActiveTab(item.targetTab);
            }}
            onMarkNewsRead={handleMarkNewsRead}
            onPlayMatch={handlePlayMatch}
            onOpenMatchReport={handleOpenMatchReport}
            onSimulateRound={handleSimulateRound}
            onSimulateToSeasonEnd={handleSimulateToSeasonEnd}
          />
        )}

        {activeTab === 'calendar' && (
          <CalendarView
            state={gameState}
            onNavigate={(tab) => setActiveTab(tab)}
            onPlayMatch={handlePlayMatch}
            onOpenMatchReport={handleOpenMatchReport}
            onSimulateRound={handleSimulateRound}
          />
        )}

          {activeTab === 'squad' && (
            <SquadView
              season={gameState.season}
              currentRound={gameState.currentRound}
              userClub={userClub}
              squad={userSquad}
              loanedOutPlayers={loanedOutPlayers}
              dressingRoom={gameState.behaviorSystem?.dressingRooms?.[userClub.id]}
              playersMap={gameState.players}
              coach={gameState.owner.coach}
              fitnessCoach={
                gameState.owner.staff.find(
                  (e) => e.role === 'Preparador Físico' || e.id === 'staff_fitness',
                ) ?? null
              }
              doctor={
                gameState.owner.staff.find(
                  (e) => e.role === 'Médico do Clube' || e.id === 'staff_doctor',
                ) ?? null
              }
              physio={
                gameState.owner.staff.find(
                  (e) => e.role === 'Fisioterapeuta' || e.id === 'staff_physio',
                ) ?? null
              }
              healthParkLevel={gameState.town?.projects?.healthPark ?? 0}
              lastMatchResult={gameState.lastMatchResult}
              fixtures={gameState.fixtures}
              worldSeed={gameState.worldSeed}
              onTalkToPlayer={(p) => handleOpenConversation('players', p.id)}
              onInspectPlayer={setInspectedPlayer}
            />
          )}

            {activeTab === 'youth' && (
              <YouthAcademyView
                state={gameState}
                club={userClub}
                initialSection={youthInitialSection}
                initialDevPlayerId={youthDevTargetPlayerId}
                onInspectPlayer={setInspectedPlayer}
                onMoveCategory={handleMoveYouthCategory}
                onPromotePlayer={handlePromoteYouth}
                onReleasePlayer={handleReleaseYouth}
                onOfferContract={handleOfferYouthContract}
                onUpgradeInfrastructure={() => handleUpgradeYouthInfrastructure(true)}
                onProposeYouthExpansion={handleProposeYouthExpansion}
                onUpdateStaffTier={handleUpdateYouthStaffTier}
                onAssignTrainingPlan={handleAssignYouthTrainingPlan}
                onStartSpecialProgram={handleStartYouthSpecialProgram}
                onTogglePartnership={handleTogglePartnership}
                onInvestPartnership={handleInvestPartnership}
                onToggleHireCaptureScout={handleToggleHireCaptureScout}
                onAssignCaptureScout={handleAssignCaptureScout}
                onOrganizeOpenTrial={handleOrganizeOpenTrial}
                onToggleTrackProspect={handleToggleTrackProspect}
                onInviteProspectToTrial={handleInviteProspectToTrial}
                onOfferAcademySpot={handleOfferAcademySpot}
              />
            )}

            {activeTab === 'news' && (
              <NewsView
                state={gameState}
                onPublishStatement={handlePublishBoardStatement}
                onMarkArticleRead={handleMarkNewsRead}
                onMarkAllRead={handleMarkAllNewsRead}
                onInspectPlayer={setInspectedPlayer}
                onOpenTab={setActiveTab}
                onDispatchAIOperation={handleDispatchAIOperation}
                getCareerSessionId={getCareerSessionId}
              />
            )}

            {activeTab === 'conversations' && (
              <ConversationsView
                state={gameState}
                squad={userSquad}
                youthSquad={userYouthPlayers}
                initialTarget={conversationTarget}
                onTalk={handlePresidentTalk}
                onStartChainedDialogue={handleStartChainedDialogue}
                onAdvanceChainedDialogue={handleAdvanceChainedDialogue}
                onDispatchAIOperation={handleDispatchAIOperation}
                getCareerSessionId={getCareerSessionId}
                onInspectPlayer={setInspectedPlayer}
                onOpenStaffMarket={handleOpenStaffManagement}
                onResolveLeaveRequest={(requestId, decision) => {
                  setGameState((prev) => {
                    if (!prev) return prev;
                    const res = resolvePersonalLeaveRequest(prev, requestId, {
                      ...decision,
                      decidedBy: 'ceo',
                    });
                    return res.resolved ? res.state : prev;
                  });
                }}
              />
            )}

            {activeTab === 'board_staff' && (
              <BoardAndStaffView
                state={gameState}
                initialSubTab={boardStaffInitialSubTab}
                onResolveProposal={handleResolveProposal}
                onHireCoach={handleHireCoach}
                onDismissCoach={handleDismissCoach}
                onDismissStaffMember={handleDismissStaffMember}
                onHireStaffMember={handleHireStaffMember}
                onHireScout={handleHireScout}
                onDismissScout={handleDismissScout}
                onRefreshStaffMarket={handleRefreshStaffMarket}
                onToggleDelegateCoach={handleToggleDelegateCoach}
                onOpenConversation={handleOpenConversation}
              />
            )}

            {activeTab === 'hometown' && (
              <HometownView
                state={gameState}
                onUpgradeTown={handleUpgradeTown}
                onOpenCaptureNetwork={() => {
                  setYouthInitialSection('capture');
                  setActiveTab('youth');
                }}
              />
            )}

            {activeTab === 'owner' && (
              <OwnerProfileView
                state={gameState}
                onBuyAsset={handleBuyAsset}
                onInjectCapital={handleInjectCapital}
                onPromoteHeir={handlePromoteHeir}
                onPassTorch={handlePassTorch}
              />
            )}

            {activeTab === 'tactics' && (
              <TacticsView
                season={gameState.season}
                currentRound={gameState.currentRound}
                club={userClub}
                squad={userSquad}
                playersMap={gameState.players}
                coach={gameState.owner.coach}
                fitnessCoach={
                  gameState.owner.staff.find(
                    (e) => e.role === 'Preparador Físico' || e.id === 'staff_fitness',
                  ) ?? null
                }
                doctor={
                  gameState.owner.staff.find(
                    (e) => e.role === 'Médico do Clube' || e.id === 'staff_doctor',
                  ) ?? null
                }
                physio={
                  gameState.owner.staff.find(
                    (e) => e.role === 'Fisioterapeuta' || e.id === 'staff_physio',
                  ) ?? null
                }
                healthParkLevel={gameState.town?.projects?.healthPark ?? 0}
                lastMatchResult={gameState.lastMatchResult}
                fixtures={gameState.fixtures}
                worldSeed={gameState.worldSeed}
                delegateCoach={gameState.owner.delegateLineupToCoach}
                onToggleDelegateCoach={handleToggleDelegateCoach}
                onTalkToCoach={() => handleOpenConversation('coach', COACH_CONTACT_ID)}
                onUpdateTactics={handleUpdateTactics}
                onPlayMatch={handlePlayMatch}
              />
            )}

            {activeTab === 'transfers' && (
              <TransfersView
                state={gameState}
                leagues={gameState.leagues}
                clubs={gameState.clubs}
                players={gameState.players}
                userClub={userClub}
                onInspectPlayer={setInspectedPlayer}
                onNegotiatePlayer={handleOpenNegotiation}
                onCancelNegotiation={handleCancelNegotiation}
                onToggleObservePlayer={handleToggleObservePlayer}
                onRequestScoutReport={handleRequestScoutReport}
                onExerciseLoanOption={handleExerciseLoanOption}
                onDeclineLoanOption={handleDeclineLoanOption}
                onRespondIncomingOffer={handleRespondIncomingOffer}
                onRespondAgentPitch={handleRespondAgentPitch}
              />
            )}

            {activeTab === 'scouting' && (
              <ScoutingView
                state={gameState}
                scouts={gameState.scouts}
                reports={gameState.scoutReports}
                players={gameState.players}
                clubs={gameState.clubs}
                userClub={userClub}
                onHireScout={handleHireScout}
                onDismissScout={handleDismissScout}
                onAssignScout={handleAssignScout}
                onCreateMission={handleCreateMission}
                onUpdateMission={handleUpdateMission}
                onCancelMission={handleCancelMission}
                onDeepenCandidateObservation={handleDeepenCandidateObservation}
                onDeepenReport={handleDeepenReport}
                onToggleShortlist={handleToggleShortlist}
                onToggleObservePlayer={handleToggleObservePlayer}
                onInspectPlayer={setInspectedPlayer}
                onNegotiatePlayer={handleOpenNegotiation}
              />
            )}

            {activeTab === 'infrastructure' && (
              <InfrastructureView
                state={gameState}
                club={userClub}
                onUpgradeFacility={handleUpgradeFacility}
                onProposeStrategicProject={handleProposeStrategicProject}
                onSubmitProjectForApproval={handleSubmitProjectForApproval}
                onApproveStrategicProject={handleApproveStrategicProject}
                onCancelStrategicProject={handleCancelStrategicProject}
                onOpenCity={() => setActiveTab('hometown')}
              />
            )}

            {activeTab === 'finances' && (
              <FinancesView
                state={gameState}
                club={userClub}
                squad={userSquad}
                players={gameState.players}
                clubs={gameState.clubs}
                scouts={gameState.scouts}
                records={gameState.finances}
                ecosystem={gameState.ecosystem}
                negotiations={gameState.negotiations}
                youthWeeklyCost={youthWeeklyCost}
                onReallocateBudget={handleReallocateBudget}
                onUpdateFinancialPolicy={handleUpdateFinancialPolicy}
                onUpsertObjective={handleUpsertObjective}
                onRemoveObjective={handleRemoveObjective}
              />
            )}

            {activeTab === 'stats' && (
              <StatsAndLeaguesView
                season={gameState.season}
                leagues={gameState.leagues}
                cups={gameState.cups}
                fixtures={gameState.fixtures}
                clubs={gameState.clubs}
                players={gameState.players}
                standings={gameState.standings}
                userClubId={userClub.id}
                ecosystem={gameState.ecosystem}
                onInspectPlayer={setInspectedPlayer}
              />
            )}
        </main>

      {/* Modals */}
      {inspectedPlayer && (() => {
        const currentPlayer = gameState.players[inspectedPlayer.id] || inspectedPlayer;
        return (
          <PlayerDetailModal
            state={gameState}
            player={currentPlayer}
            club={
              currentPlayer.clubId
                ? gameState.clubs[currentPlayer.clubId] || null
                : null
            }
            isUserPlayer={currentPlayer.clubId === userClub.id}
            onClose={() => setInspectedPlayer(null)}
            onOpenTransferModal={handleOpenNegotiation}
            onOpenLoanModal={(p, direction) =>
              setNegotiationTarget({ player: p, mode: 'loan', direction })
            }
            onExerciseLoanOption={handleExerciseLoanOption}
            onDeclineLoanOption={handleDeclineLoanOption}
            onToggleTransferList={handleToggleTransferList}
            onSellPlayer={handleSellPlayer}
            onTalkToPlayer={(p) => handleOpenConversation('players', p.id)}
            onToggleObservePlayer={handleToggleObservePlayer}
            onRequestScoutReport={handleRequestScoutReport}
            onPromoteYouth={handlePromoteYouth}
            onMoveYouthCategory={handleMoveYouthCategory}
            onReleaseYouth={handleReleaseYouth}
            onOfferYouthContract={handleOfferYouthContract}
            onAssignYouthTrainingPlan={handleAssignYouthTrainingPlan}
            onManageYouthDevelopment={(playerId) => {
              setYouthDevTargetPlayerId(playerId);
              setYouthInitialSection('development');
              setActiveTab('youth');
            }}
            onDispatchAIOperation={handleDispatchAIOperation}
            getCareerSessionId={getCareerSessionId}
          />
        );
      })()}

      {negotiationTarget && (() => {
        const targetPlayer =
          gameState.players[negotiationTarget.player.id] || negotiationTarget.player;
        return (
          <TransferNegotiationModal
            state={gameState}
            player={targetPlayer}
            sellingClub={
              targetPlayer.clubId
                ? gameState.clubs[targetPlayer.clubId] || null
                : null
            }
            buyingClub={userClub}
            clubs={gameState.clubs}
            ecosystemRules={gameState.ecosystem?.rules}
            initialMode={negotiationTarget.mode}
            loanDirection={negotiationTarget.direction}
            onClose={() => setNegotiationTarget(null)}
            onSubmitClubOffer={handleSubmitClubOffer}
            onSubmitPersonalOffer={handleSubmitPersonalOffer}
            onCancelNegotiation={handleCancelNegotiation}
            onCompleteLoan={handleCompleteLoan}
          />
        );
      })()}

      {isSeasonOver && seasonEndAward && activeTab !== 'match_report' && activeTab !== 'live_match' && (
        <SeasonEndModal
          season={gameState.season}
          award={seasonEndAward}
          userClub={userClub}
          userRank={userRank}
          squad={userSquad}
          onStartNextSeason={handleStartNextSeason}
        />
      )}

      {!isSeasonOver &&
        (gameState.governance?.seasonPlanCompletedSeason ?? 0) < gameState.season && (
          <SeasonPlanningModal
            key={`season_plan_${gameState.season}_${gameState.userClubId}`}
            state={gameState}
            onConfirm={handleConfirmSeasonPlan}
          />
        )}

      <UrgentCEODecisionsModal
        isOpen={urgentDecisionsModalOpen}
        decisions={blockingUrgentDecisions}
        currentRound={gameState.currentRound}
        clubPrimaryColor={userClub.primaryColor}
        clubSecondaryColor={userClub.secondaryColor}
        onClose={() => setUrgentDecisionsModalOpen(false)}
        onResolveProposal={handleResolveProposal}
        onApproveProject={handleApproveStrategicProject}
        onCancelProject={handleCancelStrategicProject}
        onRespondIncomingOffer={handleRespondIncomingOffer}
        onRespondAgentPitch={handleRespondAgentPitch}
        onExerciseLoanOption={handleExerciseLoanOption}
        onDeclineLoanOption={handleDeclineLoanOption}
        onNavigateToDecision={(item: CEOPendingDecisionItem) => {
          setUrgentDecisionsModalOpen(false);
          if (
            item.targetTab === 'conversations' &&
            item.conversationCategory &&
            item.conversationContactId
          ) {
            handleOpenConversation(item.conversationCategory, item.conversationContactId);
            return;
          }
          if (item.targetTab === 'board_staff') {
            setBoardStaffInitialSubTab('desk');
          }
          setActiveTab(item.targetTab);
        }}
      />

      {/* Mobile Bottom Tab Bar (Thumb-Zone Navigation, <=15% total sticky height) */}
      <nav
        aria-label="Navegação rápida mobile"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-[#E2E8E5] pb-safe"
      >
        <div className="grid grid-cols-5 h-[60px] items-center">
          {(
            [
              { id: 'overview', label: 'Hub', icon: LayoutDashboard },
              { id: 'squad', label: 'Elenco', icon: Users },
              { id: 'calendar', label: 'Agenda', icon: Calendar },
              { id: 'transfers', label: 'Mercado', icon: ShoppingBag },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setNavDrawerOpen(false);
                }}
                className={`h-full flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                  active ? 'text-[#0F764A] font-semibold' : 'text-slate-500'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[11px] leading-none">{item.label}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setNavDrawerOpen((open) => !open)}
            className={`h-full flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
              navDrawerOpen ? 'text-[#0F764A] font-semibold' : 'text-slate-500'
            }`}
          >
            <Menu className="w-5 h-5" />
            <span className="text-[11px] leading-none">Mais</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
