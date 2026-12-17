import React, { useMemo } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BarChart3,
  Binoculars,
  Building2,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronRight,
  Clock,
  DollarSign,
  FastForward,
  GraduationCap,
  Home,
  Landmark,
  MessageSquare,
  Newspaper,
  Plane,
  Play,
  ShoppingBag,
  SkipForward,
  Sliders,
  Trophy,
  Users,
} from 'lucide-react';
import {
  Club,
  Fixture,
  GameState,
  LeagueStanding,
  NewsArticle,
  WorkspaceTab,
} from '../types/game';
import { ClubCrest } from './ClubCrest';
import { TOWN_TIER_LABELS } from '../engine/hometownEngine';
import {
  collectHubPendingDecisions,
  getUpcomingHubAgenda,
} from '../utils/calendarHelper';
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
  onMarkNewsRead: (articleId: string) => void;
  onPlayMatch: () => void;
  onOpenMatchReport: (fixtureId?: string) => void;
  onSimulateRound: () => void;
  onSimulateToSeasonEnd: () => void;
}

interface SectorLink {
  key?: string;
  id: WorkspaceTab;
  title: string;
  meta: string;
  alertText?: string;
  icon: React.ComponentType<{ className?: string }>;
  onClick?: () => void;
}

const NEWS_CATEGORY_LABELS: Record<NewsArticle['category'], string> = {
  desempenho: 'Desempenho',
  mercado: 'Mercado',
  diretoria: 'Diretoria',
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
  const coachName = state.owner.coach.name;
  const delegateCoach = state.owner.delegateLineupToCoach;
  const presidentDisplay = /^(presidente|ceo)$/i.test(ownerName.trim())
    ? 'CEO'
    : `CEO ${ownerName}`;

  const fanApproval =
    state.town.npcs.find((n) => n.id === 'npc_fans')?.approval ?? 70;

  const pendingDecisions = useMemo(
    () => collectHubPendingDecisions(state),
    [state],
  );

  const upcomingAgenda = useMemo(
    () => getUpcomingHubAgenda(state, 5),
    [state],
  );

  // Single source of truth: existing state.newsFeed
  const latestNews = useMemo(() => (state.newsFeed || []).slice(0, 3), [state.newsFeed]);
  const leadNews = latestNews[0] || null;
  const secondaryNews = latestNews.slice(1);

  const sectorGroups: Array<{ title: string; items: SectorLink[] }> = [
    {
      title: 'Futebol & Campo',
      items: [
        {
          id: 'squad',
          title: 'Elenco Principal',
          meta:
            loanedOutCount > 0
              ? `${squadCount} atletas · ${loanedOutCount} cedidos`
              : `${squadCount} atletas`,
          icon: Users,
        },
        {
          id: 'tactics',
          title: 'Diretrizes Táticas',
          meta: `${userClub.tactics.formation} · ${delegateCoach ? 'Autônomo' : 'Direto'}`,
          icon: Sliders,
        },
        {
          id: 'youth',
          title: 'Categorias de Base',
          meta: `${youthCount} jovens`,
          alertText: youthAlertsCount > 0 ? `${youthAlertsCount} alertas` : undefined,
          icon: GraduationCap,
        },
        {
          id: 'calendar',
          title: 'Calendário',
          meta: `Semana ${Math.min(state.currentRound, state.totalRounds)}/${state.totalRounds}`,
          icon: CalendarIcon,
        },
        {
          id: 'stats',
          title: 'Ligas & Copas',
          meta: `${userRank}º na ${shortLeagueName}`,
          icon: BarChart3,
        },
      ],
    },
    {
      title: 'Mercado & Finanças',
      items: [
        {
          id: 'transfers',
          title: 'Contratações',
          meta: `Verba ${formatMoney(userClub.transferBudget)}`,
          icon: ShoppingBag,
        },
        {
          id: 'scouting',
          title: 'Olheiros',
          meta: `${activeScoutsCount} olheiros · ${scoutReportsCount} relat.`,
          icon: Binoculars,
        },
        {
          id: 'finances',
          title: 'Finanças',
          meta: `Caixa ${formatMoney(userClub.balance)}`,
          icon: DollarSign,
        },
      ],
    },
    {
      title: 'Governança & Clube',
      items: [
        {
          key: 'president_office',
          id: 'conversations',
          title: 'Conselho Consultivo',
          meta: state.clubPresident
            ? `${state.clubPresident.identity.name} · ${state.clubPresident.identity.institutionalRole || 'Conselheiro Institucional'}`
            : 'Conselho Consultivo',
          icon: Landmark,
          onClick: onOpenPresidentOffice,
        },
        {
          id: 'hometown',
          title: 'Cidade & Dono',
          meta: `${state.town.cityName} · ${TOWN_TIER_LABELS[state.town.tier]}`,
          alertText:
            pendingProposalsCount > 0
              ? `${pendingProposalsCount} pendências`
              : undefined,
          icon: Building2,
        },
        {
          id: 'conversations',
          title: 'Conversas',
          meta: `Técnico ${coachName}`,
          icon: MessageSquare,
        },
        {
          id: 'news',
          title: 'Imprensa',
          meta: unreadNewsCount > 0 ? `${unreadNewsCount} não lidas` : 'Em dia',
          alertText: unreadNewsCount > 0 ? `${unreadNewsCount} novas` : undefined,
          icon: Newspaper,
        },
      ],
    },
  ];

  return (
    <div className="space-y-6">
      {/* 1. Club Identity & Live Situation Strip */}
      <section className="bg-white border border-[#E2E8E5] rounded-2xl px-5 py-4 shadow-[var(--shadow-card)] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <ClubCrest
            shortName={userClub.shortName}
            primaryColor={userClub.primaryColor}
            secondaryColor={userClub.secondaryColor}
            size={48}
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 truncate">
                {userClub.name}
              </h1>
              <span className="text-xs font-semibold text-[#0F764A] whitespace-nowrap">
                {userRank}º na {shortLeagueName}
              </span>
            </div>
            <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
              <span>{presidentDisplay}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                Temporada {state.season} · Semana {Math.min(state.currentRound, state.totalRounds)}/{state.totalRounds}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {userStanding?.points ?? 0} pts ({userStanding?.won ?? 0}V {userStanding?.drawn ?? 0}E {userStanding?.lost ?? 0}D)
              </span>
            </div>
          </div>
        </div>

        {/* Clean Key Club Pulse Figures */}
        <div className="grid grid-cols-3 gap-3 sm:gap-5 pt-3 lg:pt-0 border-t lg:border-t-0 border-[#EDF2EF] shrink-0">
          <div>
            <div className="text-xs text-slate-500">Caixa</div>
            <div className="font-mono font-bold text-sm sm:text-base text-slate-900 tabular-nums">
              {formatMoney(userClub.balance)}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Verba Mercado</div>
            <div className="font-mono font-bold text-sm sm:text-base text-[#0F764A] tabular-nums">
              {formatMoney(userClub.transferBudget)}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Torcida</div>
            <div className="font-mono font-bold text-sm sm:text-base text-slate-900 tabular-nums">
              {fanApproval}%
            </div>
          </div>
        </div>
      </section>

      {/* 2. Primary Focus Row: Next Match (Focal Anchor) + Pending Decisions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Next Match Card */}
        <section className="lg:col-span-7 bg-white border border-[#E2E8E5] rounded-2xl p-5 sm:p-6 shadow-[var(--shadow-card)] flex flex-col justify-between gap-5 relative overflow-hidden">
          {/* Subtle architectural pitch accent */}
          <svg
            className="pointer-events-none absolute -right-10 -bottom-10 w-64 h-64 opacity-[0.045]"
            viewBox="0 0 240 240"
            aria-hidden="true"
          >
            <circle cx="120" cy="120" r="82" fill="none" stroke="#0F764A" strokeWidth="3" />
            <line x1="120" y1="20" x2="120" y2="220" stroke="#0F764A" strokeWidth="3" />
            <circle cx="120" cy="120" r="8" fill="#0F764A" />
          </svg>

          <div className="relative z-10 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-[#0F764A] flex items-center gap-1.5">
                <Trophy className="w-3.5 h-3.5" />
                <span>
                  {nextFixture
                    ? `${nextFixture.competitionName || leagueName} · ${nextFixture.stageName || `Semana ${state.currentRound}`}`
                    : seasonFinished
                      ? `Temporada ${state.season} encerrada`
                      : `Semana ${state.currentRound} · Janela de copas paralelas`}
                </span>
              </div>

              <button
                type="button"
                onClick={() => onNavigate('calendar')}
                className="text-xs font-semibold text-slate-600 hover:text-[#0F764A] inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
              >
                <CalendarIcon className="w-3.5 h-3.5" />
                Calendário completo
              </button>
            </div>

            {nextFixture && opponentClub ? (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 py-2">
                <div className="flex items-center gap-3 min-w-0">
                  <ClubCrest
                    shortName={userClub.shortName}
                    primaryColor={userClub.primaryColor}
                    secondaryColor={userClub.secondaryColor}
                    size={50}
                  />
                  <div className="min-w-0">
                    <div className="font-display text-lg sm:text-xl font-bold text-slate-900 truncate">
                      {userClub.name}
                    </div>
                    <div className="text-xs text-slate-500 inline-flex items-center gap-1 truncate">
                      {nextFixture.homeClubId === userClub.id ? (
                        <>
                          <Home className="w-3.5 h-3.5 text-[#0F764A]" />
                          <span>Em casa · {userClub.stadiumName}</span>
                        </>
                      ) : (
                        <>
                          <Plane className="w-3.5 h-3.5 text-slate-500" />
                          <span>Fora · {opponentClub.stadiumName}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="text-left sm:text-center shrink-0">
                  <div className="font-mono text-xs font-bold tracking-wider text-slate-400">
                    {nextFixture.isKnockout ? 'MATA-MATA · VS' : 'VS'}
                  </div>
                </div>

                <div className="flex items-center gap-3 min-w-0 sm:flex-row-reverse sm:text-right">
                  <ClubCrest
                    shortName={opponentClub.shortName}
                    primaryColor={opponentClub.primaryColor}
                    secondaryColor={opponentClub.secondaryColor}
                    size={46}
                  />
                  <div className="min-w-0">
                    <div className="font-display text-base sm:text-lg font-bold text-slate-900 truncate">
                      {opponentClub.name}
                    </div>
                    <div className="text-xs text-slate-500 font-mono tabular-nums">
                      {opponentClub.tactics.formation} · Rep {opponentClub.reputation}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-3">
                <div className="font-display text-lg font-bold text-slate-900">
                  {seasonFinished
                    ? `Todas as ${state.totalRounds} semanas da temporada foram concluídas`
                    : `Sem partida agendada para o ${userClub.shortName} nesta semana`}
                </div>
                <p className="text-sm text-slate-600 mt-1">
                  {seasonFinished
                    ? 'Revise o balanço da época e inicie a próxima temporada.'
                    : 'Avance o calendário para simular os jogos paralelos e seguir para o próximo compromisso.'}
                </p>
              </div>
            )}

            {lastMatch && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 pt-2 border-t border-[#EDF2EF]">
                <span className="font-mono tabular-nums">
                  Último resultado:{' '}
                  <span className="font-semibold text-slate-800">
                    {state.clubs[lastMatch.homeClubId]?.shortName} {lastMatch.homeGoals}–
                    {lastMatch.awayGoals} {state.clubs[lastMatch.awayClubId]?.shortName}
                    {lastMatch.penaltiesScore ? ` (${lastMatch.penaltiesScore})` : ''}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => onOpenMatchReport(lastMatch.id)}
                  className="text-xs font-semibold text-[#0F764A] hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  Ver Relatório
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Primary Match Actions */}
          <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
            {nextFixture ? (
              <>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={onPlayMatch}
                    className="min-h-[44px] px-5 py-2.5 bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap flex-1 sm:flex-initial"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    Jogar Partida
                  </button>
                  <button
                    type="button"
                    onClick={onSimulateRound}
                    className="min-h-[44px] px-4 py-2.5 bg-[#F4F7F5] hover:bg-[#EDF2EF] border border-[#CBD5D0] text-slate-800 text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap flex-1 sm:flex-initial"
                  >
                    <SkipForward className="w-4 h-4 text-slate-600" />
                    Simular Rodada
                  </button>
                </div>

                <button
                  type="button"
                  onClick={onSimulateToSeasonEnd}
                  className="min-h-[40px] px-3 py-2 text-xs font-semibold text-slate-500 hover:text-slate-800 hover:bg-[#F4F7F5] rounded-lg inline-flex items-center justify-center sm:justify-end gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <FastForward className="w-3.5 h-3.5 text-amber-600" />
                  Simular até fim da época
                </button>
              </>
            ) : !seasonFinished ? (
              <div className="flex flex-wrap items-center gap-2.5 w-full justify-between">
                <button
                  type="button"
                  onClick={onSimulateRound}
                  className="min-h-[44px] px-5 py-2.5 bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <SkipForward className="w-4 h-4" />
                  Avançar Semana
                </button>
                <button
                  type="button"
                  onClick={onSimulateToSeasonEnd}
                  className="min-h-[40px] px-3 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-[#F4F7F5] rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <FastForward className="w-3.5 h-3.5 text-amber-600" />
                  Finalizar Temporada
                </button>
              </div>
            ) : null}
          </div>
        </section>

        {/* Pending Decisions Panel (Urgent Queue) */}
        <section className="lg:col-span-5 bg-white border border-[#E2E8E5] rounded-2xl p-5 sm:p-6 shadow-[var(--shadow-card)] flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-bold text-slate-900">
                Decisões Pendentes
              </h2>
              <span className="text-xs font-mono font-semibold text-slate-500 tabular-nums">
                {pendingDecisions.length} {pendingDecisions.length === 1 ? 'item' : 'itens'}
              </span>
            </div>

            {pendingDecisions.length === 0 ? (
              <div className="rounded-xl bg-[#F8FAF9] border border-[#EDF2EF] p-5 flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-[#0F764A] shrink-0 mt-0.5" />
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    Diretoria em dia
                  </div>
                  <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                    Nenhuma proposta executiva, alerta crítico da base ou negociação pendente neste momento.
                  </p>
                </div>
              </div>
            ) : (
              <div className="divide-y divide-[#EDF2EF]">
                {pendingDecisions.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onNavigate(item.targetTab)}
                    className="w-full min-h-[54px] py-2.5 first:pt-1 last:pb-1 text-left flex items-center justify-between gap-3 hover:bg-[#F8FAF9] -mx-2 px-2 rounded-lg transition-colors cursor-pointer group"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <AlertCircle
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          item.priority === 'alta' ? 'text-amber-600' : 'text-sky-700'
                        }`}
                      />
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 truncate group-hover:text-[#0F764A] transition-colors">
                          {item.title}
                        </div>
                        <div className="text-xs text-slate-500 truncate">
                          {item.subtitle}
                        </div>
                      </div>
                    </div>

                    <span className="text-xs font-semibold text-[#0F764A] inline-flex items-center gap-0.5 shrink-0 whitespace-nowrap">
                      {item.actionLabel}
                      <ChevronRight className="w-3.5 h-3.5" />
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-[#EDF2EF] flex items-center justify-between text-xs text-slate-500">
            <span>Técnico: {coachName}</span>
            <button
              type="button"
              onClick={() => onNavigate('conversations')}
              className="font-semibold text-slate-700 hover:text-[#0F764A] inline-flex items-center gap-1 cursor-pointer"
            >
              Abrir Gabinete
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </section>
      </div>

      {/* 3. Editorial Row: Club Newspaper (Single News Feed) + Upcoming Agenda */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Club Newspaper */}
        <section className="lg:col-span-7 bg-white border border-[#E2E8E5] rounded-2xl p-5 sm:p-6 shadow-[var(--shadow-card)] flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="font-display text-base font-bold text-slate-900">
                  Jornal do Clube
                </h2>
                {unreadNewsCount > 0 && (
                  <span className="text-xs font-semibold text-amber-800">
                    · {unreadNewsCount} {unreadNewsCount === 1 ? 'nova' : 'novas'}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => onNavigate('news')}
                className="text-xs font-semibold text-[#0F764A] hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                Edição completa
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {(() => {
              const pendingRep = (state.pressAI?.pendingRepercussions || []).find(
                (p) => p.status === 'pendente',
              );
              const latestReaction = state.pressAI?.characterReactions?.[0];
              if (!pendingRep && !latestReaction) return null;
              return (
                <button
                  type="button"
                  onClick={() => onNavigate('news')}
                  className="w-full text-left px-3.5 py-2 rounded-lg bg-[#F8FAF9] hover:bg-[#EDF2EF] border border-[#E2E8E5] text-xs text-slate-700 flex items-center justify-between gap-2 cursor-pointer transition-colors"
                >
                  <span className="truncate">
                    <strong className={pendingRep ? 'text-amber-800' : 'text-[#0F764A]'}>
                      {pendingRep ? 'Cobrança na imprensa:' : 'Nos bastidores:'}
                    </strong>{' '}
                    {pendingRep ? pendingRep.headline : latestReaction!.summary}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                </button>
              );
            })()}

            {leadNews ? (
              <div className="space-y-3.5">
                <button
                  type="button"
                  onClick={() => {
                    onMarkNewsRead(leadNews.id);
                    onNavigate('news');
                  }}
                  className="w-full text-left p-4 rounded-xl bg-[#F8FAF9] hover:bg-[#EDF2EF]/80 border border-[#E2E8E5] transition-colors cursor-pointer block"
                >
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                    <span className="font-semibold text-[#0F764A]">
                      {NEWS_CATEGORY_LABELS[leadNews.category]}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{leadNews.outlet}</span>
                    {leadNews.journalistName && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-slate-600">{leadNews.journalistName}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{leadNews.dayLabel}</span>
                    {!leadNews.read && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-amber-700">Nova</span>
                      </>
                    )}
                  </div>
                  <h3 className="font-display text-base sm:text-lg font-bold text-slate-900 mt-1.5 leading-snug">
                    {leadNews.headline}
                  </h3>
                  <p className="text-sm text-slate-600 mt-1.5 line-clamp-2 leading-relaxed">
                    {leadNews.summary}
                  </p>
                </button>

                {secondaryNews.length > 0 && (
                  <div className="divide-y divide-[#EDF2EF]">
                    {secondaryNews.map((article) => (
                      <button
                        key={article.id}
                        type="button"
                        onClick={() => {
                          onMarkNewsRead(article.id);
                          onNavigate('news');
                        }}
                        className="w-full min-h-[48px] py-2.5 text-left flex items-start justify-between gap-3 hover:bg-[#F8FAF9] -mx-2 px-2 rounded-lg transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-800 truncate">
                            {article.headline}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            {NEWS_CATEGORY_LABELS[article.category]} · {article.outlet} · {article.dayLabel}
                          </div>
                        </div>
                        {!article.read && (
                          <span className="text-xs font-semibold text-amber-700 shrink-0">
                            Nova
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <p className="text-sm text-slate-500 py-4">
                Nenhuma notícia registrada ainda nesta temporada.
              </p>
            )}
          </div>
        </section>

        {/* Upcoming Agenda */}
        <section className="lg:col-span-5 bg-white border border-[#E2E8E5] rounded-2xl p-5 sm:p-6 shadow-[var(--shadow-card)] flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-bold text-slate-900">
                Agenda Próxima
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('calendar')}
                className="text-xs font-semibold text-[#0F764A] hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                Abrir calendário
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="divide-y divide-[#EDF2EF]">
              {upcomingAgenda.map((week) => {
                const fx = week.userFixture;
                const opp = week.opponent;
                const isCurrent = week.status === 'current';
                return (
                  <button
                    key={week.round}
                    type="button"
                    onClick={() => onNavigate('calendar')}
                    className="w-full min-h-[52px] py-2.5 first:pt-1 last:pb-1 text-left flex items-center justify-between gap-3 hover:bg-[#F8FAF9] -mx-2 px-2 rounded-lg transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-10 text-center font-mono text-xs font-bold py-1 rounded-md shrink-0 tabular-nums ${
                          isCurrent
                            ? 'bg-[#E9F7F0] text-[#0F764A]'
                            : 'bg-[#EDF2EF] text-slate-600'
                        }`}
                      >
                        S{week.round}
                      </div>

                      <div className="min-w-0">
                        {fx && opp ? (
                          <>
                            <div className="text-sm font-semibold text-slate-900 truncate">
                              {week.isUserHome ? 'vs' : '@'} {opp.name}
                            </div>
                            <div className="text-xs text-slate-500 truncate">
                              {fx.competitionName || shortLeagueName} · {week.isUserHome ? 'Casa' : 'Fora'}
                              {fx.isKnockout ? ' · Mata-mata' : ''}
                            </div>
                          </>
                        ) : week.reservedCupSlots.length > 0 ? (
                          <>
                            <div className="text-sm font-semibold text-slate-900 truncate">
                              {week.reservedCupSlots[0].cupShortName}
                            </div>
                            <div className="text-xs text-slate-500 truncate">
                              {week.reservedCupSlots[0].stageName} (janela reservada)
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="text-sm font-medium text-slate-700 truncate">
                              Semana sem partida
                            </div>
                            <div className="text-xs text-slate-500 truncate">
                              Copas paralelas
                            </div>
                          </>
                        )}
                      </div>
                    </div>

                    {week.milestones.length > 0 ? (
                      <span
                        title={week.milestones[0].title}
                        className="text-xs font-semibold text-amber-700 inline-flex items-center gap-1 shrink-0"
                      >
                        <Clock className="w-3.5 h-3.5" />
                        Marco
                      </span>
                    ) : isCurrent ? (
                      <span className="text-xs font-semibold text-[#0F764A] shrink-0">
                        Atual
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      </div>

      {/* 4. Organized Sector Access (Clean Hierarchy, No Repetitive Giant Boxes) */}
      <section className="space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {sectorGroups.map((group) => (
            <div
              key={group.title}
              className="bg-white border border-[#E2E8E5] rounded-2xl p-4 sm:p-5 shadow-[var(--shadow-card)] space-y-2.5"
            >
              <h2 className="font-display text-sm font-bold text-slate-500 px-1">
                {group.title}
              </h2>

              <div className="divide-y divide-[#EDF2EF]">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.key || item.id}
                      type="button"
                      onClick={() => (item.onClick ? item.onClick() : onNavigate(item.id))}
                      className="w-full min-h-[50px] py-2.5 px-2 text-left flex items-center justify-between gap-3 hover:bg-[#F8FAF9] rounded-lg transition-colors cursor-pointer group"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-lg bg-[#F4F7F5] border border-[#E2E8E5] flex items-center justify-center shrink-0 group-hover:border-[#B8E6CF] group-hover:bg-[#E9F7F0] transition-colors">
                          <Icon className="w-4 h-4 text-[#0F764A]" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-900 truncate group-hover:text-[#0F764A] transition-colors">
                            {item.title}
                          </div>
                          <div className="text-xs text-slate-500 font-mono tabular-nums truncate">
                            {item.meta}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {item.alertText && (
                          <span className="text-xs font-semibold text-amber-700 whitespace-nowrap">
                            {item.alertText}
                          </span>
                        )}
                        <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-[#0F764A] transition-colors" />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
