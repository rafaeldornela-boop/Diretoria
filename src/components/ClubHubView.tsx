import React, { useMemo, useState } from 'react';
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
  ShieldCheck,
  ShoppingBag,
  SkipForward,
  Sliders,
  Target,
  Trophy,
  Users,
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
import { TOWN_TIER_LABELS } from '../engine/hometownEngine';
import {
  buildCEOCabinetData,
  type CabinetPriority,
  type CEOPendingDecisionItem,
} from '../engine/ceoCabinetEngine';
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

interface SectorLink {
  key?: string;
  id: WorkspaceTab;
  title: string;
  meta: string;
  alertText?: string;
  icon: React.ComponentType<{ className?: string }>;
  onClick?: () => void;
}

const PRIORITY_BADGE: Record<CabinetPriority, { label: string; className: string }> = {
  urgente: { label: 'Urgente', className: 'bg-rose-100 text-rose-800 border-rose-200' },
  importante: { label: 'Importante', className: 'bg-amber-100 text-amber-800 border-amber-200' },
  informativo: { label: 'Informativo', className: 'bg-slate-100 text-slate-700 border-slate-200' },
};

const STANCE_BADGE: Record<'alinhado' | 'ressalva' | 'divergente', { label: string; className: string }> = {
  alinhado: { label: 'Alinhado', className: 'bg-emerald-100 text-emerald-800' },
  ressalva: { label: 'Ressalva', className: 'bg-amber-100 text-amber-800' },
  divergente: { label: 'Divergente', className: 'bg-rose-100 text-rose-800' },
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
  const coachName = state.owner.coach.name;
  const delegateCoach = state.owner.delegateLineupToCoach;

  const cabinet = useMemo(() => buildCEOCabinetData(state), [state]);
  const [selectedStaffId, setSelectedStaffId] = useState<string>('rep_coach');
  const activeStaffReport =
    cabinet.staffReports.find((r) => r.id === selectedStaffId) || cabinet.staffReports[0];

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
          title: 'Finanças & Governança',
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
            ? `${state.clubPresident.identity.name} · Consultivo`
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

  const policy = state.governance?.financialPolicy;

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

        <div className="grid grid-cols-3 gap-4 sm:gap-6 pt-3 lg:pt-0 border-t lg:border-t-0 border-[#EDF2EF] shrink-0">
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
            <div className="text-[11px] text-slate-500">Torcida</div>
            <div className="font-mono font-bold text-sm sm:text-base text-slate-900 tabular-nums">
              {cabinet.snapshot.institutional.fanApproval}%
            </div>
          </div>
        </div>
      </section>

      {/* AREA A: Visão Executiva (6 concise pulse cards) + Match Control */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* 6 Executive Pulse Summaries */}
        <div className="lg:col-span-7 bg-white border border-[#E2E8E5] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-bold text-slate-900">
              A. Visão Executiva do Clube
            </h2>
            <span className="text-[11px] text-slate-500">
              Síntese gerencial em tempo real
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
            <button
              type="button"
              onClick={() => onNavigate('stats')}
              className="text-left p-3 rounded-xl bg-[#F8FAF9] hover:bg-[#EDF2EF] border border-[#E2E8E5] transition-colors cursor-pointer"
            >
              <div className="text-[11px] font-semibold text-[#0F764A]">Esportivo</div>
              <div className="text-sm font-bold text-slate-900 mt-0.5 font-mono tabular-nums">
                {cabinet.snapshot.sporting.rank}º · {cabinet.snapshot.sporting.recordLabel}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 line-clamp-2">
                {cabinet.snapshot.sporting.summary}
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('finances')}
              className="text-left p-3 rounded-xl bg-[#F8FAF9] hover:bg-[#EDF2EF] border border-[#E2E8E5] transition-colors cursor-pointer"
            >
              <div className="text-[11px] font-semibold text-[#0F764A]">Saúde Financeira</div>
              <div
                className={`text-sm font-bold mt-0.5 font-mono tabular-nums ${
                  cabinet.snapshot.financial.riskLevel === 'critico'
                    ? 'text-rose-700'
                    : cabinet.snapshot.financial.riskLevel === 'atencao'
                      ? 'text-amber-700'
                      : 'text-slate-900'
                }`}
              >
                {cabinet.snapshot.financial.weeklyNet >= 0 ? '+' : ''}
                {formatMoney(cabinet.snapshot.financial.weeklyNet)}/sem
              </div>
              <div className="text-[11px] text-slate-500 mt-1 line-clamp-2">
                {cabinet.snapshot.financial.summary}
              </div>
            </button>

            <button
              type="button"
              onClick={onOpenPresidentOffice}
              className="text-left p-3 rounded-xl bg-[#F8FAF9] hover:bg-[#EDF2EF] border border-[#E2E8E5] transition-colors cursor-pointer"
            >
              <div className="text-[11px] font-semibold text-[#0F764A]">Clima Institucional</div>
              <div className="text-sm font-bold text-slate-900 mt-0.5 font-mono tabular-nums">
                Rep. {cabinet.snapshot.institutional.reputation} · Torcida{' '}
                {cabinet.snapshot.institutional.fanApproval}%
              </div>
              <div className="text-[11px] text-slate-500 mt-1 line-clamp-2">
                {cabinet.snapshot.institutional.summary}
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('squad')}
              className="text-left p-3 rounded-xl bg-[#F8FAF9] hover:bg-[#EDF2EF] border border-[#E2E8E5] transition-colors cursor-pointer"
            >
              <div className="text-[11px] font-semibold text-[#0F764A]">Elenco Principal</div>
              <div className="text-sm font-bold text-slate-900 mt-0.5 font-mono tabular-nums">
                {cabinet.snapshot.squad.seniorCount} atletas · Moral {cabinet.snapshot.squad.avgMorale}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 line-clamp-2">
                {cabinet.snapshot.squad.summary}
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('youth')}
              className="text-left p-3 rounded-xl bg-[#F8FAF9] hover:bg-[#EDF2EF] border border-[#E2E8E5] transition-colors cursor-pointer"
            >
              <div className="text-[11px] font-semibold text-[#0F764A]">Categorias de Base</div>
              <div className="text-sm font-bold text-slate-900 mt-0.5 font-mono tabular-nums">
                {cabinet.snapshot.youth.youthCount} jovens · Nível{' '}
                {cabinet.snapshot.youth.facilityLevel}/5
              </div>
              <div className="text-[11px] text-slate-500 mt-1 line-clamp-2">
                {cabinet.snapshot.youth.summary}
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('finances')}
              className="text-left p-3 rounded-xl bg-[#F8FAF9] hover:bg-[#EDF2EF] border border-[#E2E8E5] transition-colors cursor-pointer"
            >
              <div className="text-[11px] font-semibold text-[#0F764A]">Projetos</div>
              <div className="text-sm font-bold text-slate-900 mt-0.5 font-mono tabular-nums">
                {cabinet.snapshot.projects.inExecutionCount} em curso ·{' '}
                {cabinet.snapshot.projects.awaitingApprovalCount} p/ aval
              </div>
              <div className="text-[11px] text-slate-500 mt-1 line-clamp-2">
                {cabinet.snapshot.projects.summary}
              </div>
            </button>
          </div>
        </div>

        {/* Next Match & Calendar Progression Card */}
        <div className="lg:col-span-5 bg-white border border-[#E2E8E5] rounded-2xl p-5 shadow-[var(--shadow-card)] flex flex-col justify-between gap-4 relative overflow-hidden">
          <div className="space-y-3">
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
              <div className="flex items-center justify-between gap-3 py-1">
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

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {nextFixture ? (
              <>
                <button
                  type="button"
                  onClick={onPlayMatch}
                  className="min-h-[40px] px-4 py-2 bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 cursor-pointer flex-1"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  Jogar Partida
                </button>
                <button
                  type="button"
                  onClick={onSimulateRound}
                  className="min-h-[40px] px-3.5 py-2 bg-[#F4F7F5] hover:bg-[#EDF2EF] border border-[#CBD5D0] text-slate-800 text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                  Simular
                </button>
              </>
            ) : !seasonFinished ? (
              <button
                type="button"
                onClick={onSimulateRound}
                className="min-h-[40px] px-4 py-2 bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 cursor-pointer flex-1"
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
                className="min-h-[40px] px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-[#F4F7F5] rounded-xl inline-flex items-center gap-1 cursor-pointer"
              >
                <FastForward className="w-3.5 h-3.5 text-amber-600" />
                Fim da Época
              </button>
            )}
          </div>
        </div>
      </section>

      {/* AREA B (Decisões Pendentes) & AREA C (Relatórios do Staff) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* AREA B: Decisões Pendentes */}
        <section className="lg:col-span-7 bg-white border border-[#E2E8E5] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                B. Decisões Pendentes do CEO
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Apenas exceções, aprovações estratégicas e propostas que exigem sua autoridade executiva.
              </p>
            </div>
            <span className="text-xs font-mono font-semibold text-slate-600 tabular-nums">
              {cabinet.pendingDecisions.length}{' '}
              {cabinet.pendingDecisions.length === 1 ? 'pendência' : 'pendências'}
            </span>
          </div>

          {cabinet.pendingDecisions.length === 0 ? (
            <div className="rounded-xl bg-[#F8FAF9] border border-[#EDF2EF] p-5 flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-[#0F764A] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="text-sm font-semibold text-slate-900">
                  Nenhuma decisão bloqueante para o CEO
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  O staff está operando dentro da autonomia delegada e das políticas vigentes.
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {cabinet.pendingDecisions.map((item) => {
                const badge = PRIORITY_BADGE[item.priority];
                return (
                  <div
                    key={item.id}
                    className="rounded-xl border border-[#E2E8E5] bg-[#F8FAF9] p-4 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                        <span className="text-xs font-semibold text-slate-700">
                          {item.requesterName} · {item.requesterRole}
                        </span>
                      </div>
                      {item.financialImpact !== 0 && (
                        <span
                          className={`font-mono text-xs font-bold tabular-nums ${
                            item.financialImpact > 0 ? 'text-rose-700' : 'text-emerald-700'
                          }`}
                        >
                          {item.financialImpact > 0
                            ? `Custo: ${formatMoney(item.financialImpact)}`
                            : `Receita: +${formatMoney(Math.abs(item.financialImpact))}`}
                        </span>
                      )}
                    </div>

                    <div>
                      <h3 className="text-sm font-bold text-slate-900">{item.title}</h3>
                      <p className="text-xs text-slate-600 mt-0.5">{item.justification}</p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] bg-white border border-[#EDF2EF] rounded-lg p-2.5">
                      <div>
                        <span className="font-semibold text-slate-700">Consequência: </span>
                        <span className="text-slate-600">{item.expectedConsequences}</span>
                      </div>
                      <div>
                        <span className="font-semibold text-slate-700">Parecer: </span>
                        <span className="text-slate-600">{item.recommendation}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {item.financialImpact > 0 &&
                        userClub.balance < item.financialImpact &&
                        (item.kind === 'executive_proposal' || item.kind === 'strategic_project') && (
                          <span className="w-full text-[11px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1">
                            Saldo insuficiente no caixa ({formatMoney(userClub.balance)}) para cobrir este custo ({formatMoney(item.financialImpact)}).
                          </span>
                        )}

                      {item.kind === 'executive_proposal' && item.proposalId && onResolveProposal && (
                        <>
                          <button
                            type="button"
                            onClick={() => onResolveProposal(item.proposalId!, true)}
                            className="px-3 py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold cursor-pointer"
                          >
                            Aprovar
                          </button>
                          <button
                            type="button"
                            onClick={() => onResolveProposal(item.proposalId!, false)}
                            className="px-3 py-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold cursor-pointer"
                          >
                            Rejeitar
                          </button>
                        </>
                      )}

                      {item.kind === 'strategic_project' && item.projectId && (
                        <>
                          {onApproveProject && item.supportsDirectResolve && (
                            <button
                              type="button"
                              disabled={userClub.balance < item.financialImpact}
                              onClick={() => onApproveProject(item.projectId!)}
                              className="px-3 py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] disabled:bg-[#E2E8E5] disabled:text-slate-500 text-white text-xs font-semibold cursor-pointer"
                            >
                              Aprovar & Executar
                            </button>
                          )}
                          {onCancelProject && (
                            <button
                              type="button"
                              onClick={() => onCancelProject(item.projectId!)}
                              className="px-3 py-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold cursor-pointer"
                            >
                              Rejeitar
                            </button>
                          )}
                        </>
                      )}

                      {item.kind === 'market_action' &&
                        item.incomingOfferId &&
                        onRespondIncomingOffer && (
                          <>
                            <button
                              type="button"
                              onClick={() => onRespondIncomingOffer(item.incomingOfferId!, 'accept')}
                              className="px-3 py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold cursor-pointer"
                            >
                              Aceitar Oferta
                            </button>
                            <button
                              type="button"
                              onClick={() => onRespondIncomingOffer(item.incomingOfferId!, 'reject')}
                              className="px-3 py-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold cursor-pointer"
                            >
                              Recusar Oferta
                            </button>
                          </>
                        )}

                      {item.kind === 'market_action' &&
                        item.loanPlayerId &&
                        onExerciseLoanOption &&
                        onDeclineLoanOption && (
                          <>
                            <button
                              type="button"
                              onClick={() => onExerciseLoanOption(item.loanPlayerId!)}
                              className="px-3 py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold cursor-pointer"
                            >
                              Exercer Compra
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeclineLoanOption(item.loanPlayerId!)}
                              className="px-3 py-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold cursor-pointer"
                            >
                              Declinar Opção
                            </button>
                          </>
                        )}

                      {item.supportsAdjustments && (
                        <button
                          type="button"
                          onClick={() =>
                            onRequestAdjustment
                              ? onRequestAdjustment(item)
                              : onNavigate(item.targetTab)
                          }
                          className="px-3 py-1.5 rounded-lg border border-[#CBD5D0] bg-white hover:bg-[#EDF2EF] text-slate-700 text-xs font-semibold cursor-pointer"
                        >
                          Solicitar Ajustes
                        </button>
                      )}

                      {!item.supportsDirectResolve && (
                        <button
                          type="button"
                          onClick={() => onNavigate(item.targetTab)}
                          className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          {item.actionLabel} <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Staff Delegated Autonomy Reminder */}
          <div className="pt-3 border-t border-[#EDF2EF]">
            <div className="text-[11px] font-semibold text-slate-700 flex items-center gap-1.5 mb-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#0F764A]" />
              Autonomia Delegada em Operação
            </div>
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-slate-500">
              {cabinet.delegatedAutonomySummary.map((line, i) => (
                <li key={i} className="truncate" title={line}>
                  • {line}
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* AREA C: Relatórios do Staff (Compact interactive executive switcher) */}
        <section className="lg:col-span-5 bg-white border border-[#E2E8E5] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                C. Relatórios do Staff
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Diagnósticos e pareceres por área (sem exigir aprovação rotineira).
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {cabinet.staffReports.map((rep) => {
              const active = rep.id === activeStaffReport?.id;
              return (
                <button
                  key={rep.id}
                  type="button"
                  onClick={() => setSelectedStaffId(rep.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#0F764A] text-white'
                      : 'bg-[#F4F7F5] text-slate-700 hover:bg-[#EDF2EF]'
                  }`}
                >
                  {rep.specialty === 'esportivo'
                    ? 'Treinador'
                    : rep.specialty === 'mercado'
                      ? 'Dir. Futebol'
                      : rep.specialty === 'financeiro'
                        ? 'CFO'
                        : rep.specialty === 'base'
                          ? 'Dir. Base'
                          : 'Conselheiro'}
                </button>
              );
            })}
          </div>

          {activeStaffReport && (
            <div className="rounded-xl border border-[#E2E8E5] bg-[#F8FAF9] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-bold text-slate-900">{activeStaffReport.name}</div>
                  <div className="text-[11px] text-slate-500">{activeStaffReport.roleLabel}</div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                    STANCE_BADGE[activeStaffReport.stance].className
                  }`}
                >
                  {STANCE_BADGE[activeStaffReport.stance].label}
                </span>
              </div>

              <div className="text-xs font-semibold text-slate-800">
                {activeStaffReport.headline}
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                {activeStaffReport.reportSummary}
              </p>

              <div className="rounded-lg bg-white border border-[#EDF2EF] p-2.5 text-xs space-y-1">
                <div className="font-semibold text-slate-800">Recomendação:</div>
                <div className="text-slate-600">{activeStaffReport.recommendation}</div>
                <div className="text-[11px] text-slate-400 pt-0.5">
                  {activeStaffReport.autonomyNote}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {activeStaffReport.conversationCategory &&
                  activeStaffReport.conversationContactId &&
                  onOpenConversation && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenConversation(
                          activeStaffReport.conversationCategory!,
                          activeStaffReport.conversationContactId!,
                        )
                      }
                      className="px-3 py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      Conversar
                    </button>
                  )}
                {activeStaffReport.targetTab && (
                  <button
                    type="button"
                    onClick={() => onNavigate(activeStaffReport.targetTab!)}
                    className="px-3 py-1.5 rounded-lg border border-[#CBD5D0] bg-white hover:bg-[#EDF2EF] text-slate-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    Abrir Setor <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* AREA D (Monitoramento Estratégico) & AREA E (Agenda Executiva e Acontecimentos) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* AREA D: Monitoramento Estratégico */}
        <section className="lg:col-span-7 bg-white border border-[#E2E8E5] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
              <Target className="w-4 h-4 text-[#0F764A]" />
              D. Monitoramento Estratégico
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('finances')}
              className="text-xs font-semibold text-[#0F764A] hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              Gerir em Finanças <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Institutional Objectives Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {cabinet.objectives.slice(0, 4).map((obj) => (
              <div
                key={obj.id}
                className="rounded-xl bg-[#F8FAF9] border border-[#E2E8E5] p-3 space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-700 truncate">
                    {obj.title}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                      obj.status === 'atingido'
                        ? 'bg-emerald-100 text-emerald-800'
                        : obj.status === 'em_risco' || obj.status === 'nao_atingido'
                          ? 'bg-rose-100 text-rose-800'
                          : 'bg-sky-100 text-sky-800'
                    }`}
                  >
                    {obj.status === 'atingido'
                      ? 'Atingido'
                      : obj.status === 'em_risco'
                        ? 'Em Risco'
                        : obj.status === 'nao_atingido'
                          ? 'Não Atingido'
                          : 'Em Curso'}
                  </span>
                </div>
                <div className="text-[11px] font-mono text-slate-600 tabular-nums">
                  Atual:{' '}
                  {obj.unit === 'dinheiro'
                    ? formatMoney(obj.currentValue)
                    : obj.unit === 'posicao'
                      ? `${obj.currentValue}º`
                      : obj.currentValue}{' '}
                  / Meta:{' '}
                  {obj.unit === 'dinheiro'
                    ? formatMoney(obj.targetValue)
                    : obj.unit === 'posicao'
                      ? `${obj.targetValue}º`
                      : obj.targetValue}
                </div>
              </div>
            ))}
          </div>

          {/* Budget Guardrails & Future Commitments */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs font-mono tabular-nums pt-1">
            <div className="rounded-lg bg-[#F4F7F5] border border-[#E2E8E5] p-3">
              <div className="text-[11px] font-sans text-slate-500">Reserva Mínima</div>
              <div className="font-bold text-slate-900 mt-0.5">
                {formatMoney(policy?.minCashReserve ?? 0)}
              </div>
            </div>
            <div className="rounded-lg bg-[#F4F7F5] border border-[#E2E8E5] p-3">
              <div className="text-[11px] font-sans text-slate-500">Saldo Projetado Época</div>
              <div className="font-bold text-slate-900 mt-0.5">
                {formatMoney(cabinet.projections.projectedSeasonEndBalance)}
              </div>
            </div>
            <div className="rounded-lg bg-[#F4F7F5] border border-[#E2E8E5] p-3">
              <div className="text-[11px] font-sans text-slate-500">Compromissos Futuros</div>
              <div className="font-bold text-slate-900 mt-0.5">
                {formatMoney(
                  cabinet.projections.futureTransferCommitments +
                    cabinet.projections.approvedProjectsCommitment,
                )}
              </div>
            </div>
          </div>

          {/* Active Strategic Projects */}
          {cabinet.activeProjects.length > 0 && (
            <div className="space-y-1.5 pt-1">
              <div className="text-xs font-semibold text-slate-700">Projetos Estratégicos</div>
              <div className="divide-y divide-[#EDF2EF] border border-[#E2E8E5] rounded-xl bg-[#F8FAF9]">
                {cabinet.activeProjects.slice(0, 3).map((proj) => (
                  <div
                    key={proj.id}
                    className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="font-semibold text-slate-800 truncate">{proj.name}</span>
                    <span className="font-mono text-[11px] text-emerald-700 shrink-0">
                      {proj.status === 'em_execucao'
                        ? `Previsão T${proj.expectedCompletionSeason}·S${proj.expectedCompletionRound}`
                        : proj.status === 'concluido'
                          ? 'Concluído'
                          : 'Pendente'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* AREA E: Agenda Executiva e Acontecimentos */}
        <section className="lg:col-span-5 bg-white border border-[#E2E8E5] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-bold text-slate-900">
              E. Agenda Executiva & Acontecimentos
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('news')}
              className="text-xs font-semibold text-[#0F764A] hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              Imprensa <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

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
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${badge.className}`}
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
                  className="w-full text-left px-3 py-2 rounded-lg bg-white hover:bg-[#F8FAF9] border border-[#EDF2EF] transition-colors cursor-pointer flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <span className="text-[10px] font-semibold text-slate-500">{art.outlet} · </span>
                    <span className="text-xs font-medium text-slate-800 truncate">{art.headline}</span>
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
        </section>
      </div>

      {/* Quick Sector Access */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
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
                    className="w-full min-h-[48px] py-2 px-2 text-left flex items-center justify-between gap-3 hover:bg-[#F8FAF9] rounded-lg transition-colors cursor-pointer group"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-[#F4F7F5] border border-[#E2E8E5] flex items-center justify-center shrink-0 group-hover:border-[#B8E6CF] group-hover:bg-[#E9F7F0] transition-colors">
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
      </section>
    </div>
  );
};
