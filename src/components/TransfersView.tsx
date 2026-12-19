import React, { useMemo, useState } from 'react';
import {
  AutonomousMarketMove,
  Club,
  GameState,
  IncomingTransferOffer,
  League,
  Player,
  PlayingProfile,
  Position,
  TransferWindowId,
} from '../types/game';
import { formatMoney } from '../utils/format';
import { getPlayerVisibilityAssessment } from '../engine/scoutingEngine';
import { PROXIMITY_SIGNAL_LABELS } from '../engine/negotiationEngine';
import {
  describeLoanObligationProgress,
  LOAN_TYPE_LABELS,
} from '../engine/loanEngine';
import {
  computeMarketValuation,
  getTransferWindowStatus,
} from '../engine/autonomousMarketEngine';
import { isUnattachedYouth, isYouthAcademyPlayer } from '../engine/worldPopulationEngine';
import {
  ArrowLeftRight,
  Binoculars,
  Briefcase,
  CalendarClock,
  Check,
  Eye,
  Globe,
  Handshake,
  Inbox,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';

interface TransfersViewProps {
  state: GameState;
  leagues: League[];
  clubs: Record<string, Club>;
  players: Record<string, Player>;
  userClub: Club;
  onInspectPlayer: (player: Player) => void;
  onNegotiatePlayer: (player: Player) => void;
  onCancelNegotiation?: (playerId: string) => void;
  onToggleObservePlayer: (playerId: string) => void;
  onRequestScoutReport: (playerId: string) => void;
  onExerciseLoanOption?: (playerId: string) => void;
  onDeclineLoanOption?: (playerId: string) => void;
  onRespondIncomingOffer?: (
    offerId: string,
    action: 'accept' | 'reject' | 'counter',
    counterTerms?: {
      upfrontFee: number;
      installmentsTotal: number;
      sellOnPct: number;
    },
  ) => void;
  onRespondAgentPitch?: (pitchId: string, action: 'accept' | 'decline') => void;
}

type MarketSubTab = 'hub' | 'explore' | 'world';

const POSITIONS: Array<'ALL' | Position> = [
  'ALL',
  'GOL',
  'ZAG',
  'LD',
  'LE',
  'VOL',
  'MC',
  'MEI',
  'PD',
  'PE',
  'ATA',
];

const PROFILES: Array<'ALL' | PlayingProfile> = [
  'ALL',
  'Goleiro Líbero',
  'Goleiro Clássico',
  'Zagueiro Destruidor',
  'Zagueiro Construtor',
  'Zagueiro de Antecipação',
  'Lateral Ofensivo',
  'Lateral Defensivo',
  'Volante Marcador',
  'Volante Construtor',
  'Box-to-Box',
  'Armador',
  'Ponta Driblador',
  'Ponta Velocista',
  'Centroavante de Referência',
  'Atacante Móvel',
  'Finalizador',
];

const MOVE_KIND_META: Record<
  AutonomousMarketMove['kind'],
  { label: string; badgeClass: string }
> = {
  compra: { label: 'Transferência', badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  livre: { label: 'Livre', badgeClass: 'bg-sky-50 text-sky-700 border-sky-200' },
  emprestimo: { label: 'Empréstimo', badgeClass: 'bg-amber-50 text-amber-700 border-amber-200' },
  renovacao: { label: 'Renovação', badgeClass: 'bg-slate-100 text-slate-700 border-slate-200' },
  liberacao: { label: 'Liberação', badgeClass: 'bg-rose-50 text-rose-700 border-rose-200' },
  promocao_base: { label: 'Base', badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
};

export const TransfersView: React.FC<TransfersViewProps> = ({
  state,
  leagues,
  clubs,
  players,
  userClub,
  onInspectPlayer,
  onNegotiatePlayer,
  onCancelNegotiation,
  onToggleObservePlayer,
  onRequestScoutReport,
  onExerciseLoanOption,
  onDeclineLoanOption,
  onRespondIncomingOffer,
  onRespondAgentPitch,
}) => {
  const windowStatus = useMemo(
    () => getTransferWindowStatus(state.currentRound, state.totalRounds || 32),
    [state.currentRound, state.totalRounds],
  );

  const market = state.autonomousMarket;
  const activeIncomingOffers = useMemo(
    () =>
      (market?.incomingOffers || []).filter(
        (o) => o.status === 'pendente' || o.status === 'contraproposta',
      ),
    [market?.incomingOffers],
  );
  const recentResolvedOffers = useMemo(
    () =>
      (market?.incomingOffers || [])
        .filter((o) => o.status === 'concluida' || o.status === 'recusada_jogador')
        .slice(0, 3),
    [market?.incomingOffers],
  );
  const pendingPitches = useMemo(
    () => (market?.agentPitches || []).filter((p) => p.status === 'pendente'),
    [market?.agentPitches],
  );

  const activeSessions = useMemo(
    () =>
      Object.values(state.negotiations?.sessions || {}).filter(
        (s) =>
          (s.stage === 'clube' || s.stage === 'pessoal') &&
          players[s.playerId] &&
          players[s.playerId].clubId !== userClub.id,
      ),
    [state.negotiations?.sessions, players, userClub.id],
  );

  const userLoans = useMemo(
    () =>
      Object.values(players).filter(
        (p) =>
          p.careerStatus !== 'retired' &&
          p.activeLoan &&
          (p.activeLoan.loanClubId === userClub.id || p.activeLoan.originClubId === userClub.id),
      ),
    [players, userClub.id],
  );

  const urgentDecisionsCount = activeIncomingOffers.length + pendingPitches.length;

  const [subTab, setSubTab] = useState<MarketSubTab>(() =>
    urgentDecisionsCount > 0 || activeSessions.length > 0 ? 'hub' : 'explore',
  );
  const [counterOfferId, setCounterOfferId] = useState<string | null>(null);
  const [counterUpfront, setCounterUpfront] = useState<number>(0);
  const [counterInstallments, setCounterInstallments] = useState<number>(0);
  const [counterSellOn, setCounterSellOn] = useState<number>(10);

  // Explore tab filters
  const [search, setSearch] = useState('');
  const [leagueFilter, setLeagueFilter] = useState<string>('ALL');
  const [posFilter, setPosFilter] = useState<'ALL' | Position>('ALL');
  const [profileFilter, setProfileFilter] = useState<'ALL' | PlayingProfile>('ALL');
  const [intelFilter, setIntelFilter] = useState<'ALL' | 'SCOUTED' | 'OBSERVED'>('ALL');
  const [maxAge, setMaxAge] = useState<number>(36);
  const [onlyListed, setOnlyListed] = useState<boolean>(false);
  const [showMobileFilters, setShowMobileFilters] = useState<boolean>(false);

  // World moves tab filters
  const [windowFilter, setWindowFilter] = useState<'ALL' | TransferWindowId | 'fora_janela'>('ALL');
  const [onlyUserMoves, setOnlyUserMoves] = useState<boolean>(false);

  const activeFiltersCount =
    (leagueFilter !== 'ALL' ? 1 : 0) +
    (posFilter !== 'ALL' ? 1 : 0) +
    (profileFilter !== 'ALL' ? 1 : 0) +
    (intelFilter !== 'ALL' ? 1 : 0) +
    (maxAge !== 36 ? 1 : 0) +
    (onlyListed ? 1 : 0);

  const scoutedIds = useMemo(
    () => new Set(state.scoutReports.map((r) => r.playerId)),
    [state.scoutReports],
  );
  const observedIds = useMemo(
    () => new Set(state.observedPlayerIds || []),
    [state.observedPlayerIds],
  );

  const filteredPlayers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return Object.values(players)
      .filter((p) => {
        if (p.careerStatus === 'retired') return false;
        if (isUnattachedYouth(p)) return false;
        if (isYouthAcademyPlayer(p) && p.age < 17) return false;
        if (p.clubId === userClub.id) return false;
        if (onlyListed && !p.isTransferListed && !p.transferRequested) return false;
        if (posFilter !== 'ALL' && p.position !== posFilter && !p.secondaryPositions?.includes(posFilter)) {
          return false;
        }
        if (p.age > maxAge) return false;
        if (intelFilter === 'SCOUTED' && !scoutedIds.has(p.id) && !state.observerReports?.[p.id]) {
          return false;
        }
        if (intelFilter === 'OBSERVED' && !observedIds.has(p.id)) {
          return false;
        }
        if (profileFilter !== 'ALL') {
          const hasIntel = scoutedIds.has(p.id) || Boolean(state.observerReports?.[p.id]);
          if (!hasIntel || p.playingProfile !== profileFilter) return false;
        }
        if (leagueFilter === 'FREE') {
          if (p.clubId !== null) return false;
        } else if (leagueFilter !== 'ALL') {
          const c = p.clubId ? clubs[p.clubId] : null;
          if (!c || c.leagueId !== leagueFilter) return false;
        }
        if (q) {
          const clubName = p.clubId ? clubs[p.clubId]?.name.toLowerCase() || '' : '';
          if (
            !p.name.toLowerCase().includes(q) &&
            !p.nationality.toLowerCase().includes(q) &&
            !clubName.includes(q)
          ) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => {
        const aIntel = observedIds.has(a.id) ? 2 : scoutedIds.has(a.id) ? 1 : 0;
        const bIntel = observedIds.has(b.id) ? 2 : scoutedIds.has(b.id) ? 1 : 0;
        if (aIntel !== bIntel) return bIntel - aIntel;
        return b.marketValue - a.marketValue;
      })
      .slice(0, 60);
  }, [
    players,
    userClub.id,
    onlyListed,
    posFilter,
    maxAge,
    intelFilter,
    profileFilter,
    leagueFilter,
    search,
    clubs,
    scoutedIds,
    observedIds,
    state.observerReports,
  ]);

  const filteredWorldMoves = useMemo(() => {
    const all = market?.moves || [];
    return all.filter((m) => {
      if (windowFilter !== 'ALL' && m.windowId !== windowFilter) return false;
      if (onlyUserMoves && !m.involvesUser) return false;
      return true;
    });
  }, [market?.moves, windowFilter, onlyUserMoves]);

  const windowStats = useMemo(() => {
    const list = filteredWorldMoves;
    const totalVolume = list.reduce((s, m) => s + m.agreedFee, 0);
    const buys = list.filter((m) => m.kind === 'compra').length;
    const loans = list.filter((m) => m.kind === 'emprestimo').length;
    const frees = list.filter((m) => m.kind === 'livre').length;
    return { count: list.length, totalVolume, buys, loans, frees };
  }, [filteredWorldMoves]);

  const openCounterEditor = (offer: IncomingTransferOffer) => {
    setCounterOfferId(offer.id);
    setCounterUpfront(Math.round(offer.upfrontFee * 1.15 / 50_000) * 50_000);
    setCounterInstallments(offer.installmentsTotal);
    setCounterSellOn(Math.min(20, Math.max(offer.sellOnPct, 10)));
  };

  const windowProgress = useMemo(() => {
    const safeRound = Math.max(1, Math.min(state.totalRounds || 32, state.currentRound));
    if (windowStatus.isOpen && windowStatus.activeWindow) {
      const totalWeeks = Math.max(
        1,
        windowStatus.activeWindow.endRound - windowStatus.activeWindow.startRound + 1,
      );
      const remainingWeeks = windowStatus.roundsRemaining + 1;
      const pct = Math.max(10, Math.min(100, Math.round((remainingWeeks / totalWeeks) * 100)));
      const label =
        windowStatus.roundsRemaining === 0
          ? 'Última semana'
          : `Faltam ${windowStatus.roundsRemaining} ${
              windowStatus.roundsRemaining === 1 ? 'semana' : 'semanas'
            }`;
      return {
        pct,
        label,
        isLastWeek: windowStatus.roundsRemaining === 0,
      };
    }

    const wait = Math.max(1, windowStatus.roundsUntilNext);
    const closedSpan = safeRound < 16 ? 9 : 11;
    const pct = Math.max(10, Math.min(100, Math.round((wait / closedSpan) * 100)));
    return {
      pct,
      label: `Abre em ${wait} ${wait === 1 ? 'semana' : 'semanas'}`,
      isLastWeek: false,
    };
  }, [state.currentRound, state.totalRounds, windowStatus]);

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Header & Budget Summary */}
      <div className="flex flex-wrap items-start justify-between gap-3 sm:gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
            Central do Mercado
          </h1>
          <p className="text-xs text-slate-600 mt-0.5">
            Mercado vivo com janelas oficiais, propostas de outros clubes, empresários ativos e movimentações autônomas.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="bg-white border border-[#E2E8E5] rounded-lg px-3.5 py-2 font-mono tabular-nums text-xs">
            <span className="text-slate-500 font-sans mr-2">Orçamento:</span>
            <span className="font-bold text-emerald-700">
              {formatMoney(userClub.transferBudget)}
            </span>
          </div>
          <div className="bg-white border border-[#E2E8E5] rounded-lg px-3.5 py-2 font-mono tabular-nums text-xs">
            <span className="text-slate-500 font-sans mr-2">Caixa:</span>
            <span className="font-bold text-slate-900">{formatMoney(userClub.balance)}</span>
          </div>
        </div>
      </div>

      {/* Transfer Window Status Banner */}
      <div
        className={`rounded-xl border px-3.5 sm:px-4 py-3 space-y-2.5 ${
          windowStatus.isOpen
            ? 'bg-[#E9F7F0] border-[#B8E6CF] text-slate-900'
            : 'bg-white border-[#E2E8E5] text-slate-800'
        }`}
      >
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <CalendarClock
              className={`w-4 h-4 shrink-0 ${
                windowStatus.isOpen ? 'text-[#0F764A]' : 'text-slate-500'
              }`}
            />
            <span className="text-xs sm:text-sm font-bold text-slate-900 truncate">
              {windowStatus.isOpen ? 'Janela Aberta' : 'Janela Fechada'}
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <span
              className={`text-[11px] font-mono font-semibold tabular-nums ${
                windowProgress.isLastWeek
                  ? 'text-amber-700'
                  : windowStatus.isOpen
                    ? 'text-[#0F764A]'
                    : 'text-slate-600'
              }`}
            >
              {windowProgress.label}
            </span>
            {!windowStatus.isOpen && (
              <button
                type="button"
                onClick={() => {
                  setLeagueFilter('FREE');
                  setSubTab('explore');
                }}
                className="px-2.5 py-1 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
              >
                Ver Livres
              </button>
            )}
          </div>
        </div>

        <div
          className={`h-2 w-full rounded-full overflow-hidden ${
            windowStatus.isOpen ? 'bg-[#0F764A]/15' : 'bg-slate-200'
          }`}
          role="progressbar"
          aria-valuenow={windowProgress.pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={windowProgress.label}
        >
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              windowStatus.isOpen
                ? windowProgress.isLastWeek
                  ? 'bg-amber-500'
                  : 'bg-[#0F764A]'
                : 'bg-slate-400'
            }`}
            style={{ width: `${windowProgress.pct}%` }}
          />
        </div>
      </div>

      {/* Clean Market Sub-Navigation */}
      <div
        role="tablist"
        aria-label="Seções do mercado"
        className="bg-[#E9EFEA] border border-[#DCE5DF] rounded-xl p-1 grid grid-cols-3 sm:inline-flex items-center gap-1 w-full sm:w-auto"
      >
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'hub'}
          onClick={() => setSubTab('hub')}
          className={`min-h-[44px] sm:min-h-[38px] px-2 sm:px-3.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
            subTab === 'hub'
              ? 'bg-[#0F764A] text-white shadow-xs'
              : 'text-slate-700 hover:bg-white/70'
          }`}
        >
          <Inbox className="w-3.5 h-3.5 shrink-0" />
          <span className="sm:hidden">Decisões</span>
          <span className="hidden sm:inline">Painel & Decisões</span>
          {urgentDecisionsCount > 0 && (
            <span
              className={`font-mono tabular-nums text-[11px] font-bold ${
                subTab === 'hub' ? 'text-amber-200' : 'text-amber-700'
              }`}
            >
              ({urgentDecisionsCount})
            </span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'explore'}
          onClick={() => setSubTab('explore')}
          className={`min-h-[44px] sm:min-h-[38px] px-2 sm:px-3.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
            subTab === 'explore'
              ? 'bg-[#0F764A] text-white shadow-xs'
              : 'text-slate-700 hover:bg-white/70'
          }`}
        >
          <Search className="w-3.5 h-3.5 shrink-0" />
          <span className="sm:hidden">Explorar</span>
          <span className="hidden sm:inline">Explorar & Livres</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'world'}
          onClick={() => setSubTab('world')}
          className={`min-h-[44px] sm:min-h-[38px] px-2 sm:px-3.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
            subTab === 'world'
              ? 'bg-[#0F764A] text-white shadow-xs'
              : 'text-slate-700 hover:bg-white/70'
          }`}
        >
          <Globe className="w-3.5 h-3.5 shrink-0" />
          <span className="sm:hidden">Mundo</span>
          <span className="hidden sm:inline">Movimentações do Mundo</span>
          {(market?.moves.length || 0) > 0 && (
            <span
              className={`font-mono tabular-nums text-[11px] font-bold ${
                subTab === 'world' ? 'text-emerald-100' : 'text-slate-500'
              }`}
            >
              ({market?.moves.length})
            </span>
          )}
        </button>
      </div>

      {/* ============================================================
          TAB 1: PAINEL & DECISÕES (Incoming offers, agent pitches, active negotiations & loans)
         ============================================================ */}
      {subTab === 'hub' && (
        <div className="space-y-4 sm:space-y-5">
          {/* Incoming Offers from AI Clubs */}
          <section className="bg-white border border-[#E2E8E5] rounded-xl p-3.5 sm:p-5 space-y-3 shadow-[var(--shadow-card)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-display font-bold text-slate-900 flex items-center gap-2">
                <Inbox className="w-4 h-4 text-[#0F764A] shrink-0" />
                Propostas Recebidas ({activeIncomingOffers.length})
              </h2>
            </div>

            {activeIncomingOffers.length === 0 ? (
              <div className="bg-[#F8FAF9] border border-[#EDF2EF] rounded-lg px-4 py-5 text-xs text-slate-600 text-center">
                {windowStatus.isOpen
                  ? 'Nenhuma proposta oficial pendente nesta semana. Liste jogadores no elenco ou avance rodadas para receber novas sondagens.'
                  : 'Com a janela fechada, novos clubes aguardam a reabertura para formalizar propostas.'}
              </div>
            ) : (
              <div className="space-y-3">
                {activeIncomingOffers.map((offer) => {
                  const targetPlayer = players[offer.playerId];
                  const totalOffer = offer.upfrontFee + offer.installmentsTotal;
                  const isEditingCounter = counterOfferId === offer.id;
                  return (
                    <div
                      key={offer.id}
                      className="bg-[#F8FAF9] border border-[#D4DDD8] rounded-xl p-3.5 sm:p-4 space-y-3"
                    >
                      {/* Card Header: Type, Expiry & Inspect link */}
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={`font-bold ${
                              offer.kind === 'emprestimo' ? 'text-amber-700' : 'text-[#0F764A]'
                            }`}
                          >
                            {offer.kind === 'emprestimo' ? 'Empréstimo' : 'Compra Definitiva'}
                          </span>
                          <span className="text-slate-400" aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums text-slate-500">
                            Expira S{offer.expiresRound}
                          </span>
                        </div>
                        {targetPlayer && (
                          <button
                            type="button"
                            onClick={() => onInspectPlayer(targetPlayer)}
                            className="text-[#0F764A] hover:underline font-semibold cursor-pointer shrink-0 py-1 px-1.5 -my-1 -mr-1.5"
                          >
                            Ver ficha
                          </button>
                        )}
                      </div>

                      {/* Main Title & Offer Value */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <div className="min-w-0 space-y-1">
                          <div className="text-sm sm:text-[15px] font-display font-bold text-slate-900 leading-snug">
                            {offer.buyingClubName}{' '}
                            <span className="font-normal text-slate-500">por</span>{' '}
                            {offer.playerName}{' '}
                            <span className="font-mono text-xs font-semibold text-slate-500">
                              ({offer.playerPosition})
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 leading-relaxed">{offer.rationale}</p>
                        </div>

                        <div className="bg-white border border-[#E2E8E5] rounded-lg px-3 py-2.5 sm:text-right font-mono tabular-nums shrink-0 flex sm:flex-col items-baseline sm:items-end justify-between gap-2 sm:gap-0.5">
                          {offer.kind === 'emprestimo' && offer.loanTerms ? (
                            <>
                              <div className="text-sm sm:text-base font-bold text-amber-700">
                                {Math.round(offer.loanTerms.wageSharePct * 100)}% salários
                              </div>
                              <div className="text-[11px] text-slate-500 text-right">
                                {offer.loanTerms.loanFee > 0
                                  ? `Taxa ${formatMoney(offer.loanTerms.loanFee)}`
                                  : 'Sem taxa'}
                                {offer.loanTerms.type === 'opcao_compra' && offer.loanTerms.buyFee
                                  ? ` · Opção ${formatMoney(offer.loanTerms.buyFee)}`
                                  : ''}
                              </div>
                            </>
                          ) : (
                            <>
                              <div className="text-base font-bold text-[#0F764A]">
                                {formatMoney(totalOffer)}
                              </div>
                              <div className="text-[11px] text-slate-500 text-right leading-snug">
                                {formatMoney(offer.upfrontFee)} à vista
                                {offer.installmentsTotal > 0
                                  ? ` + ${formatMoney(offer.installmentsTotal)} (${offer.installmentSeasons}x)`
                                  : ''}
                                {offer.sellOnPct > 0 ? ` · ${offer.sellOnPct}% rev.` : ''}
                                {offer.performanceAddOns > 0
                                  ? ` · +${formatMoney(offer.performanceAddOns)} metas`
                                  : ''}
                              </div>
                            </>
                          )}
                        </div>
                      </div>

                      {offer.lastCounterNote && (
                        <div className="text-xs text-sky-800 bg-sky-50 border border-sky-200 rounded-lg px-3 py-2 leading-relaxed">
                          {offer.lastCounterNote}
                        </div>
                      )}

                      {isEditingCounter && offer.kind === 'transferencia' && (
                        <div className="bg-white border border-[#E2E8E5] rounded-lg p-3 space-y-3">
                          <div className="text-xs font-semibold text-slate-800">
                            Contraproposta ao {offer.buyingClubShortName}
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                            <label className="space-y-1">
                              <span className="text-slate-600 block">À vista (R$)</span>
                              <input
                                type="number"
                                step={100_000}
                                min={0}
                                value={counterUpfront}
                                onChange={(e) => setCounterUpfront(Math.max(0, Number(e.target.value)))}
                                className="w-full min-h-[42px] sm:min-h-0 bg-[#F4F7F5] border border-[#CBD5D0] rounded-lg px-2.5 py-2 font-mono text-slate-900"
                              />
                            </label>
                            <label className="space-y-1">
                              <span className="text-slate-600 block">Parcelado (R$)</span>
                              <input
                                type="number"
                                step={100_000}
                                min={0}
                                value={counterInstallments}
                                onChange={(e) =>
                                  setCounterInstallments(Math.max(0, Number(e.target.value)))
                                }
                                className="w-full min-h-[42px] sm:min-h-0 bg-[#F4F7F5] border border-[#CBD5D0] rounded-lg px-2.5 py-2 font-mono text-slate-900"
                              />
                            </label>
                            <label className="space-y-1">
                              <span className="text-slate-600 block">% Futura Venda</span>
                              <input
                                type="number"
                                min={0}
                                max={25}
                                value={counterSellOn}
                                onChange={(e) =>
                                  setCounterSellOn(Math.min(25, Math.max(0, Number(e.target.value))))
                                }
                                className="w-full min-h-[42px] sm:min-h-0 bg-[#F4F7F5] border border-[#CBD5D0] rounded-lg px-2.5 py-2 font-mono text-slate-900"
                              />
                            </label>
                          </div>
                          <div className="grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setCounterOfferId(null)}
                              className="min-h-[42px] sm:min-h-0 px-3 py-2 sm:py-1.5 rounded-lg bg-[#EDF2EF] text-slate-700 text-xs font-semibold cursor-pointer"
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onRespondIncomingOffer?.(offer.id, 'counter', {
                                  upfrontFee: counterUpfront,
                                  installmentsTotal: counterInstallments,
                                  sellOnPct: counterSellOn,
                                });
                                setCounterOfferId(null);
                              }}
                              className="min-h-[42px] sm:min-h-0 px-3 py-2 sm:py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer"
                            >
                              Enviar Contraproposta
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Responsive Action Buttons: Full-width primary CTA on mobile */}
                      <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-0.5">
                        <div
                          className={`grid gap-2 sm:flex sm:items-center ${
                            offer.kind === 'transferencia' && !isEditingCounter
                              ? 'grid-cols-2'
                              : 'grid-cols-1'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => onRespondIncomingOffer?.(offer.id, 'reject')}
                            className="min-h-[42px] sm:min-h-[34px] px-3 py-2 sm:py-1.5 rounded-lg bg-white hover:bg-rose-50 border border-[#CBD5D0] text-slate-700 hover:text-rose-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                          >
                            <X className="w-3.5 h-3.5 shrink-0" />
                            Recusar
                          </button>
                          {offer.kind === 'transferencia' && !isEditingCounter && (
                            <button
                              type="button"
                              onClick={() => openCounterEditor(offer)}
                              className="min-h-[42px] sm:min-h-[34px] px-3 py-2 sm:py-1.5 rounded-lg bg-[#EDF2EF] hover:bg-[#E2E8E5] border border-[#CBD5D0] text-slate-800 text-xs font-semibold inline-flex items-center justify-center cursor-pointer whitespace-nowrap"
                            >
                              Contrapropor
                            </button>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => onRespondIncomingOffer?.(offer.id, 'accept')}
                          className="w-full sm:w-auto min-h-[44px] sm:min-h-[34px] px-4 py-2.5 sm:py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <Check className="w-3.5 h-3.5 shrink-0" />
                          Aceitar Proposta
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {recentResolvedOffers.length > 0 && (
              <div className="pt-2 border-t border-[#EDF2EF] space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
                  Desfechos recentes
                </div>
                {recentResolvedOffers.map((ro) => (
                  <div
                    key={ro.id}
                    className="text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2 bg-[#F8FAF9] rounded-lg px-3 py-2"
                  >
                    <span>
                      <strong>{ro.playerName}</strong> ↔ {ro.buyingClubShortName}:{' '}
                      {ro.playerDecisionNote ||
                        (ro.status === 'concluida' ? 'Transferência concluída.' : 'Recusada pelo atleta.')}
                    </span>
                    <span
                      className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded ${
                        ro.status === 'concluida'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {ro.status === 'concluida' ? 'Fechada' : 'Recusada pelo atleta'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Proactive Agent Pitches */}
          <section className="bg-white border border-[#E2E8E5] rounded-xl p-4 sm:p-5 space-y-3 shadow-[var(--shadow-card)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-display font-bold text-slate-900 flex items-center gap-2">
                <Briefcase className="w-4 h-4 text-sky-700" />
                Empresários & Oportunidades ({pendingPitches.length})
              </h2>
              <span className="text-[11px] text-slate-500">
                Agentes apresentando atletas livres, listados ou pautas de renovação
              </span>
            </div>

            {pendingPitches.length === 0 ? (
              <div className="bg-[#F8FAF9] border border-[#EDF2EF] rounded-lg px-4 py-4 text-xs text-slate-600 text-center">
                Nenhum contato de empresário aguardando resposta nesta semana.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {pendingPitches.map((pitch) => {
                  const targetP = players[pitch.playerId];
                  return (
                    <div
                      key={pitch.id}
                      className="bg-[#F8FAF9] border border-[#E2E8E5] rounded-xl p-3.5 flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-xs font-bold text-slate-900">{pitch.headline}</div>
                            <div className="text-[11px] text-slate-500">
                              {pitch.agentName} · {pitch.agencyName} · {pitch.currentClubName}
                            </div>
                          </div>
                          {pitch.kind === 'apresentar_atleta' && (
                            <span className="font-mono text-[11px] font-bold text-emerald-700 shrink-0">
                              {pitch.askingPrice === 0 ? 'Livre' : formatMoney(pitch.askingPrice)}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-600 leading-relaxed">{pitch.summary}</p>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        {targetP ? (
                          <button
                            type="button"
                            onClick={() => onInspectPlayer(targetP)}
                            className="text-[11px] font-semibold text-slate-700 hover:text-[#0F764A] cursor-pointer"
                          >
                            Abrir Ficha
                          </button>
                        ) : (
                          <span />
                        )}
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onRespondAgentPitch?.(pitch.id, 'decline')}
                            className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-rose-50 border border-[#CBD5D0] text-slate-700 hover:text-rose-700 text-[11px] font-semibold cursor-pointer"
                          >
                            Arquivar
                          </button>
                          <button
                            type="button"
                            onClick={() => onRespondAgentPitch?.(pitch.id, 'accept')}
                            className="px-3 py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-[11px] font-semibold cursor-pointer"
                          >
                            {pitch.suggestedActionLabel}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Active User Outgoing Negotiations */}
          {activeSessions.length > 0 && (
            <section className="bg-white border border-emerald-200 rounded-xl p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-bold text-slate-900 flex items-center gap-2">
                  <Handshake className="w-4 h-4 text-emerald-700" />
                  Negociações em Andamento ({activeSessions.length})
                </h2>
                <span className="text-[11px] text-slate-500">
                  Retome de onde parou sem perder o avanço entre clubes
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {activeSessions.map((sess) => {
                  const target = players[sess.playerId];
                  const seller = sess.sellingClubId ? clubs[sess.sellingClubId] : null;
                  const sig =
                    sess.stage === 'clube'
                      ? PROXIMITY_SIGNAL_LABELS[sess.clubSignal]
                      : PROXIMITY_SIGNAL_LABELS[sess.personalSignal];
                  return (
                    <div
                      key={sess.id}
                      className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">
                          {target.name} ({target.position}) ·{' '}
                          <span className="text-slate-500 font-normal">
                            {sess.stage === 'clube'
                              ? `Fase 1: ${seller?.shortName || 'Clube'}`
                              : sess.isFreeAgent
                                ? 'Agente Livre · Contrato'
                                : 'Fase 2: Jogador & Agente'}
                          </span>
                        </div>
                        <div className="text-[11px] text-emerald-700 truncate mt-0.5">
                          {sig.label}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {onCancelNegotiation && (
                          <button
                            type="button"
                            onClick={() => onCancelNegotiation(target.id)}
                            className="px-2.5 py-1.5 rounded-md bg-[#EDF2EF] hover:bg-rose-50 text-slate-700 hover:text-rose-700 text-[11px] font-semibold cursor-pointer"
                          >
                            Encerrar
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onNegotiatePlayer(target)}
                          className="px-3 py-1.5 rounded-md bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Retomar
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Active Loans & Upcoming Buy Option / Obligation Deadlines */}
          {userLoans.length > 0 && (
            <section className="bg-white border border-sky-200 rounded-xl p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xs font-bold text-slate-900 flex items-center gap-2">
                  <ArrowLeftRight className="w-4 h-4 text-sky-700" />
                  Empréstimos Ativos & Prazos ({userLoans.length})
                </h2>
                <span className="text-[11px] text-slate-500">
                  Acompanhe cláusulas de compra, metas e retornos automáticos
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {userLoans.map((p) => {
                  const loan = p.activeLoan!;
                  const isIncoming = loan.loanClubId === userClub.id;
                  const loanType = loan.type || 'simples';
                  const canDecideOption =
                    isIncoming &&
                    loanType === 'opcao_compra' &&
                    (loan.optionDecision ?? 'pendente') === 'pendente' &&
                    (state.season < (loan.optionDeadlineSeason ?? loan.endSeason) ||
                      (state.season === (loan.optionDeadlineSeason ?? loan.endSeason) &&
                        state.currentRound <= (loan.optionDeadlineRound ?? state.totalRounds)));
                  const obProgress =
                    loanType === 'obrigacao_compra' ? describeLoanObligationProgress(loan) : null;

                  return (
                    <div
                      key={p.id}
                      className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg px-3.5 py-3 flex flex-col justify-between gap-2.5 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onInspectPlayer(p)}
                          className="text-left min-w-0 cursor-pointer hover:text-sky-700"
                        >
                          <div className="font-semibold text-slate-900 truncate">
                            {p.name} ({p.position}) ·{' '}
                            <span className={isIncoming ? 'text-sky-700' : 'text-amber-700'}>
                              {isIncoming
                                ? `Recebido (${loan.originClubName})`
                                : `Cedido (${loan.loanClubName})`}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {LOAN_TYPE_LABELS[loanType]} · Fim T{loan.endSeason} ·{' '}
                            {Math.round(loan.wageSharePct * 100)}% sal. destino ·{' '}
                            {loan.matchesPlayed ?? 0}J / {loan.goalsDuringLoan ?? 0}G /{' '}
                            {loan.assistsDuringLoan ?? 0}A
                          </div>
                        </button>
                        {(loan.buyFee ?? 0) > 0 && (
                          <div className="text-right font-mono tabular-nums shrink-0">
                            <div className="text-[11px] font-bold text-amber-700">
                              {formatMoney(loan.buyFee!)}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {loanType === 'opcao_compra'
                                ? `Prazo R${loan.optionDeadlineRound ?? state.totalRounds}/T${loan.optionDeadlineSeason ?? loan.endSeason}`
                                : 'Obrigação'}
                            </div>
                          </div>
                        )}
                      </div>

                      {obProgress && (
                        <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
                          {obProgress.label}
                        </div>
                      )}

                      {canDecideOption && (onExerciseLoanOption || onDeclineLoanOption) && (
                        <div className="flex items-center justify-end gap-2 pt-1">
                          {onDeclineLoanOption && (
                            <button
                              type="button"
                              onClick={() => onDeclineLoanOption(p.id)}
                              className="px-2.5 py-1.5 rounded-md bg-[#EDF2EF] hover:bg-rose-50 text-slate-700 hover:text-rose-700 text-[11px] font-semibold cursor-pointer"
                            >
                              Recusar Opção
                            </button>
                          )}
                          {onExerciseLoanOption && (
                            <button
                              type="button"
                              onClick={() => onExerciseLoanOption(p.id)}
                              className="px-3 py-1.5 rounded-md bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-[11px] font-semibold cursor-pointer"
                            >
                              Exercer Compra ({formatMoney(loan.buyFee ?? 0)})
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}

      {/* ============================================================
          TAB 2: EXPLORAR & LIVRES (Search market with Estimated vs Asking Price & Window Rules)
         ============================================================ */}
      {subTab === 'explore' && (
        <div className="space-y-4">
          {/* Quick Presets */}
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => {
                setLeagueFilter('ALL');
                setOnlyListed(false);
                setIntelFilter('ALL');
              }}
              className={`min-h-[42px] sm:min-h-[34px] px-3 py-2 sm:py-1.5 rounded-lg border text-xs font-semibold cursor-pointer inline-flex items-center justify-center whitespace-nowrap truncate transition-colors ${
                leagueFilter === 'ALL' && !onlyListed && intelFilter === 'ALL'
                  ? 'bg-[#E9F7F0] border-[#B8E6CF] text-[#0F764A] shadow-2xs'
                  : 'bg-white border-[#E2E8E5] text-slate-700 hover:bg-[#F4F7F5]'
              }`}
            >
              Todos
            </button>
            <button
              type="button"
              onClick={() => {
                setLeagueFilter('FREE');
                setOnlyListed(false);
              }}
              className={`min-h-[42px] sm:min-h-[34px] px-3 py-2 sm:py-1.5 rounded-lg border text-xs font-semibold cursor-pointer inline-flex items-center justify-center whitespace-nowrap truncate transition-colors ${
                leagueFilter === 'FREE'
                  ? 'bg-[#E9F7F0] border-[#B8E6CF] text-[#0F764A] shadow-2xs'
                  : 'bg-white border-[#E2E8E5] text-slate-700 hover:bg-[#F4F7F5]'
              }`}
            >
              <span className="sm:hidden">Livres</span>
              <span className="hidden sm:inline">Livres no Mercado</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setLeagueFilter('ALL');
                setOnlyListed((v) => !v);
              }}
              className={`min-h-[42px] sm:min-h-[34px] px-3 py-2 sm:py-1.5 rounded-lg border text-xs font-semibold cursor-pointer inline-flex items-center justify-center whitespace-nowrap truncate transition-colors ${
                onlyListed
                  ? 'bg-amber-50 border-amber-200 text-amber-800 shadow-2xs'
                  : 'bg-white border-[#E2E8E5] text-slate-700 hover:bg-[#F4F7F5]'
              }`}
            >
              <span className="sm:hidden">À Venda</span>
              <span className="hidden sm:inline">À Venda / Pediu Saída</span>
            </button>
            <button
              type="button"
              onClick={() => setIntelFilter((v) => (v === 'SCOUTED' ? 'ALL' : 'SCOUTED'))}
              className={`min-h-[42px] sm:min-h-[34px] px-3 py-2 sm:py-1.5 rounded-lg border text-xs font-semibold cursor-pointer inline-flex items-center justify-center whitespace-nowrap truncate transition-colors ${
                intelFilter === 'SCOUTED'
                  ? 'bg-sky-50 border-sky-200 text-sky-700 shadow-2xs'
                  : 'bg-white border-[#E2E8E5] text-slate-700 hover:bg-[#F4F7F5]'
              }`}
            >
              <span className="sm:hidden">Com Relatório</span>
              <span className="hidden sm:inline">Com Relatório de Olheiro</span>
            </button>
          </div>

          {/* Filters Bar */}
          <div className="bg-white border border-[#E2E8E5] rounded-xl p-3.5 sm:p-4 space-y-3 shadow-[var(--shadow-card)]">
            <div className="flex items-center gap-2 lg:hidden">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar jogador, país ou clube..."
                  aria-label="Buscar jogador no mercado"
                  className="w-full min-h-[44px] bg-[#F4F7F5] border border-[#CBD5D0] rounded-lg pl-9 pr-3 py-2 text-sm text-slate-900 placeholder:text-slate-500"
                />
              </div>
              <button
                type="button"
                onClick={() => setShowMobileFilters((v) => !v)}
                className={`min-h-[44px] px-3.5 py-2 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                  showMobileFilters || activeFiltersCount > 0
                    ? 'bg-[#E9F7F0] border-[#B8E6CF] text-[#0F764A]'
                    : 'bg-[#F4F7F5] border-[#CBD5D0] text-slate-800'
                }`}
              >
                <SlidersHorizontal className="w-4 h-4" />
                <span>Filtros{activeFiltersCount > 0 ? ` (${activeFiltersCount})` : ''}</span>
              </button>
            </div>

            <div
              className={`${
                showMobileFilters ? 'grid' : 'hidden'
              } lg:grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-center`}
            >
              <div className="relative hidden lg:block">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar jogador, país ou clube..."
                  aria-label="Buscar jogador no mercado desktop"
                  className="w-full bg-[#F4F7F5] border border-[#CBD5D0] rounded-lg pl-8 pr-3 py-2 text-xs text-slate-900 placeholder:text-slate-500"
                />
              </div>

              <select
                value={leagueFilter}
                onChange={(e) => setLeagueFilter(e.target.value)}
                aria-label="Filtrar por liga"
                className="min-h-[42px] lg:min-h-0 bg-[#F4F7F5] border border-[#CBD5D0] rounded-lg px-3 py-2 text-xs text-slate-900"
              >
                <option value="ALL">Todas as Ligas Mundiais</option>
                <option value="FREE">Jogadores Livres</option>
                {leagues.map((lg) => (
                  <option key={lg.id} value={lg.id}>
                    {lg.name} ({lg.country})
                  </option>
                ))}
              </select>

              <select
                value={posFilter}
                onChange={(e) => setPosFilter(e.target.value as 'ALL' | Position)}
                aria-label="Filtrar por posição"
                className="min-h-[42px] lg:min-h-0 bg-[#F4F7F5] border border-[#CBD5D0] rounded-lg px-3 py-2 text-xs text-slate-900"
              >
                {POSITIONS.map((p) => (
                  <option key={p} value={p}>
                    {p === 'ALL' ? 'Todas as Posições' : `Posição: ${p}`}
                  </option>
                ))}
              </select>

              <select
                value={profileFilter}
                onChange={(e) => setProfileFilter(e.target.value as 'ALL' | PlayingProfile)}
                aria-label="Filtrar por perfil de jogo observado"
                className="min-h-[42px] lg:min-h-0 bg-[#F4F7F5] border border-[#CBD5D0] rounded-lg px-3 py-2 text-xs text-slate-900"
              >
                {PROFILES.map((pr) => (
                  <option key={pr} value={pr}>
                    {pr === 'ALL' ? 'Todos os Perfis' : pr}
                  </option>
                ))}
              </select>

              <select
                value={intelFilter}
                onChange={(e) => setIntelFilter(e.target.value as 'ALL' | 'SCOUTED' | 'OBSERVED')}
                aria-label="Filtrar por status de observação"
                className="min-h-[42px] lg:min-h-0 bg-[#F4F7F5] border border-[#CBD5D0] rounded-lg px-3 py-2 text-xs text-slate-900"
              >
                <option value="ALL">Qualquer Leitura</option>
                <option value="SCOUTED">Com Relatório</option>
                <option value="OBSERVED">Em Observação Individual</option>
              </select>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs text-slate-600">
                  <label htmlFor="max-age-filter">Idade máx: {maxAge}</label>
                  <label className="inline-flex items-center gap-1.5 text-slate-800 cursor-pointer font-medium">
                    <input
                      type="checkbox"
                      checked={onlyListed}
                      onChange={(e) => setOnlyListed(e.target.checked)}
                      className="accent-[#0F764A] w-4 h-4"
                    />
                    À venda
                  </label>
                </div>
                <input
                  id="max-age-filter"
                  type="range"
                  min={18}
                  max={38}
                  value={maxAge}
                  onChange={(e) => setMaxAge(Number(e.target.value))}
                  className="w-full accent-[#0F764A]"
                />
              </div>
            </div>
          </div>

          {/* Results: Native Stacked Cards on Mobile + Clean Table on Desktop */}
          <div className="bg-white border border-[#E2E8E5] rounded-xl overflow-hidden shadow-[var(--shadow-card)]">
            {/* Mobile Stacked Cards */}
            <div className="md:hidden divide-y divide-[#EDF2EF]">
              {filteredPlayers.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  Nenhum atleta encontrado para os filtros selecionados.
                </div>
              ) : (
                filteredPlayers.map((p) => {
                  const c = p.clubId ? clubs[p.clubId] : null;
                  const vis = getPlayerVisibilityAssessment(state, p);
                  const val = computeMarketValuation(state, p, c);
                  const isObserved = observedIds.has(p.id);
                  const isFree = p.clubId === null;
                  const windowBlocked = !isFree && !windowStatus.isOpen;
                  const inProgress =
                    state.negotiations?.sessions?.[p.id]?.stage === 'pessoal' ||
                    state.negotiations?.sessions?.[p.id]?.stage === 'clube';
                  return (
                    <div key={p.id} className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => onInspectPlayer(p)}
                          className="text-left min-w-0 flex-1 cursor-pointer"
                        >
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono text-xs font-bold text-[#0F764A]">
                              {p.position}
                            </span>
                            <span className="font-display font-bold text-base text-slate-900 truncate">
                              {p.name}
                            </span>
                          </div>
                          <div className="text-xs text-slate-600 mt-0.5 truncate">
                            {c ? c.name : 'Livre no Mercado'} · {p.age} anos · {p.nationality}
                            {p.transferRequested && c ? ' · Pediu saída' : p.isTransferListed && c ? ' · À venda' : ''}
                            {p.activeLoan ? ' · Emprestado' : ''}
                          </div>
                        </button>

                        <div className="text-right shrink-0">
                          <div className="font-mono font-bold text-sm text-slate-900 tabular-nums">
                            {isFree ? 'Livre' : formatMoney(val.askingPrice)}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                            Est. {formatMoney(val.estimatedValue)}
                          </div>
                        </div>
                      </div>

                      <div className="text-xs text-slate-600">
                        {vis.hasAnyIntel ? (
                          <>
                            <span className="font-semibold text-slate-800">
                              {vis.observedProfile ?? 'Perfil em análise'}
                            </span>
                            <span className="font-mono text-slate-500"> · {vis.knowledgeLevel}%</span>
                            {vis.highlightSummary && (
                              <div className="font-mono text-sky-700 mt-0.5 truncate">
                                {vis.highlightSummary}
                              </div>
                            )}
                          </>
                        ) : (
                          <span className="text-slate-500">Sem relatório técnico</span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => onToggleObservePlayer(p.id)}
                          className={`min-h-[42px] px-3 py-2 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer flex-1 ${
                            isObserved
                              ? 'bg-sky-50 border-sky-200 text-sky-700'
                              : 'bg-[#F4F7F5] border-[#CBD5D0] text-slate-700'
                          }`}
                        >
                          <Eye className="w-3.5 h-3.5" />
                          {isObserved ? 'Observando' : 'Observar'}
                        </button>
                        {!vis.scoutReport && (
                          <button
                            type="button"
                            onClick={() => onRequestScoutReport(p.id)}
                            aria-label={`Enviar olheiro para ${p.name}`}
                            className="min-h-[42px] min-w-[44px] rounded-lg bg-[#EDF2EF] border border-[#CBD5D0] text-[#0F764A] flex items-center justify-center cursor-pointer shrink-0"
                          >
                            <Binoculars className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={Boolean(p.activeLoan) || windowBlocked}
                          onClick={() => onNegotiatePlayer(p)}
                          className={`min-h-[42px] px-4 py-2 rounded-lg text-xs font-semibold flex-1 ${
                            p.activeLoan || windowBlocked
                              ? 'bg-[#EDF2EF] text-slate-500 cursor-not-allowed'
                              : inProgress
                                ? 'bg-amber-600 hover:bg-amber-700 text-white cursor-pointer'
                                : 'bg-[#0F764A] hover:bg-[#0B5E3A] text-white cursor-pointer'
                          }`}
                        >
                          {p.activeLoan
                            ? 'Emprestado'
                            : windowBlocked
                              ? 'Janela Fechada'
                              : inProgress
                                ? 'Retomar'
                                : isFree
                                  ? 'Negociar Livre'
                                  : 'Negociar'}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#F4F7F5] text-slate-500 border-b border-[#E2E8E5]">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Jogador</th>
                    <th className="py-3 px-3 font-semibold">Posição</th>
                    <th className="py-3 px-3 font-semibold">Perfil & Leitura (0–10)</th>
                    <th className="py-3 px-3 font-semibold">Clube / Situação</th>
                    <th className="py-3 px-3 font-semibold text-right">Idade</th>
                    <th className="py-3 px-3 font-semibold text-right">Estimado / Pedida</th>
                    <th className="py-3 px-4 font-semibold text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDF2EF]">
                  {filteredPlayers.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        Nenhum atleta encontrado para os filtros selecionados.
                      </td>
                    </tr>
                  ) : (
                    filteredPlayers.map((p) => {
                      const c = p.clubId ? clubs[p.clubId] : null;
                      const vis = getPlayerVisibilityAssessment(state, p);
                      const val = computeMarketValuation(state, p, c);
                      const isObserved = observedIds.has(p.id);
                      const isFree = p.clubId === null;
                      const windowBlocked = !isFree && !windowStatus.isOpen;
                      const inProgress =
                        state.negotiations?.sessions?.[p.id]?.stage === 'pessoal' ||
                        state.negotiations?.sessions?.[p.id]?.stage === 'clube';
                      return (
                        <tr key={p.id} className="hover:bg-[#F8FAF9] transition-colors">
                          <td className="py-2.5 px-4">
                            <button
                              type="button"
                              onClick={() => onInspectPlayer(p)}
                              className="text-left hover:text-emerald-700 cursor-pointer"
                            >
                              <div className="font-semibold text-slate-900">{p.name}</div>
                              <div className="text-[11px] text-slate-500">
                                {p.nationality}
                                {vis.potentialBand ? ` · ${vis.potentialBand}` : ''}
                              </div>
                            </button>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-slate-700">
                            <span className="font-semibold text-slate-900">{p.position}</span>
                            {p.secondaryPositions?.length > 0 && (
                              <span className="text-[11px] text-slate-500 ml-1">
                                /{p.secondaryPositions[0]}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 min-w-[210px]">
                            {vis.hasAnyIntel ? (
                              <div>
                                <div className="text-slate-900 font-medium">
                                  {vis.observedProfile ?? 'Perfil em análise'}{' '}
                                  <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                                    · {vis.knowledgeLevel}%
                                  </span>
                                </div>
                                <div className="text-[11px] font-mono tabular-nums text-sky-700 leading-snug">
                                  {vis.highlightSummary}
                                </div>
                              </div>
                            ) : (
                              <div className="text-[11px] text-slate-500">
                                Sem relatório técnico
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-slate-700">
                            <div>
                              {c ? c.name : 'Livre no Mercado'}
                              {p.transferRequested && c && (
                                <span className="ml-1.5 text-[11px] font-semibold text-rose-700">
                                  · Pediu saída
                                </span>
                              )}
                              {!p.transferRequested && p.isTransferListed && c && (
                                <span className="ml-1.5 text-[11px] text-amber-700">· À venda</span>
                              )}
                              {p.activeLoan && (
                                <span className="ml-1.5 text-[11px] text-sky-700">· Emprestado</span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {c
                                ? `${p.contractYears} ano(s) de contrato${val.distressDiscountPct >= 12 ? ' · Clube precisa vender' : ''}`
                                : 'Sem taxa de transferência'}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                            {p.age}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            <div className="font-semibold text-slate-900">
                              {isFree ? 'Livre' : formatMoney(val.askingPrice)}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              Est. {formatMoney(val.estimatedValue)}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => onToggleObservePlayer(p.id)}
                                title={
                                  isObserved
                                    ? 'Parar acompanhamento individual'
                                    : 'Designar Observador Individual'
                                }
                                className={`px-2 py-1.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                                  isObserved
                                    ? 'bg-sky-50 border-sky-200 text-sky-700'
                                    : 'bg-[#F4F7F5] border-[#E2E8E5] text-slate-700 hover:text-slate-900'
                                }`}
                              >
                                <Eye className="w-3 h-3" />
                                {isObserved ? 'Observando' : 'Observar'}
                              </button>
                              {!vis.scoutReport && (
                                <button
                                  type="button"
                                  onClick={() => onRequestScoutReport(p.id)}
                                  title="Enviar olheiro (R$ 60 mil)"
                                  className="p-1.5 rounded-lg bg-[#EDF2EF] hover:bg-[#E2E8E5] border border-[#E2E8E5] text-emerald-700 cursor-pointer"
                                  aria-label={`Enviar olheiro para ${p.name}`}
                                >
                                  <Binoculars className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={Boolean(p.activeLoan) || windowBlocked}
                                onClick={() => onNegotiatePlayer(p)}
                                className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap ${
                                  p.activeLoan || windowBlocked
                                    ? 'bg-[#EDF2EF] text-slate-500 cursor-not-allowed'
                                    : inProgress
                                      ? 'bg-amber-600 hover:bg-amber-500 text-white cursor-pointer'
                                      : 'bg-[#0F764A] hover:bg-[#0B5E3A] text-white cursor-pointer'
                                }`}
                              >
                                {p.activeLoan
                                  ? 'Emprestado'
                                  : windowBlocked
                                    ? 'Janela Fechada'
                                    : inProgress
                                      ? 'Retomar'
                                      : isFree
                                        ? 'Negociar Livre'
                                        : 'Negociar'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================
          TAB 3: MOVIMENTAÇÕES DO MUNDO & HISTÓRICO DA JANELA
         ============================================================ */}
      {subTab === 'world' && (
        <div className="space-y-4">
          {/* Window Filter + Summary Metrics */}
          <div className="bg-white border border-[#E2E8E5] rounded-xl p-4 space-y-3 shadow-[var(--shadow-card)]">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
              <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center gap-1.5 w-full sm:w-auto">
                {(
                  [
                    { id: 'ALL', label: 'Todas', mobileLabel: 'Todas' },
                    { id: 'janela_1', label: 'Janela 1 (S1–S6)', mobileLabel: 'Janela 1' },
                    { id: 'janela_2', label: 'Janela 2 (S16–S21)', mobileLabel: 'Janela 2' },
                    { id: 'fora_janela', label: 'Fora da Janela', mobileLabel: 'Fora da Janela' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setWindowFilter(item.id)}
                    className={`min-h-[42px] sm:min-h-[34px] px-2.5 sm:px-3 py-2 sm:py-1.5 rounded-lg border text-xs font-semibold cursor-pointer inline-flex items-center justify-center whitespace-nowrap truncate transition-colors ${
                      windowFilter === item.id
                        ? 'bg-[#E9F7F0] border-[#B8E6CF] text-[#0F764A] shadow-2xs'
                        : 'bg-[#F8FAF9] border-[#E2E8E5] text-slate-700 hover:bg-[#EDF2EF]'
                    }`}
                  >
                    <span className="sm:hidden truncate">{item.mobileLabel}</span>
                    <span className="hidden sm:inline">{item.label}</span>
                  </button>
                ))}
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlyUserMoves}
                  onChange={(e) => setOnlyUserMoves(e.target.checked)}
                  className="accent-[#0F764A] w-4 h-4"
                />
                Apenas {userClub.shortName}
              </label>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
              <div className="bg-[#F8FAF9] border border-[#EDF2EF] rounded-lg px-3 py-2">
                <div className="text-[10px] uppercase text-slate-500">Movimentações</div>
                <div className="font-mono font-bold text-sm text-slate-900 tabular-nums">
                  {windowStats.count}
                </div>
              </div>
              <div className="bg-[#F8FAF9] border border-[#EDF2EF] rounded-lg px-3 py-2">
                <div className="text-[10px] uppercase text-slate-500">Volume Negociado</div>
                <div className="font-mono font-bold text-sm text-[#0F764A] tabular-nums">
                  {formatMoney(windowStats.totalVolume)}
                </div>
              </div>
              <div className="bg-[#F8FAF9] border border-[#EDF2EF] rounded-lg px-3 py-2">
                <div className="text-[10px] uppercase text-slate-500">Compras / Empréstimos</div>
                <div className="font-mono font-bold text-sm text-slate-900 tabular-nums">
                  {windowStats.buys} / {windowStats.loans}
                </div>
              </div>
              <div className="bg-[#F8FAF9] border border-[#EDF2EF] rounded-lg px-3 py-2">
                <div className="text-[10px] uppercase text-slate-500">Agentes Livres</div>
                <div className="font-mono font-bold text-sm text-sky-700 tabular-nums">
                  {windowStats.frees}
                </div>
              </div>
            </div>
          </div>

          {/* World Market Moves List */}
          <div className="bg-white border border-[#E2E8E5] rounded-xl divide-y divide-[#EDF2EF] overflow-hidden shadow-[var(--shadow-card)]">
            {filteredWorldMoves.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-600">
                Nenhuma movimentação registrada neste recorte ainda. Avance rodadas no calendário para acompanhar contratações, empréstimos, livres e promoções da base acontecendo no mundo.
              </div>
            ) : (
              filteredWorldMoves.slice(0, 60).map((m) => {
                const badge = MOVE_KIND_META[m.kind];
                const playerObj = players[m.playerId];
                return (
                  <div
                    key={m.id}
                    className={`px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                      m.involvesUser ? 'bg-[#F4FBF7]' : ''
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${badge.badgeClass}`}
                        >
                          {badge.label}
                        </span>
                        <span className="text-[11px] font-mono text-slate-500">
                          T{m.season} · S{m.round}
                        </span>
                        {playerObj ? (
                          <button
                            type="button"
                            onClick={() => onInspectPlayer(playerObj)}
                            className="text-xs font-bold text-slate-900 hover:text-[#0F764A] cursor-pointer"
                          >
                            {m.playerName} ({m.playerPosition}, {m.playerAge}a)
                          </button>
                        ) : (
                          <span className="text-xs font-bold text-slate-900">
                            {m.playerName} ({m.playerPosition}, {m.playerAge}a)
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-700">
                        <span className="text-slate-500">{m.fromClubName}</span> →{' '}
                        <strong className="text-slate-900">{m.toClubName}</strong>
                      </div>
                      <div className="text-[11px] text-slate-500">{m.rationale}</div>
                    </div>

                    <div className="sm:text-right font-mono tabular-nums shrink-0">
                      <div className="text-xs font-bold text-slate-900">
                        {m.agreedFee > 0
                          ? formatMoney(m.agreedFee)
                          : m.kind === 'livre'
                            ? 'Sem taxa'
                            : m.kind === 'renovacao'
                              ? `${m.contractYears} anos`
                              : m.kind === 'emprestimo'
                                ? 'Empréstimo'
                                : 'Sem custo'}
                      </div>
                      {m.wageWeekly > 0 && (
                        <div className="text-[10px] text-slate-500">
                          {formatMoney(m.wageWeekly, false)}/sem
                          {m.contractYears > 0 ? ` · ${m.contractYears}a` : ''}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
