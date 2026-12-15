import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  Binoculars,
  Building2,
  DollarSign,
  GraduationCap,
  Home,
  LayoutDashboard,
  Menu,
  MessageSquare,
  Newspaper,
  Play,
  ShoppingBag,
  SkipForward,
  Sliders,
  X,
} from 'lucide-react';
import {
  BoardStatementType,
  CaptureOfferTier,
  ClubFacilities,
  ClubStaffCoach,
  ConversationCategory,
  CustomClubOptions,
  GameScreen,
  GameState,
  Player,
  PlayingProfile,
  Position,
  Scout,
  ScoutingRegion,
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
  executeTransfer,
  requestScoutReportForPlayer,
  sellUserPlayer,
  simulateMatchInstant,
  sortLeagueStandings,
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
  COACH_CONTACT_ID,
  createInitialConversations,
  executePresidentConversation,
} from './engine/presidentConversationEngine';
import {
  createEcosystemNewsArticle,
  createInitialNewsFeed,
  prependNewsArticles,
  publishBoardStatement,
} from './engine/newsEngine';
import { migrateGameStateIdentity } from './engine/playerIdentityEngine';
import { deepenExistingScoutReport } from './engine/scoutingEngine';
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
  loanPlayerToClub,
  migrateFootballEcosystemState,
} from './engine/footballEcosystemEngine';
import { formatMoney } from './utils/format';
import { TitleScreen } from './components/TitleScreen';
import { ClubCrest } from './components/ClubCrest';
import { OverviewAndSquadView } from './components/OverviewAndSquadView';
import { YouthAcademyView } from './components/YouthAcademyView';
import { NewsView } from './components/NewsView';
import { ConversationsView, ConversationTarget } from './components/ConversationsView';
import { HometownView } from './components/HometownView';
import { TacticsView } from './components/TacticsView';
import { Match3DView } from './components/Match3DView';
import { TransfersView } from './components/TransfersView';
import { ScoutingView } from './components/ScoutingView';
import { FinancesView } from './components/FinancesView';
import { StatsAndLeaguesView } from './components/StatsAndLeaguesView';
import { PlayerDetailModal } from './components/PlayerDetailModal';
import { TransferNegotiationModal } from './components/TransferNegotiationModal';
import { SeasonEndModal } from './components/SeasonEndModal';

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
      if (!Array.isArray(parsed.owner.staff) || parsed.owner.staff.length === 0) {
        parsed.owner.staff = createInitialClubStaff(isLowerTier);
      }
      if (parsed.owner.coach && parsed.owner.coach.trust === undefined) {
        parsed.owner.coach.trust = 76;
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
      return migrateFootballEcosystemState(
        migrateYouthDevelopmentState(
          migrateCaptureNetworkState(
            migrateYouthAcademyState(migrateGameStateIdentity(parsed)),
          ),
        ),
      );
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
  const [gameState, setGameState] = useState<GameState>(
    () => legacyInitial || createNewGameState('flamengo'),
  );
  const latestGameStateRef = useRef<GameState>(gameState);
  const [screen, setScreen] = useState<GameScreen>(() =>
    isAutostart ? 'playing' : 'title',
  );
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('overview');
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
  const [mobileMoreOpen, setMobileMoreOpen] = useState<boolean>(false);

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
  const handleStartNewCareer = (clubId: string) => {
    const careerSeed = (Math.floor(Math.random() * 1_900_000_000) + 1) ^ (Date.now() & 0x3fffffff);
    const fresh = createNewGameState(clubId, undefined, { worldSeed: Math.abs(careerSeed) || 1 });
    latestGameStateRef.current = fresh;
    savedCareerRef.current = fresh;
    setHasSavedCareer(true);
    void persistSaveState(fresh);
    setGameState(fresh);
    setScreen('playing');
    setActiveTab('overview');
  };

  const handleStartCustomHometown = (options: CustomClubOptions) => {
    const careerSeed = (Math.floor(Math.random() * 1_900_000_000) + 1) ^ (Date.now() & 0x3fffffff);
    const fresh = createNewGameState('hometown_fc', options, { worldSeed: Math.abs(careerSeed) || 1 });
    latestGameStateRef.current = fresh;
    savedCareerRef.current = fresh;
    setHasSavedCareer(true);
    void persistSaveState(fresh);
    setGameState(fresh);
    setScreen('playing');
    setActiveTab('hometown');
    showToast(`${options.clubName} fundado na Série D em ${options.cityName}!`);
  };

  const handleContinueCareer = () => {
    if (savedCareerRef.current) {
      setGameState(savedCareerRef.current);
    } else {
      void readSaveFromIndexedDB().then((idbSave) => {
        const recovered = idbSave || readLegacyLocalSave();
        if (recovered) {
          savedCareerRef.current = recovered;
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

  const handleSimulateRound = () => {
    if (isSeasonOver) return;
    setGameState((prev) => {
      const fx = prev.fixtures.find(
        (f) =>
          f.round === prev.currentRound &&
          !f.played &&
          (f.homeClubId === prev.userClubId || f.awayClubId === prev.userClubId),
      );
      if (!fx) return advanceRoundAndSimulateOthers(prev);
      const sim = simulateMatchInstant(fx, prev.clubs, prev.players);
      return advanceRoundAndSimulateOthers(prev, fx.id, sim);
    });
    showToast(`Semana ${gameState.currentRound} concluída!`);
  };

  const handleSimulateToSeasonEnd = () => {
    setGameState((prev) => {
      let working = prev;
      while (working.currentRound <= working.totalRounds) {
        const fx = working.fixtures.find(
          (f) =>
            f.round === working.currentRound &&
            !f.played &&
            (f.homeClubId === working.userClubId || f.awayClubId === working.userClubId),
        );
        if (fx) {
          const sim = simulateMatchInstant(fx, working.clubs, working.players);
          working = advanceRoundAndSimulateOthers(working, fx.id, sim);
        } else {
          working = advanceRoundAndSimulateOthers(working);
        }
      }
      return working;
    });
    setActiveTab('stats');
  };

  const handleFinishMatch3D = (
    result: ReturnType<typeof simulateMatchInstant>,
  ) => {
    if (!nextFixture) {
      setActiveTab('overview');
      return;
    }
    setGameState((prev) =>
      advanceRoundAndSimulateOthers(prev, nextFixture.id, result),
    );
    setActiveTab('overview');
    showToast(
      `Placar final salvo: ${result.homeGoals} - ${result.awayGoals}`,
    );
  };

  // Hometown FC Owner Handlers
  const handleUpgradeTown = (projectKey: keyof TownProjects) => {
    setGameState((prev) => upgradeTownProject(prev, projectKey));
  };

  const handleResolveProposal = (proposalId: string, approve: boolean) => {
    setGameState((prev) => resolveExecutiveProposal(prev, proposalId, approve));
  };

  const handleBuyAsset = (assetId: string) => {
    setGameState((prev) => buyOwnerAsset(prev, assetId));
  };

  const handleInjectCapital = (amount: number) => {
    setGameState((prev) => injectOwnerCapital(prev, amount));
  };

  const handleHireCoach = (coach: ClubStaffCoach) => {
    setGameState((prev) => hireClubCoach(prev, coach));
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

  const handlePublishBoardStatement = (statementType: BoardStatementType) => {
    const res = publishBoardStatement(gameState, statementType);
    if (res.error) {
      showToast(res.error);
      return;
    }
    setGameState(res.state);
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
  const handleCompleteTransfer = (
    playerId: string,
    fee: number,
    wage: number,
    years: number,
  ) => {
    const pName = gameState.players[playerId]?.name;
    setGameState((prev) => executeTransfer(prev, playerId, fee, wage, years));
    showToast(`${pName || 'Jogador'} contratado!`);
  };

  const handleCompleteLoan = (
    playerId: string,
    targetClubId: string,
    durationSeasons: 1 | 2,
    wageSharePct: number,
  ) => {
    const endSeason = gameState.season + durationSeasons - 1;
    const res = loanPlayerToClub({
      state: gameState,
      playerId,
      targetClubId,
      endSeason,
      wageSharePct,
    });
    if (!res.ok) {
      showToast(res.message);
      return;
    }
    const loanedPlayer = res.state.players[playerId];
    const originName = loanedPlayer.activeLoan?.originClubName || 'Clube';
    const destName = loanedPlayer.activeLoan?.loanClubName || 'Clube';
    const article = createEcosystemNewsArticle({
      id: `news_loan_s${gameState.season}_r${gameState.currentRound}_${playerId}`,
      season: gameState.season,
      round: gameState.currentRound,
      category: 'mercado',
      outlet: 'Portal Mercado FC',
      headline: `Empréstimo fechado: ${loanedPlayer.name} defenderá o ${destName}`,
      summary: `O ${originName} cedeu ${loanedPlayer.name} (${loanedPlayer.position}) ao ${destName} até o fim da Temporada ${endSeason}, com ${Math.round(wageSharePct * 100)}% do salário coberto pelo destino.`,
      relatedClubId: gameState.userClubId,
      relatedPlayerId: playerId,
    });
    setGameState({
      ...res.state,
      newsFeed: prependNewsArticles(res.state.newsFeed, [article]),
    });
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

  const handleReallocateBudget = (newTransfer: number, newWage: number) => {
    setGameState((prev) => ({
      ...prev,
      clubs: {
        ...prev.clubs,
        [prev.userClubId]: {
          ...prev.clubs[prev.userClubId],
          transferBudget: newTransfer,
          wageBudget: newWage,
        },
      },
    }));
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
    if (res.ok) setGameState(res.state);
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

  const handleUpgradeYouthInfrastructure = () => {
    const res = upgradeClubYouthInfrastructure(gameState);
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
    const res = investInGrassrootsPartnership(gameState, partnerId);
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

  const handleUpgradeFacility = (key: keyof ClubFacilities, cost: number) => {
    if (key === 'youth') {
      handleUpgradeYouthInfrastructure();
      return;
    }
    setGameState((prev) => {
      const c = prev.clubs[prev.userClubId];
      if (c.balance < cost || c.facilities[key] >= 5) return prev;
      return {
        ...prev,
        clubs: {
          ...prev.clubs,
          [c.id]: {
            ...c,
            balance: c.balance - cost,
            facilities: {
              ...c.facilities,
              [key]: c.facilities[key] + 1,
            },
          },
        },
        finances: [
          {
            id: `fin_fac_${key}_${Date.now()}`,
            round: prev.currentRound,
            season: prev.season,
            category: 'Infraestrutura',
            description: `Expansão de instalação (${key}) para nível ${c.facilities[key] + 1}`,
            amount: -cost,
          },
          ...prev.finances,
        ],
      };
    });
    showToast('Infraestrutura expandida com sucesso!');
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
    showToast(`Temporada ${gameState.season + 1} iniciada!`);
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

  const navItems: Array<{
    id: WorkspaceTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'overview', label: 'Elenco & Painel', icon: LayoutDashboard },
    {
      id: 'youth',
      label: 'Categorias de Base',
      icon: GraduationCap,
      badge: youthAlertsCount,
    },
    {
      id: 'news',
      label: 'Notícias',
      icon: Newspaper,
      badge: unreadNewsCount,
    },
    { id: 'conversations', label: 'Conversas', icon: MessageSquare },
    {
      id: 'hometown',
      label: 'Cidade & Dono',
      icon: Building2,
      badge: gameState.proposals.length,
    },
    { id: 'tactics', label: 'Diretrizes Táticas', icon: Sliders },
    { id: 'match3d', label: 'Assistir 3D', icon: Activity },
    { id: 'transfers', label: 'Contratações', icon: ShoppingBag },
    { id: 'scouting', label: 'Olheiros', icon: Binoculars },
    { id: 'finances', label: 'Finanças', icon: DollarSign },
    { id: 'stats', label: 'Ligas & Copas', icon: BarChart3 },
  ];

  const competitionLabel = nextFixture
    ? `${nextFixture.competitionName || userLeague?.name || ''} · ${nextFixture.stageName || ''}`
    : undefined;

  return (
    <div className="min-h-screen bg-[#0B1117] text-slate-100 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-60 lg:flex-col lg:fixed lg:inset-y-0 bg-[#0E151D] border-r border-white/10 z-30">
        <div className="p-4 border-b border-white/10 flex items-center gap-3">
          <ClubCrest
            shortName={userClub.shortName}
            primaryColor={userClub.primaryColor}
            secondaryColor={userClub.secondaryColor}
            size={38}
          />
          <div className="min-w-0">
            <div className="font-display font-bold text-sm text-white truncate">
              {userClub.name}
            </div>
            <div className="text-[11px] text-emerald-400 font-semibold truncate">
              {/^presidente$/i.test(gameState.owner.name.trim()) ? 'Presidente' : `Pres. ${gameState.owner.name}`}
            </div>
            <div className="text-[11px] text-slate-400 font-mono tabular-nums truncate">
              {userLeague?.name.replace('Brasileirão ', '')} · T{gameState.season} S{Math.min(gameState.currentRound, gameState.totalRounds)}/{gameState.totalRounds}
            </div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1" aria-label="Navegação do Clube">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-300 hover:bg-white/6 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="w-4 h-4 shrink-0" />
                  {item.label}
                </span>
                {item.badge && item.badge > 0 ? (
                  <span
                    className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded tabular-nums ${
                      active ? 'bg-white/20 text-white' : 'bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-white/10 space-y-2">
          <div className="bg-[#0B1117] rounded-lg p-2.5 text-[11px] font-mono tabular-nums space-y-1">
            <div className="flex justify-between">
              <span className="text-slate-400 font-sans">Caixa Clube</span>
              <span className="text-white font-bold">{formatMoney(userClub.balance)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400 font-sans">Verba Compras</span>
              <span className="text-emerald-400 font-bold">
                {formatMoney(userClub.transferBudget)}
              </span>
            </div>
            <div className="flex justify-between pt-1 border-t border-white/6">
              <span className="text-slate-400 font-sans">Patrimônio Dono</span>
              <span className="text-amber-300 font-bold">
                {formatMoney(gameState.owner.personalWealth)}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setScreen('title')}
            className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#141E28] hover:bg-[#1C2836] text-xs text-slate-300 cursor-pointer"
          >
            <Home className="w-3.5 h-3.5" />
            Trocar de Clube
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-60 flex flex-col min-w-0">
        {/* Top Action Bar */}
        <header className="h-14 bg-[#0E151D] border-b border-white/10 px-3 sm:px-4 lg:px-6 flex items-center justify-between gap-2.5 sticky top-0 z-20">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="lg:hidden shrink-0">
              <ClubCrest
                shortName={userClub.shortName}
                primaryColor={userClub.primaryColor}
                secondaryColor={userClub.secondaryColor}
                size={28}
              />
            </span>
            <div className="min-w-0">
              <div className="font-display font-bold text-sm text-white truncate flex items-center gap-1.5">
                <span className="lg:hidden">{userClub.shortName}</span>
                <span className="hidden lg:inline">Tática Pro 3D</span>
                <span className="lg:hidden text-[11px] font-mono text-emerald-400 font-semibold">
                  · {userRank}º
                </span>
              </div>
              <div className="lg:hidden text-[10px] text-slate-400 font-mono tabular-nums truncate">
                S{Math.min(gameState.currentRound, gameState.totalRounds)}/{gameState.totalRounds} · {formatMoney(userClub.balance)}
              </div>
            </div>
            <span className="hidden lg:inline text-xs text-slate-400 truncate">
              · {userClub.name} ({userLeague?.name} · {userRank}º)
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {activeTab === 'match3d' ? (
              <button
                type="button"
                onClick={() => setActiveTab('overview')}
                className="lg:hidden px-3 py-1.5 rounded-lg bg-[#19232E] border border-white/10 text-slate-200 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                Voltar ao Painel
              </button>
            ) : nextFixture ? (
              <button
                type="button"
                onClick={() => setActiveTab('match3d')}
                className="px-3 sm:px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span className="hidden sm:inline">Assistir vs</span>
                <span className="sm:hidden">Jogar</span>
                <span>{opponentClub?.shortName}</span>
              </button>
            ) : !isSeasonOver ? (
              <button
                type="button"
                onClick={handleSimulateRound}
                className="px-3 sm:px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <SkipForward className="w-3.5 h-3.5" />
                Avançar
              </button>
            ) : null}
          </div>
        </header>

        {/* Mobile Bottom Navigation Bar */}
        {activeTab !== 'match3d' && (
          <nav
            className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-[#0E151D]/95 backdrop-blur-md border-t border-white/10 px-1 pt-1.5 pb-[max(0.45rem,env(safe-area-inset-bottom))] grid grid-cols-5 gap-1"
            aria-label="Menu Principal Mobile"
          >
            {(
              [
                { id: 'overview', label: 'Painel', icon: LayoutDashboard },
                { id: 'hometown', label: 'Cidade', icon: Building2, badge: gameState.proposals.length },
                { id: 'tactics', label: 'Táticas', icon: Sliders },
                { id: 'match3d', label: '3D', icon: Activity },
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
                    setMobileMoreOpen(false);
                  }}
                  className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-lg text-[10px] font-semibold transition-colors cursor-pointer ${
                    active ? 'text-emerald-400 bg-emerald-500/12' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{item.label}</span>
                  {'badge' in item && item.badge && item.badge > 0 ? (
                    <span className="absolute top-1 right-2.5 min-w-[15px] h-[15px] px-1 rounded-full bg-amber-500 text-[#0B1117] text-[9px] font-bold flex items-center justify-center tabular-nums">
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => setMobileMoreOpen((o) => !o)}
              className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-lg text-[10px] font-semibold transition-colors cursor-pointer ${
                mobileMoreOpen ||
                ['youth', 'news', 'conversations', 'transfers', 'scouting', 'finances', 'stats'].includes(activeTab)
                  ? 'text-emerald-400 bg-emerald-500/12'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {mobileMoreOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
              <span>Mais</span>
              {unreadNewsCount > 0 && (
                <span className="absolute top-1 right-2.5 min-w-[15px] h-[15px] px-1 rounded-full bg-emerald-500 text-[#0B1117] text-[9px] font-bold flex items-center justify-center tabular-nums">
                  {unreadNewsCount}
                </span>
              )}
            </button>
          </nav>
        )}

        {/* Mobile "Mais" Drawer Sheet */}
        {mobileMoreOpen && activeTab !== 'match3d' && (
          <div
            className="lg:hidden fixed inset-0 z-25 bg-black/65 flex items-end"
            onClick={() => setMobileMoreOpen(false)}
          >
            <div
              className="w-full bg-[#121A22] border-t border-white/15 rounded-t-2xl p-4 pb-24 space-y-4 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  Menu do Clube · {userClub.name}
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMoreOpen(false)}
                  aria-label="Fechar menu"
                  className="p-1.5 rounded-lg bg-[#19232E] text-slate-300 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2">
                {navItems
                  .filter((i) => !['overview', 'hometown', 'tactics', 'match3d'].includes(i.id))
                  .map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setActiveTab(item.id);
                          setMobileMoreOpen(false);
                        }}
                        className={`relative flex flex-col items-center justify-center gap-1.5 p-3 rounded-xl border text-xs font-semibold cursor-pointer ${
                          active
                            ? 'bg-emerald-600/20 border-emerald-500/50 text-emerald-300'
                            : 'bg-[#0E151D] border-white/8 text-slate-200'
                        }`}
                      >
                        <Icon className="w-4 h-4 text-emerald-400" />
                        <span className="text-[11px] text-center leading-tight">{item.label}</span>
                        {item.badge && item.badge > 0 ? (
                          <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-full bg-amber-500 text-[#0B1117] text-[9px] font-bold tabular-nums">
                            {item.badge}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
              </div>

              <div className="grid grid-cols-3 gap-2 bg-[#0B1117] border border-white/8 rounded-xl p-3 text-[11px] font-mono tabular-nums">
                <div>
                  <div className="text-slate-400 font-sans text-[10px]">Caixa</div>
                  <div className="text-white font-bold">{formatMoney(userClub.balance)}</div>
                </div>
                <div>
                  <div className="text-slate-400 font-sans text-[10px]">Transferências</div>
                  <div className="text-emerald-400 font-bold">{formatMoney(userClub.transferBudget)}</div>
                </div>
                <div>
                  <div className="text-slate-400 font-sans text-[10px]">Patrimônio</div>
                  <div className="text-amber-300 font-bold">{formatMoney(gameState.owner.personalWealth)}</div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setMobileMoreOpen(false);
                  setScreen('title');
                }}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[#19232E] border border-white/10 text-xs font-semibold text-slate-200 cursor-pointer"
              >
                <Home className="w-4 h-4" />
                Trocar de Clube
              </button>
            </div>
          </div>
        )}

        {/* Toast Notification */}
        {toastMsg && (
          <div className="fixed bottom-20 lg:bottom-5 right-4 left-4 sm:left-auto z-50 bg-[#121A22] border border-emerald-500/50 text-emerald-200 px-4 py-2.5 rounded-xl shadow-xl text-xs font-semibold text-center sm:text-left">
            {toastMsg}
          </div>
        )}

        {/* Active View */}
        {activeTab === 'match3d' ? (
          nextFixture && opponentClub ? (
            <Match3DView
              key={nextFixture.id}
              homeClub={gameState.clubs[nextFixture.homeClubId]}
              awayClub={gameState.clubs[nextFixture.awayClubId]}
              userClubId={userClub.id}
              competitionLabel={competitionLabel}
              players={gameState.players}
              onMatchFinish={handleFinishMatch3D}
              onUpdateUserTactics={handleUpdateTactics}
            />
          ) : (
            <div className="p-8 text-center space-y-4">
              <div className="text-base font-bold text-white">
                {isSeasonOver
                  ? `Temporada ${gameState.season} Concluída`
                  : `Semana ${gameState.currentRound} — Rodada de Copas sem jogo do ${userClub.shortName}`}
              </div>
              <p className="text-xs text-slate-400">
                {isSeasonOver
                  ? 'Confira o relatório de fim de temporada e inicie a próxima época.'
                  : 'Avance a semana para simular os mata-matas paralelos e ir para a próxima partida do seu clube.'}
              </p>
              {!isSeasonOver && (
                <button
                  type="button"
                  onClick={handleSimulateRound}
                  className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg cursor-pointer"
                >
                  Avançar Semana
                </button>
              )}
            </div>
          )
        ) : (
          <main className="p-3.5 sm:p-6 pb-24 lg:pb-6 max-w-7xl w-full mx-auto flex-1">
            {activeTab === 'overview' && (
              <OverviewAndSquadView
                season={gameState.season}
                currentRound={gameState.currentRound}
                totalRounds={gameState.totalRounds}
                userClub={userClub}
                leagueName={userLeague?.name || 'Liga'}
                squad={userSquad}
                loanedOutPlayers={loanedOutPlayers}
                nextFixture={nextFixture}
                opponentClub={opponentClub}
                lastMatch={gameState.lastMatchResult}
                clubs={gameState.clubs}
                leagueStandings={leagueStandings}
                town={gameState.town}
                ownerName={gameState.owner.name}
                coachName={gameState.owner.coach.name}
                pendingProposalsCount={gameState.proposals.length}
                delegateCoach={gameState.owner.delegateLineupToCoach}
                newsFeed={gameState.newsFeed || []}
                onPlayMatch3D={() => setActiveTab('match3d')}
                onSimulateRound={handleSimulateRound}
                onSimulateToSeasonEnd={handleSimulateToSeasonEnd}
                onOpenHometown={() => setActiveTab('hometown')}
                onOpenConversations={() => setActiveTab('conversations')}
                onOpenNews={() => setActiveTab('news')}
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
                onUpgradeInfrastructure={handleUpgradeYouthInfrastructure}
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
              />
            )}

            {activeTab === 'conversations' && (
              <ConversationsView
                state={gameState}
                squad={userSquad}
                initialTarget={conversationTarget}
                onTalk={handlePresidentTalk}
                onInspectPlayer={setInspectedPlayer}
                onOpenStaffMarket={() => setActiveTab('hometown')}
              />
            )}

            {activeTab === 'hometown' && (
              <HometownView
                state={gameState}
                onUpgradeTown={handleUpgradeTown}
                onResolveProposal={handleResolveProposal}
                onBuyAsset={handleBuyAsset}
                onInjectCapital={handleInjectCapital}
                onHireCoach={handleHireCoach}
                onToggleDelegateCoach={handleToggleDelegateCoach}
                onPromoteHeir={handlePromoteHeir}
                onPassTorch={handlePassTorch}
                onOpenConversation={handleOpenConversation}
                onOpenCaptureNetwork={() => {
                  setYouthInitialSection('capture');
                  setActiveTab('youth');
                }}
              />
            )}

            {activeTab === 'tactics' && (
              <TacticsView
                club={userClub}
                squad={userSquad}
                playersMap={gameState.players}
                coach={gameState.owner.coach}
                delegateCoach={gameState.owner.delegateLineupToCoach}
                onToggleDelegateCoach={handleToggleDelegateCoach}
                onTalkToCoach={() => handleOpenConversation('coach', COACH_CONTACT_ID)}
                onUpdateTactics={handleUpdateTactics}
                onStartMatch3D={() => setActiveTab('match3d')}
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
                onNegotiatePlayer={(p) =>
                  setNegotiationTarget({ player: p, mode: 'transfer', direction: 'in' })
                }
                onToggleObservePlayer={handleToggleObservePlayer}
                onRequestScoutReport={handleRequestScoutReport}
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
                onAssignScout={handleAssignScout}
                onDeepenReport={handleDeepenReport}
                onToggleShortlist={handleToggleShortlist}
                onToggleObservePlayer={handleToggleObservePlayer}
                onInspectPlayer={setInspectedPlayer}
                onNegotiatePlayer={(p) =>
                  setNegotiationTarget({ player: p, mode: 'transfer', direction: 'in' })
                }
              />
            )}

            {activeTab === 'finances' && (
              <FinancesView
                club={userClub}
                squad={userSquad}
                players={gameState.players}
                scouts={gameState.scouts}
                records={gameState.finances}
                ecosystem={gameState.ecosystem}
                youthWeeklyCost={youthWeeklyCost}
                onReallocateBudget={handleReallocateBudget}
                onUpgradeFacility={handleUpgradeFacility}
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
        )}
      </div>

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
            onOpenTransferModal={(p) =>
              setNegotiationTarget({ player: p, mode: 'transfer', direction: 'in' })
            }
            onOpenLoanModal={(p, direction) =>
              setNegotiationTarget({ player: p, mode: 'loan', direction })
            }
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
            onCompleteTransfer={handleCompleteTransfer}
            onCompleteLoan={handleCompleteLoan}
          />
        );
      })()}

      {isSeasonOver && seasonEndAward && activeTab !== 'match3d' && (
        <SeasonEndModal
          season={gameState.season}
          award={seasonEndAward}
          userClub={userClub}
          userRank={userRank}
          squad={userSquad}
          onStartNextSeason={handleStartNextSeason}
        />
      )}
    </div>
  );
}
