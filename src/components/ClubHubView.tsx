import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronRight,
  FastForward,
  Home,
  MessageSquare,
  Plane,
  Play,
  ShieldCheck,
  SkipForward,
  Trophy,
  UserCheck,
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
  const [selectedStaffId, setSelectedStaffId] = useState<string>('rep_coach');
  const activeStaffReport =
    cabinet.staffReports.find((r) => r.id === selectedStaffId) || cabinet.staffReports[0];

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

      {/* AREA B (Decisões Pendentes) & AREA C (Relatórios do Staff) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* AREA B: Decisões Pendentes */}
        <section className="lg:col-span-7 bg-white border border-[#E2E8E5] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                A. Decisões Pendentes do CEO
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                B. Relatórios do Staff
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Diagnósticos por área ou gerencie dispensas e novas contratações.
              </p>
            </div>
            {onOpenStaffManagement && (
              <button
                type="button"
                onClick={onOpenStaffManagement}
                className="px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-[#E9F7F0] hover:bg-emerald-100 text-[#0F764A] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
              >
                <UserCheck className="w-3.5 h-3.5" />
                Gerir Staff
              </button>
            )}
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
                    onClick={() => {
                      if (activeStaffReport.targetTab === 'hometown' && onOpenStaffManagement) {
                        onOpenStaffManagement();
                      } else {
                        onNavigate(activeStaffReport.targetTab!);
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg border border-[#CBD5D0] bg-white hover:bg-[#EDF2EF] text-slate-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    {activeStaffReport.targetTab === 'hometown' ? 'Ir ao Mercado de Staff' : 'Abrir Setor'}{' '}
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* AREA D: Agenda Executiva e Acontecimentos */}
      <section className="bg-white border border-[#E2E8E5] rounded-2xl p-5 shadow-[var(--shadow-card)] space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-base font-bold text-slate-900">
            C. Agenda Executiva & Acontecimentos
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
