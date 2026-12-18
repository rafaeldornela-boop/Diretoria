import React, { useMemo } from 'react';
import {
  ArrowRight,
  Calendar as CalendarIcon,
  ChevronRight,
  FastForward,
  Home,
  Plane,
  Play,
  SkipForward,
  Trophy,
} from 'lucide-react';
import {
  Club,
  ConversationCategory,
  Fixture,
  GameState,
  LeagueStanding,
  WorkspaceTab,
} from '../types/game';
import { ClubCrest } from './ClubCrest';
import { CharacterPortrait } from './CharacterPortrait';
import {
  buildCEOCabinetData,
  type CabinetPriority,
  type CEOPendingDecisionItem,
} from '../engine/ceoCabinetEngine';
import { getCanonicalSportingDirector } from '../engine/governanceEngine';
import { formatMoney } from '../utils/format';

interface ClubHubViewProps {
  state: GameState;
  leagueName: string;
  userRank: number;
  userStanding?: LeagueStanding;
  squadCount: number;
  loanedOutCount: number;
  youthCount: number;
  youthAlertsCount: number;
  activeScoutsCount: number;
  scoutReportsCount: number;
  unreadNewsCount: number;
  pendingProposalsCount: number;
  nextFixture: Fixture | null;
  opponentClub: Club | null;
  lastMatch: Fixture | null;
  onNavigate: (tab: WorkspaceTab) => void;
  onOpenPresidentOffice?: () => void;
  onOpenStaffManagement?: () => void;
  onOpenConversation?: (category: ConversationCategory, contactId: string) => void;
  onResolveProposal?: (proposalId: string, approve: boolean) => void;
  onApproveProject?: (projectId: string) => void;
  onCancelProject?: (projectId: string) => void;
  onRespondIncomingOffer?: (offerId: string, action: 'accept' | 'reject') => void;
  onExerciseLoanOption?: (playerId: string) => void;
  onDeclineLoanOption?: (playerId: string) => void;
  onRequestAdjustment?: (item: CEOPendingDecisionItem) => void;
  onMarkNewsRead: (articleId: string) => void;
  onPlayMatch: () => void;
  onOpenMatchReport: (fixtureId?: string) => void;
  onSimulateRound: () => void;
  onSimulateToSeasonEnd: () => void;
}

const PRIORITY_BADGE: Record<CabinetPriority, { label: string; className: string }> = {
  urgente: { label: 'Urgente', className: 'bg-rose-100 text-rose-800 border-rose-200' },
  importante: { label: 'Importante', className: 'bg-amber-100 text-amber-800 border-amber-200' },
  informativo: { label: 'Informativo', className: 'bg-slate-100 text-slate-700 border-slate-200' },
};

const PRIORITY_TEXT: Record<CabinetPriority, { label: string; className: string }> = {
  urgente: { label: 'Urgente', className: 'text-rose-700' },
  importante: { label: 'Importante', className: 'text-amber-700' },
  informativo: { label: 'Informativo', className: 'text-slate-600' },
};

const WORKSPACE_TAB_LABELS: Record<WorkspaceTab, string> = {
  overview: 'Hub do Clube',
  calendar: 'Calendário',
  squad: 'Elenco',
  tactics: 'Táticas',
  youth: 'Base',
  stats: 'Ligas',
  transfers: 'Contratações',
  scouting: 'Olheiros',
  finances: 'Finanças',
  hometown: 'Mesa do CEO',
  conversations: 'Conversas',
  news: 'Imprensa',
  match_report: 'Relatório',
  match3d: 'Partida',
};

export const ClubHubView: React.FC<ClubHubViewProps> = ({
  state,
  leagueName,
  userRank,
  userStanding,
  squadCount,
  loanedOutCount,
  youthCount,
  youthAlertsCount,
  activeScoutsCount,
  scoutReportsCount,
  unreadNewsCount,
  pendingProposalsCount,
  nextFixture,
  opponentClub,
  lastMatch,
  onNavigate,
  onOpenPresidentOffice,
  onOpenStaffManagement,
  onOpenConversation,
  onResolveProposal,
  onApproveProject,
  onCancelProject,
  onRespondIncomingOffer,
  onExerciseLoanOption,
  onDeclineLoanOption,
  onRequestAdjustment,
  onMarkNewsRead,
  onPlayMatch,
  onOpenMatchReport,
  onSimulateRound,
  onSimulateToSeasonEnd,
}) => {
  const userClub = state.clubs[state.userClubId];
  const seasonFinished = state.currentRound > state.totalRounds;
  const shortLeagueName = leagueName.replace('Brasileirão ', '');
  const ownerName = state.owner.name;

  const cabinet = useMemo(() => buildCEOCabinetData(state), [state]);

  const sportingDirector = useMemo(() => getCanonicalSportingDirector(state), [state]);
  const hasActiveDirector = useMemo(
    () =>
      state.owner.staff.some(
        (s) => s.id === 'staff_director' || s.role === 'Diretor de Futebol',
      ),
    [state.owner.staff],
  );

  const groupedStaffDecisions = useMemo(() => {
    const groups = new Map<
      string,
      {
        key: string;
        requesterId: string;
        requesterName: string;
        requesterRole: string;
        portraitRole: 'coach' | 'staff' | 'player' | 'owner';
        priority: CabinetPriority;
        topItem: CEOPendingDecisionItem;
        items: CEOPendingDecisionItem[];
      }
    >();

    for (const item of cabinet.pendingDecisions) {
      const key = item.requesterId || item.requesterName;
      const existing = groups.get(key);
      if (existing) {
        existing.items.push(item);
      } else {
        groups.set(key, {
          key,
          requesterId: item.requesterId || item.id,
          requesterName: item.requesterName,
          requesterRole: item.requesterRole,
          portraitRole: item.requesterPortraitRole || 'staff',
          priority: item.priority,
          topItem: item,
          items: [item],
        });
      }
    }

    return Array.from(groups.values());
  }, [cabinet.pendingDecisions]);

  const handleOpenDecisionStaffTab = (item: CEOPendingDecisionItem) => {
    if (
      item.targetTab === 'conversations' &&
      item.conversationCategory &&
      item.conversationContactId &&
      onOpenConversation
    ) {
      onOpenConversation(item.conversationCategory, item.conversationContactId);
      return;
    }
    onNavigate(item.targetTab);
  };

  return (
    <div className="space-y-6">
      {/* Executive Header Strip */}
      <section className="bg-white border border-[#E2E8E5] rounded-2xl px-5 py-4 shadow-[var(--shadow-card)] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <ClubCrest
            shortName={userClub.shortName}
            primaryColor={userClub.primaryColor}
            secondaryColor={userClub.secondaryColor}
            size={48}
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="px-2 py-0.5 rounded-md bg-[#E9F7F0] text-[#0F764A] text-[11px] font-bold uppercase tracking-wide">
                Gabinete do CEO
              </span>
              <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 truncate">
                {userClub.name}
              </h1>
            </div>
            <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
              <span>{ownerName} · CEO & Proprietário</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                Temporada {state.season} · Semana {Math.min(state.currentRound, state.totalRounds)}/{state.totalRounds}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums font-semibold text-slate-700">
                {userRank}º na {shortLeagueName} ({userStanding?.points ?? 0} pts)
              </span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 sm:gap-6 pt-3 lg:pt-0 border-t lg:border-t-0 border-[#EDF2EF] shrink-0">
          <div>
            <div className="text-[11px] text-slate-500">Caixa do Clube</div>
            <div className="font-mono font-bold text-sm sm:text-base text-slate-900 tabular-nums">
              {formatMoney(cabinet.snapshot.financial.balance)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">Pendências CEO</div>
            <div
              className={`font-mono font-bold text-sm sm:text-base tabular-nums ${
                cabinet.pendingDecisions.some((d) => d.priority === 'urgente')
                  ? 'text-rose-700'
                  : 'text-[#0F764A]'
              }`}
            >
              {cabinet.pendingDecisions.length}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">Reputação</div>
            <div className="font-mono font-bold text-sm sm:text-base text-slate-900 tabular-nums">
              {cabinet.snapshot.institutional.reputation}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">Torcida</div>
            <div className="font-mono font-bold text-sm sm:text-base text-slate-900 tabular-nums">
              {cabinet.snapshot.institutional.fanApproval}%
            </div>
          </div>
        </div>
      </section>

      {/* Next Match & Calendar Progression Card */}
      <section className="bg-white border border-[#E2E8E5] rounded-2xl p-5 shadow-[var(--shadow-card)] flex flex-col lg:flex-row lg:items-center justify-between gap-4 relative overflow-hidden">
        <div className="space-y-3 flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-semibold text-[#0F764A] flex items-center gap-1.5">
              <Trophy className="w-3.5 h-3.5" />
              <span>
                {nextFixture
                  ? `${nextFixture.competitionName || leagueName} · Sem. ${state.currentRound}`
                  : seasonFinished
                    ? `Temporada ${state.season} concluída`
                    : `Semana ${state.currentRound} · Janela de copas`}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('calendar')}
              className="text-xs font-semibold text-slate-600 hover:text-[#0F764A] inline-flex items-center gap-1 cursor-pointer"
            >
              <CalendarIcon className="w-3.5 h-3.5" />
              Calendário
            </button>
          </div>

          {nextFixture && opponentClub ? (
            <div className="flex items-center justify-between gap-3 py-1 max-w-xl">
              <div className="flex items-center gap-2.5 min-w-0">
                <ClubCrest
                  shortName={userClub.shortName}
                  primaryColor={userClub.primaryColor}
                  secondaryColor={userClub.secondaryColor}
                  size={42}
                />
                <div className="min-w-0">
                  <div className="font-display text-base font-bold text-slate-900 truncate">
                    {userClub.shortName}
                  </div>
                  <div className="text-[11px] text-slate-500 inline-flex items-center gap-1">
                    {nextFixture.homeClubId === userClub.id ? (
                      <>
                        <Home className="w-3 h-3 text-[#0F764A]" /> Casa
                      </>
                    ) : (
                      <>
                        <Plane className="w-3 h-3 text-slate-500" /> Fora
                      </>
                    )}
                  </div>
                </div>
              </div>

              <span className="font-mono text-xs font-bold text-slate-400">VS</span>

              <div className="flex items-center gap-2.5 min-w-0 flex-row-reverse text-right">
                <ClubCrest
                  shortName={opponentClub.shortName}
                  primaryColor={opponentClub.primaryColor}
                  secondaryColor={opponentClub.secondaryColor}
                  size={40}
                />
                <div className="min-w-0">
                  <div className="font-display text-base font-bold text-slate-900 truncate">
                    {opponentClub.shortName}
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono">
                    Rep {opponentClub.reputation}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-600 py-2">
              {seasonFinished
                ? 'Revise o balanço e objetivos da temporada antes de iniciar o próximo ciclo.'
                : 'Avance a semana para simular os jogos paralelos e atualizar o clube.'}
            </p>
          )}

          {lastMatch && (
            <div className="flex items-center justify-between gap-2 text-xs text-slate-500 pt-2 border-t border-[#EDF2EF]">
              <span className="font-mono tabular-nums">
                Último: {state.clubs[lastMatch.homeClubId]?.shortName} {lastMatch.homeGoals}–
                {lastMatch.awayGoals} {state.clubs[lastMatch.awayClubId]?.shortName}
              </span>
              <button
                type="button"
                onClick={() => onOpenMatchReport(lastMatch.id)}
                className="text-xs font-semibold text-[#0F764A] hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                Relatório <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1 lg:pt-0 lg:shrink-0">
          {nextFixture ? (
            <>
              <button
                type="button"
                onClick={onPlayMatch}
                className="min-h-[40px] px-4 py-2 bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 cursor-pointer flex-1 lg:flex-initial whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                Jogar Partida
              </button>
              <button
                type="button"
                onClick={onSimulateRound}
                className="min-h-[40px] px-3.5 py-2 bg-[#F4F7F5] hover:bg-[#EDF2EF] border border-[#CBD5D0] text-slate-800 text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <SkipForward className="w-3.5 h-3.5" />
                Simular
              </button>
            </>
          ) : !seasonFinished ? (
            <button
              type="button"
              onClick={onSimulateRound}
              className="min-h-[40px] px-4 py-2 bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 cursor-pointer flex-1 lg:flex-initial whitespace-nowrap"
            >
              <SkipForward className="w-3.5 h-3.5" />
              Avançar Semana
            </button>
          ) : null}

          {!seasonFinished && (
            <button
              type="button"
              onClick={onSimulateToSeasonEnd}
              title="Simular até o fim da temporada"
              className="min-h-[40px] px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-[#F4F7F5] rounded-xl inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <FastForward className="w-3.5 h-3.5 text-amber-600" />
              Fim da Época
            </button>
          )}
        </div>
      </section>

      {/* AREA A: Decisões Pendentes */}
      <section className="bg-white border border-[#E2E8E5] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                A. Decisões Pendentes do CEO
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {groupedStaffDecisions.length > 0
                  ? 'Clique no profissional que precisa de sua decisão para abrir a aba correspondente.'
                  : 'Nenhuma decisão pendente na mesa executiva.'}
              </p>
            </div>
            <span className="text-xs font-mono font-semibold text-slate-600 tabular-nums">
              {cabinet.pendingDecisions.length}{' '}
              {cabinet.pendingDecisions.length === 1 ? 'pendência' : 'pendências'}
            </span>
          </div>

          {groupedStaffDecisions.length === 0 ? (
            <div className="rounded-xl bg-[#F8FAF9] border border-[#E2E8E5] p-5 flex items-center gap-4">
              <CharacterPortrait
                id="staff_director"
                name={sportingDirector.name}
                role="staff"
                primaryColor={userClub.primaryColor}
                secondaryColor={userClub.secondaryColor}
                size={64}
              />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="text-sm font-bold text-slate-900 truncate">
                    {sportingDirector.name}
                  </span>
                  <span className="text-xs text-slate-500">
                    {hasActiveDirector ? 'Diretor de Futebol' : 'Diretoria de Futebol'}
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  “{ownerName}, não há nada pendente para sua decisão no momento. Assim que algum
                  setor precisar do seu aval, aviso por aqui.”
                </p>
              </div>
            </div>
          ) : (
            <div
              className={`grid grid-cols-1 ${
                groupedStaffDecisions.length >= 3
                  ? 'sm:grid-cols-2 lg:grid-cols-3'
                  : groupedStaffDecisions.length === 2
                    ? 'sm:grid-cols-2'
                    : ''
              } gap-3`}
            >
              {groupedStaffDecisions.map((group) => {
                const prio = PRIORITY_TEXT[group.priority];
                const tabLabel = WORKSPACE_TAB_LABELS[group.topItem.targetTab] || 'Setor';
                const extraCount = group.items.length - 1;
                return (
                  <button
                    key={group.key}
                    type="button"
                    onClick={() => handleOpenDecisionStaffTab(group.topItem)}
                    className="group w-full text-left rounded-xl border border-[#E2E8E5] hover:border-[#0F764A] bg-[#F8FAF9] hover:bg-[#E9F7F0]/55 p-4 flex flex-col justify-between gap-3 transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F764A]"
                  >
                    <div className="flex items-start gap-3.5 min-w-0">
                      <CharacterPortrait
                        id={group.requesterId}
                        name={group.requesterName}
                        role={group.portraitRole}
                        primaryColor={userClub.primaryColor}
                        secondaryColor={userClub.secondaryColor}
                        size={56}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-bold text-slate-900 truncate">
                          {group.requesterName}
                        </div>
                        <div className="text-xs text-slate-500 truncate">
                          {group.requesterRole}
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-slate-600">
                          <span className={`font-sans font-semibold ${prio.className}`}>
                            {prio.label}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {group.items.length}{' '}
                            {group.items.length === 1 ? 'decisão' : 'decisões'}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1 min-w-0">
                      <p className="text-xs text-slate-700 leading-relaxed line-clamp-2">
                        “{group.topItem.title}”
                      </p>
                      {extraCount > 0 && (
                        <div className="text-[11px] text-slate-500">
                          +{extraCount}{' '}
                          {extraCount === 1
                            ? 'outro assunto aguardando decisão'
                            : 'outros assuntos aguardando decisão'}
                        </div>
                      )}
                    </div>

                    <div className="pt-2.5 border-t border-[#E2E8E5]/80 flex items-center justify-between gap-2 text-xs font-semibold text-[#0F764A]">
                      <span className="truncate">Ir para {tabLabel}</span>
                      <ChevronRight className="w-4 h-4 shrink-0 transition-transform duration-150 group-hover:translate-x-0.5" />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
      </section>

      {/* AREA B: Agenda Executiva e Acontecimentos */}
      <section className="bg-white border border-[#E2E8E5] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-base font-bold text-slate-900">
            B. Agenda Executiva & Acontecimentos
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('news')}
            className="text-xs font-semibold text-[#0F764A] hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            Imprensa <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-6">
            {cabinet.agendaItems.length === 0 ? (
              <p className="text-xs text-slate-500 py-3">
                Nenhum evento crítico pendente nesta semana.
              </p>
            ) : (
              <div className="divide-y divide-[#EDF2EF]">
                {cabinet.agendaItems.map((ev) => {
                  const badge = PRIORITY_BADGE[ev.priority];
                  return (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={() => onNavigate(ev.targetTab)}
                      className="w-full py-2.5 first:pt-0 last:pb-0 text-left flex items-start justify-between gap-3 hover:bg-[#F8FAF9] -mx-2 px-2 rounded-lg transition-colors cursor-pointer"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold shrink-0 ${badge.className}`}
                          >
                            {ev.tag}
                          </span>
                          <span className="text-xs font-bold text-slate-900 truncate">
                            {ev.title}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">{ev.detail}</div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 mt-1" />
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="lg:col-span-6 space-y-2.5">
            {cabinet.leadNews && (
              <button
                type="button"
                onClick={() => {
                  onMarkNewsRead(cabinet.leadNews!.id);
                  onNavigate('news');
                }}
                className="w-full text-left p-3 rounded-xl bg-[#F8FAF9] hover:bg-[#EDF2EF] border border-[#E2E8E5] transition-colors cursor-pointer"
              >
                <div className="text-[11px] font-semibold text-[#0F764A]">
                  Manchete · {cabinet.leadNews.outlet}
                </div>
                <div className="text-xs font-bold text-slate-900 mt-0.5 line-clamp-2">
                  {cabinet.leadNews.headline}
                </div>
              </button>
            )}

            {cabinet.secondaryNews.length > 0 && (
              <div className="space-y-1.5">
                {cabinet.secondaryNews.map((art) => (
                  <button
                    key={art.id}
                    type="button"
                    onClick={() => {
                      onMarkNewsRead(art.id);
                      onNavigate('news');
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg bg-white hover:bg-[#F8FAF9] border border-[#EDF2EF] transition-colors cursor-pointer flex items-center justify-between gap-2 overflow-hidden"
                  >
                    <div className="min-w-0 flex-1 overflow-hidden leading-snug line-clamp-2">
                      <span className="text-[10px] font-semibold text-slate-500">
                        {art.outlet} ·{' '}
                      </span>
                      <span className="text-xs font-medium text-slate-800 break-words">
                        {art.headline}
                      </span>
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  </button>
                ))}
              </div>
            )}

            {cabinet.backstageAlert && (
              <button
                type="button"
                onClick={() => onNavigate('news')}
                className="w-full text-left px-3 py-2 rounded-xl bg-amber-50/60 hover:bg-amber-50 border border-amber-200/80 transition-colors cursor-pointer"
              >
                <div className="text-[10px] font-bold uppercase tracking-wide text-amber-800">
                  Bastidores · {cabinet.backstageAlert.label}
                </div>
                <div className="text-xs text-slate-700 mt-0.5 line-clamp-2">
                  {cabinet.backstageAlert.summary}
                </div>
              </button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
