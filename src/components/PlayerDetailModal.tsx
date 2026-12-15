import React, { useState } from 'react';
import {
  Club,
  GameState,
  Player,
  PlayingProfile,
  Position,
  YouthCategoryId,
  YouthContractType,
  YouthDevelopmentTrend,
  YouthTrainingIntensity,
  YouthTrainingPlanId,
} from '../types/game';
import { formatMoney } from '../utils/format';
import {
  X,
  ArrowLeftRight,
  DollarSign,
  MessageSquare,
  ArrowUpRight,
  FileSignature,
  UserMinus,
  AlertTriangle,
  Eye,
  Binoculars,
} from 'lucide-react';
import { CharacterPortrait, CountryFlag } from './CharacterPortrait';
import { ClubCrest } from './ClubCrest';
import { isUnattachedYouth, isYouthAcademyPlayer } from '../engine/worldPopulationEngine';
import { ORIGIN_SOURCE_LABELS } from '../engine/regionalCaptureEngine';
import {
  canAssignYouthToCategory,
  getYouthObservableAssessment,
  YOUTH_CATEGORY_ORDER,
  YOUTH_CATEGORY_SPECS,
} from '../engine/youthAcademyEngine';
import { getPlayerVisibilityAssessment } from '../engine/scoutingEngine';
import {
  ATTRIBUTE_LABELS_PT,
  AttributeKey,
  formatTenScale,
  potentialToBand,
} from '../engine/playerIdentityEngine';
import {
  getYouthDevelopmentDiagnostic,
  INTENSITY_LABELS,
  YOUTH_SPECIAL_PROGRAMS,
  YOUTH_TRAINING_PLAN_ORDER,
  YOUTH_TRAINING_PLANS,
} from '../engine/youthDevelopmentEngine';
import {
  CAREER_TRAJECTORY_LABELS,
  ORIGIN_TIER_LABELS,
} from '../engine/footballEcosystemEngine';
import { PROMISED_ROLE_META } from '../engine/negotiationEngine';
import {
  describeLoanObligationProgress,
  LOAN_TYPE_LABELS,
} from '../engine/loanEngine';

interface PlayerDetailModalProps {
  state?: GameState;
  player: Player;
  club: Club | null;
  isUserPlayer: boolean;
  onClose: () => void;
  onOpenTransferModal?: (player: Player) => void;
  onOpenLoanModal?: (player: Player, direction: 'in' | 'out') => void;
  onExerciseLoanOption?: (playerId: string) => void;
  onDeclineLoanOption?: (playerId: string) => void;
  onToggleTransferList?: (playerId: string) => void;
  onSellPlayer?: (playerId: string) => void;
  onTalkToPlayer?: (player: Player) => void;
  onToggleObservePlayer?: (playerId: string) => void;
  onRequestScoutReport?: (playerId: string) => void;
  onPromoteYouth?: (playerId: string) => void;
  onMoveYouthCategory?: (playerId: string, targetCategory: YouthCategoryId) => void;
  onReleaseYouth?: (playerId: string) => void;
  onOfferYouthContract?: (
    playerId: string,
    contractType: YouthContractType,
    years?: number,
  ) => void;
  onAssignYouthTrainingPlan?: (
    playerId: string,
    planId: YouthTrainingPlanId,
    intensity: YouthTrainingIntensity,
    targetProfile?: PlayingProfile,
    targetPosition?: Position,
  ) => void;
  onManageYouthDevelopment?: (playerId: string) => void;
}

const ATTR_KEYS: AttributeKey[] = [
  'finishing',
  'passing',
  'vision',
  'dribbling',
  'tackling',
  'marking',
  'pace',
  'stamina',
  'strength',
  'goalkeeping',
];

const TREND_LABELS: Record<YouthDevelopmentTrend, { label: string; color: string }> = {
  surpresa: { label: 'Surpresa Positiva', color: 'text-emerald-300' },
  acelerada: { label: 'Evolução Acelerada', color: 'text-emerald-400' },
  constante: { label: 'Evolução Constante', color: 'text-sky-300' },
  lenta: { label: 'Ritmo Lento', color: 'text-slate-400' },
  estagnada: { label: 'Estagnada', color: 'text-amber-400' },
};

const CONTRACT_LABELS: Record<YouthContractType, string> = {
  formacao: 'Formação',
  profissional: 'Profissional',
};

export const PlayerDetailModal: React.FC<PlayerDetailModalProps> = ({
  state,
  player,
  club,
  isUserPlayer,
  onClose,
  onOpenTransferModal,
  onOpenLoanModal,
  onExerciseLoanOption,
  onDeclineLoanOption,
  onToggleTransferList,
  onSellPlayer,
  onTalkToPlayer,
  onToggleObservePlayer,
  onRequestScoutReport,
  onPromoteYouth,
  onMoveYouthCategory,
  onReleaseYouth,
  onOfferYouthContract,
  onAssignYouthTrainingPlan,
  onManageYouthDevelopment,
}) => {
  const [confirmRelease, setConfirmRelease] = useState(false);

  const isYouth = isYouthAcademyPlayer(player);
  const isCaptureProspect = isUnattachedYouth(player);
  const userCaptureReport =
    isCaptureProspect && state
      ? state.clubs[state.userClubId]?.captureNetwork?.reports.find(
          (r) => r.prospectId === player.id,
        ) ?? null
      : null;

  const youthObs = isYouth
    ? getYouthObservableAssessment(player, club, state?.season ?? 1)
    : null;
  const youthDevDiag =
    isYouth || Boolean(player.youthDevelopment)
      ? getYouthDevelopmentDiagnostic(
          player,
          club,
          state?.season ?? 1,
          state?.currentRound ?? 1,
        )
      : null;
  const externalVis =
    !isYouth && !isCaptureProspect && state && !isUserPlayer
      ? getPlayerVisibilityAssessment(state, player)
      : null;

  const s = player.seasonStats;
  const avgRating = s.ratingCount > 0 ? (s.ratingSum / s.ratingCount).toFixed(2) : '—';
  const passPct =
    s.passesAttempted > 0
      ? `${Math.round((s.passesCompleted / s.passesAttempted) * 100)}%`
      : '—';

  const activeCompatibleCategories =
    isYouth && isUserPlayer && club?.youthAcademy
      ? YOUTH_CATEGORY_ORDER.filter(
          (cid) =>
            cid !== player.youthCategory &&
            club.youthAcademy!.categories[cid]?.active &&
            canAssignYouthToCategory(player.age, cid),
        )
      : [];

  const isObserved = Boolean(state?.observedPlayerIds?.includes(player.id));

  // Header right-side qualitative reading (never leaks raw numeric potential!)
  const headerProjectionLabel = isCaptureProspect
    ? userCaptureReport?.estimatedPotentialBand || 'Em observação'
    : isYouth
      ? youthObs?.estimatedPotentialBand || 'Em análise'
      : isUserPlayer
        ? potentialToBand(player.potential, player.age)
        : externalVis?.potentialBand || 'Sem relatório';

  const headerSubNote = isCaptureProspect
    ? userCaptureReport
      ? `Leitura ${userCaptureReport.knowledge}% · ±${userCaptureReport.uncertaintyTenScale.toFixed(1).replace('.', ',')}`
      : 'Jovem em captação regional'
    : isYouth
      ? `${player.youthCategory ? YOUTH_CATEGORY_SPECS[player.youthCategory].label : 'Base'} · Margem ±${youthObs?.uncertaintyTenScale.toFixed(1).replace('.', ',')}`
      : isUserPlayer
        ? `${player.playingProfile}`
        : externalVis?.hasAnyIntel
          ? `Leitura ${externalVis.knowledgeLevel}%`
          : 'Acione olheiro/observador';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Perfil de ${player.name}`}
    >
      <div className="w-full max-w-3xl bg-[#121A22] border border-white/14 rounded-xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-5 sm:px-6 py-4 sm:py-5 border-b border-white/10 bg-[#0F161E]">
          <div className="flex items-center gap-4 min-w-0">
            <CharacterPortrait
              id={player.id}
              name={player.name}
              role="player"
              primaryColor={club?.primaryColor || '#10B981'}
              secondaryColor={club?.secondaryColor || '#F8FAFC'}
              size={60}
              age={player.age}
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs text-slate-400 mb-1 flex-wrap">
                <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-mono font-semibold">
                  {player.position}
                  {player.secondaryPositions?.length > 0
                    ? `/${player.secondaryPositions.join('/')}`
                    : ''}
                </span>
                {isYouth && player.youthCategory && (
                  <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 font-semibold">
                    {YOUTH_CATEGORY_SPECS[player.youthCategory].label}
                  </span>
                )}
                <CountryFlag country={player.nationality} size={16} />
                <span>{player.nationality}</span>
                <span>·</span>
                <span>{player.age} anos</span>
                <span>·</span>
                {club && (
                  <ClubCrest
                    shortName={club.shortName}
                    primaryColor={club.primaryColor}
                    secondaryColor={club.secondaryColor}
                    size={18}
                  />
                )}
                <span className="truncate">
                  {club
                    ? club.name
                    : isCaptureProspect
                      ? `Captação · ${player.originCity || 'Base Regional'}`
                      : 'Agente / Mercado Livre'}
                </span>
              </div>
              <h2 className="font-display text-xl sm:text-2xl font-bold text-white truncate">
                {player.name}
              </h2>
              <div className="text-xs text-emerald-400 mt-1">
                {isUserPlayer || isYouth
                  ? `Perfil: ${player.playingProfile} · ${player.personality.archetype}`
                  : userCaptureReport
                    ? `Perfil observado: ${userCaptureReport.observedProfile}`
                    : externalVis?.observedProfile
                      ? `Perfil estimado: ${externalVis.observedProfile} · ${externalVis.knownPersonality || 'Personalidade em apuração'}`
                      : 'Perfil de jogo aguardando relatório de observação'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="text-right">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">
                {isYouth || isCaptureProspect ? 'Projeção Estimada' : 'Projeção'}
              </div>
              <div className="text-sm font-bold text-emerald-300 whitespace-nowrap">
                {headerProjectionLabel}
              </div>
              <div className="text-[11px] text-slate-400 font-mono tabular-nums whitespace-nowrap">
                {headerSubNote}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar perfil"
              className="p-2 rounded-lg bg-[#19232E] hover:bg-[#243242] text-slate-300 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-6">
          {/* Youth Status Alert Banner */}
          {isYouth && youthObs && (player.ageLimitWarning || youthObs.readyForPromotion) && (
            <div
              className={`rounded-lg border px-4 py-2.5 text-xs flex items-center gap-2.5 ${
                player.ageLimitWarning
                  ? 'bg-amber-950/35 border-amber-500/40 text-amber-200'
                  : 'bg-emerald-950/35 border-emerald-500/40 text-emerald-200'
              }`}
            >
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                {player.ageLimitWarning
                  ? `${youthObs.ageStatusLabel} — decida entre promover ao profissional, mover de categoria ou dispensar.`
                  : `${youthObs.readinessLabel} — comissão técnica indica que o jovem já tem condições de subir ao elenco principal.`}
              </span>
            </div>
          )}

          {/* Contract & Condition strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums">
            <div className="bg-[#0B1117] border border-white/8 rounded-lg p-3">
              <div className="text-[11px] text-slate-400 font-sans">
                {isYouth ? 'Avaliação Patrimonial' : 'Valor de Mercado'}
              </div>
              <div className="text-base font-bold text-emerald-400">
                {formatMoney(player.marketValue)}
              </div>
            </div>
            <div className="bg-[#0B1117] border border-white/8 rounded-lg p-3">
              <div className="text-[11px] text-slate-400 font-sans">
                {isYouth ? 'Bolsa / Salário Sem.' : 'Salário Semanal'}
              </div>
              <div className="text-base font-bold text-white">
                {formatMoney(player.wage, false)}
              </div>
            </div>
            <div className="bg-[#0B1117] border border-white/8 rounded-lg p-3">
              <div className="text-[11px] text-slate-400 font-sans">Vínculo</div>
              <div className="text-base font-bold text-white font-sans">
                {isYouth
                  ? `${CONTRACT_LABELS[player.youthContractType ?? 'formacao']} · ${player.contractYears}a`
                  : `${player.contractYears} anos`}
              </div>
            </div>
            <div className="bg-[#0B1117] border border-white/8 rounded-lg p-3">
              <div className="text-[11px] text-slate-400 font-sans">Físico / Moral</div>
              <div className="text-base font-bold text-white">
                {player.fitness}% / {player.morale}%
              </div>
            </div>
          </div>

          {/* Signed Contract Terms & Role Promise (Etapa 2) */}
          {isUserPlayer && !isYouth && player.contract && (() => {
            const c = player.contract;
            const tracker = c.promiseTracker;
            const roleMeta = PROMISED_ROLE_META[c.promisedRole];
            const statusMeta =
              tracker.status === 'cumprida'
                ? { label: 'Promessa Cumprida', cls: 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300' }
                : tracker.status === 'em_risco'
                  ? { label: 'Promessa em Risco', cls: 'bg-amber-950/60 border-amber-500/40 text-amber-300' }
                  : tracker.status === 'descumprida'
                    ? { label: 'Promessa Descumprida', cls: 'bg-rose-950/60 border-rose-500/40 text-rose-300' }
                    : { label: 'Em Avaliação', cls: 'bg-sky-950/50 border-sky-500/35 text-sky-300' };

            return (
              <div className="bg-[#0B1117] border border-white/10 rounded-lg p-4 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-slate-400">
                      Contrato & Função Prometida
                    </div>
                    <div className="text-sm font-bold text-white mt-0.5">
                      {roleMeta.label}{' '}
                      <span className="text-xs font-normal text-slate-400">
                        · {c.squadImportance}
                      </span>
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold ${statusMeta.cls}`}
                  >
                    {statusMeta.label}
                  </span>
                </div>

                {tracker.transferRequested && (
                  <div className="rounded-md border border-rose-500/40 bg-rose-950/35 px-3 py-2 text-[11px] text-rose-200 flex items-center gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Atleta solicitou transferência por quebra da promessa de espaço no elenco.
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono tabular-nums text-[11px]">
                  <div className="bg-[#121A22] border border-white/8 rounded-md px-2.5 py-2">
                    <div className="text-[10px] text-slate-400 font-sans">Titularidade (Elegível)</div>
                    <div className="font-bold text-white mt-0.5">
                      {tracker.matchesStarted} / {tracker.eligibleTeamMatches} jogos
                    </div>
                  </div>
                  <div className="bg-[#121A22] border border-white/8 rounded-md px-2.5 py-2">
                    <div className="text-[10px] text-slate-400 font-sans">Luvas na Assinatura</div>
                    <div className="font-bold text-amber-300 mt-0.5">
                      {c.signingBonus > 0 ? formatMoney(c.signingBonus) : 'Sem luvas'}
                    </div>
                  </div>
                  <div className="bg-[#121A22] border border-white/8 rounded-md px-2.5 py-2">
                    <div className="text-[10px] text-slate-400 font-sans">Cláusulas</div>
                    <div className="font-bold text-slate-200 mt-0.5 font-sans truncate">
                      {c.releaseClause > 0
                        ? `Multa ${formatMoney(c.releaseClause)}`
                        : c.promotionWageRisePct > 0
                          ? `Acesso +${c.promotionWageRisePct}%`
                          : 'Contrato padrão'}
                    </div>
                  </div>
                </div>

                {tracker.note && (
                  <div className="text-[11px] text-slate-300">{tracker.note}</div>
                )}
              </div>
            );
          })()}

          {/* Active Loan Contract Details (Etapa 3) */}
          {player.activeLoan && (() => {
            const loan = player.activeLoan;
            const loanType = loan.type || 'simples';
            const isUserBorrowing = Boolean(state && loan.loanClubId === state.userClubId);
            const canDecideOption =
              isUserBorrowing &&
              loanType === 'opcao_compra' &&
              (loan.optionDecision ?? 'pendente') === 'pendente' &&
              state &&
              (state.season < (loan.optionDeadlineSeason ?? loan.endSeason) ||
                (state.season === (loan.optionDeadlineSeason ?? loan.endSeason) &&
                  state.currentRound <= (loan.optionDeadlineRound ?? state.totalRounds)));
            const obProgress =
              loanType === 'obrigacao_compra' ? describeLoanObligationProgress(loan) : null;

            return (
              <div className="bg-[#0B1117] border border-sky-500/35 rounded-lg p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-sky-400">
                      Contrato de Empréstimo Ativo
                    </div>
                    <div className="text-sm font-bold text-white mt-0.5">
                      {LOAN_TYPE_LABELS[loanType]} · {loan.originClubName} → {loan.loanClubName}
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-md border bg-sky-950/60 border-sky-500/40 text-sky-200 text-[11px] font-semibold font-mono tabular-nums">
                    Fim: Temp. {loan.endSeason}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono tabular-nums text-[11px]">
                  <div className="bg-[#121A22] border border-white/8 rounded-md px-2.5 py-2">
                    <div className="text-[10px] text-slate-400 font-sans">Divisão Salarial</div>
                    <div className="font-bold text-white mt-0.5">
                      {Math.round(loan.wageSharePct * 100)}% destino /{' '}
                      {Math.round((1 - loan.wageSharePct) * 100)}% origem
                    </div>
                  </div>
                  <div className="bg-[#121A22] border border-white/8 rounded-md px-2.5 py-2">
                    <div className="text-[10px] text-slate-400 font-sans">Desempenho no Empréstimo</div>
                    <div className="font-bold text-emerald-300 mt-0.5">
                      {loan.matchesPlayed ?? 0}J · {loan.goalsDuringLoan ?? 0}G ·{' '}
                      {loan.assistsDuringLoan ?? 0}A
                    </div>
                  </div>
                  <div className="bg-[#121A22] border border-white/8 rounded-md px-2.5 py-2">
                    <div className="text-[10px] text-slate-400 font-sans">
                      {loanType === 'simples'
                        ? 'Taxa de Empréstimo'
                        : loanType === 'opcao_compra'
                          ? 'Opção de Compra'
                          : 'Obrigação de Compra'}
                    </div>
                    <div className="font-bold text-amber-300 mt-0.5">
                      {loanType === 'simples'
                        ? (loan.loanFee ?? 0) > 0
                          ? formatMoney(loan.loanFee!)
                          : 'Sem taxa'
                        : `${formatMoney(loan.buyFee ?? 0)}${(loan.buyInstallmentSeasons ?? 1) > 1 ? ` (${loan.buyInstallmentSeasons}x)` : ''}`}
                    </div>
                  </div>
                </div>

                {loanType === 'opcao_compra' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300 bg-[#121A22] border border-white/8 rounded-md px-3 py-2">
                    <span>
                      Prazo limite: Rodada {loan.optionDeadlineRound ?? state?.totalRounds ?? 32} (Temp.{' '}
                      {loan.optionDeadlineSeason ?? loan.endSeason})
                      {(loan.sellOnPct ?? 0) > 0 ? ` · ${loan.sellOnPct}% futura venda` : ''}
                    </span>
                    <span className="font-semibold text-amber-300">
                      {loan.optionDecision === 'recusada'
                        ? 'Opção recusada'
                        : loan.optionDecision === 'expirada'
                          ? 'Prazo expirado'
                          : 'Decisão pendente'}
                    </span>
                  </div>
                )}

                {obProgress && (
                  <div className="space-y-1.5 bg-[#121A22] border border-amber-500/25 rounded-md px-3 py-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-amber-200 font-semibold">{obProgress.label}</span>
                      {(loan.sellOnPct ?? 0) > 0 && (
                        <span className="text-slate-400 font-mono">{loan.sellOnPct}% revenda</span>
                      )}
                    </div>
                    <div className="h-1.5 bg-[#0B1117] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-amber-400"
                        style={{ width: `${obProgress.progressPct}%` }}
                      />
                    </div>
                  </div>
                )}

                {canDecideOption && (onExerciseLoanOption || onDeclineLoanOption) && (
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    {onDeclineLoanOption && (
                      <button
                        type="button"
                        onClick={() => onDeclineLoanOption(player.id)}
                        className="px-3 py-1.5 rounded-md bg-[#19232E] hover:bg-red-950/60 border border-white/10 text-slate-200 hover:text-red-200 text-xs font-semibold cursor-pointer"
                      >
                        Recusar Opção
                      </button>
                    )}
                    {onExerciseLoanOption && (
                      <button
                        type="button"
                        onClick={() => onExerciseLoanOption(player.id)}
                        className="px-3.5 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
                      >
                        Exercer Opção de Compra ({formatMoney(loan.buyFee ?? 0)})
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Formation Origin Metadata (Etapa 3) */}
          {(player.youthOriginSource || player.originCity || player.originClubOrProject) && (
            <div className="bg-[#0B1117] border border-white/8 rounded-lg px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-2">
              <div className="text-slate-300">
                <span className="text-slate-400">Origem na Formação: </span>
                <strong className="text-white">
                  {player.youthOriginSource
                    ? ORIGIN_SOURCE_LABELS[player.youthOriginSource]
                    : 'Formação de Base'}
                </strong>
                {player.originCity && <span> · {player.originCity}</span>}
                {player.originClubOrProject && (
                  <span className="text-emerald-300"> · {player.originClubOrProject}</span>
                )}
              </div>
              {player.isHomegrown && (
                <span className="text-[11px] text-emerald-400 font-semibold">
                  Formado na Base
                </span>
              )}
            </div>
          )}

          {/* Personality, Traits & Ambition */}
          {(isUserPlayer || isYouth || userCaptureReport || externalVis?.hasAnyIntel) && (
            <div className="bg-[#0B1117] border border-white/8 rounded-lg p-4 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-slate-400">
                  Personalidade:{' '}
                  <strong className="text-white">
                    {isUserPlayer || isYouth
                      ? player.personality.archetype
                      : userCaptureReport
                        ? userCaptureReport.knowledge >= 65
                          ? player.personality.archetype
                          : 'Em observação'
                        : externalVis?.knownPersonality || 'Em apuração'}
                  </strong>
                </span>
                <span className="text-slate-400">
                  Objetivo:{' '}
                  <strong className="text-slate-200">
                    {isUserPlayer || isYouth
                      ? player.ambition
                      : userCaptureReport
                        ? userCaptureReport.knowledge >= 70
                          ? player.ambition
                          : 'Em observação'
                        : externalVis?.knownAmbition || 'Em apuração'}
                  </strong>
                </span>
              </div>
              <div className="text-slate-300">
                <span className="text-slate-400">Características: </span>
                {(isUserPlayer || isYouth
                  ? player.specialTraits
                  : userCaptureReport
                    ? userCaptureReport.discoveredTraits
                    : externalVis?.knownTraits || []
                ).length > 0
                  ? (isUserPlayer || isYouth
                      ? player.specialTraits
                      : userCaptureReport
                        ? userCaptureReport.discoveredTraits
                        : externalVis?.knownTraits || []
                    ).join(' · ')
                  : 'Nenhuma característica especial confirmada'}
              </div>
            </div>
          )}

          {/* Attributes Grid (Scale 0-10; ranges for youth, capture prospects & scouted externals) */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-semibold text-white">
                {isCaptureProspect
                  ? 'Leitura Estimada da Captação (Escala 0–10)'
                  : isYouth
                    ? 'Qualidades Observadas pela Comissão da Base (Escala 0–10)'
                    : isUserPlayer
                      ? 'Qualidades Técnicas & Físicas (Escala 0–10)'
                      : 'Leitura de Qualidades (Escala 0–10)'}
              </h3>
              {isCaptureProspect && userCaptureReport && (
                <span className="text-[11px] text-slate-400">
                  Leitura {userCaptureReport.knowledge}% · margem ±{userCaptureReport.uncertaintyTenScale.toFixed(1).replace('.', ',')} (sujeita a erro)
                </span>
              )}
              {isYouth && youthObs && (
                <span className="text-[11px] text-slate-400">
                  Leitura estimada ({youthObs.staffReliability}% confiança · sujeita a erro)
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5">
              {ATTR_KEYS.map((key) => {
                const label = ATTRIBUTE_LABELS_PT[key];
                let displayVal = '?';
                let barPct = 0;

                if (isCaptureProspect && userCaptureReport) {
                  const est = userCaptureReport.estimatedAttributes[key];
                  displayVal =
                    est.min === est.max
                      ? formatTenScale(est.min)
                      : `${formatTenScale(est.min)}–${formatTenScale(est.max)}`;
                  barPct = Math.round((est.min + est.max) / 2);
                } else if (isYouth && youthObs) {
                  const est = youthObs.attributeRanges[key];
                  displayVal =
                    est.min === est.max
                      ? formatTenScale(est.min)
                      : `${formatTenScale(est.min)}–${formatTenScale(est.max)}`;
                  barPct = Math.round((est.min + est.max) / 2);
                } else if (isUserPlayer) {
                  const raw = player.attributes[key];
                  displayVal = formatTenScale(raw);
                  barPct = raw;
                } else if (externalVis) {
                  const est = externalVis.attributes[key];
                  displayVal = est.text;
                  barPct =
                    est.kind === 'exact'
                      ? est.value
                      : est.kind === 'range'
                        ? Math.round((est.min + est.max) / 2)
                        : 0;
                }

                const barColor =
                  barPct >= 80
                    ? 'bg-emerald-500'
                    : barPct >= 66
                      ? 'bg-sky-500'
                      : barPct > 0
                        ? 'bg-slate-500'
                        : 'bg-slate-800';

                return (
                  <div key={key} className="flex items-center gap-3 text-xs">
                    <span className="w-28 text-slate-300 shrink-0">{label}</span>
                    <div className="flex-1 h-2 bg-[#0B1117] rounded-full overflow-hidden">
                      <div className={`h-full ${barColor}`} style={{ width: `${barPct}%` }} />
                    </div>
                    <span className="w-16 text-right font-mono font-bold text-white tabular-nums shrink-0">
                      {displayVal}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Capture & Observation History */}
          {player.captureObservationHistory && player.captureObservationHistory.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold text-white mb-2">
                Histórico de Captação & Observação
              </h3>
              <div className="border border-white/10 rounded-lg overflow-hidden divide-y divide-white/8">
                {player.captureObservationHistory
                  .slice()
                  .reverse()
                  .slice(0, 6)
                  .map((obs, idx) => (
                    <div key={`${obs.season}_${obs.round}_${idx}`} className="p-3 bg-[#0B1117] text-xs space-y-0.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-white">
                          T{obs.season} R{obs.round} · {obs.sourceName}
                        </span>
                        <span className="text-[11px] text-slate-400 font-mono tabular-nums">
                          Leitura {obs.knowledge}%
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-300">{obs.summary}</p>
                    </div>
                  ))}
              </div>
            </div>
          )}

          {/* Individual Development Summary (Etapa 4 — active youth & preserved homegrown graduates) */}
          {youthDevDiag && (isYouth || youthDevDiag.dev.completedSpecialPrograms.length > 0 || youthDevDiag.dev.recentEvents.length > 0) && (
            <div className="bg-[#0B1117] border border-white/10 rounded-lg p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">
                  {isYouth
                    ? 'Desenvolvimento Individual na Base'
                    : 'Histórico Formativo Preservado'}
                </h3>
                {isYouth && isUserPlayer && onManageYouthDevelopment && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onManageYouthDevelopment(player.id);
                    }}
                    className="px-2.5 py-1 rounded-md bg-[#19232E] hover:bg-[#233140] border border-white/10 text-emerald-300 text-[11px] font-semibold cursor-pointer"
                  >
                    Abrir Painel de Desenvolvimento
                  </button>
                )}
              </div>

              {isYouth ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div className="bg-[#121A22] border border-white/8 rounded-md p-2.5">
                      <div className="text-[10px] text-slate-400">Plano & Intensidade</div>
                      <div className="font-semibold text-white mt-0.5">
                        {youthDevDiag.planLabel}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Carga {youthDevDiag.intensityLabel} · {youthDevDiag.dev.continuityRounds} sem.
                      </div>
                    </div>

                    <div className="bg-[#121A22] border border-white/8 rounded-md p-2.5">
                      <div className="text-[10px] text-slate-400">Condição & Evolução</div>
                      <div className="font-semibold text-white mt-0.5">
                        {youthDevDiag.conditionLabel} · {youthDevDiag.recentEvolutionLabel}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                        {youthDevDiag.dev.injuryRoundsRemaining > 0
                          ? `${youthDevDiag.dev.injuryDescription || 'Lesão'} (${youthDevDiag.dev.injuryRoundsRemaining}s)`
                          : `Carga ${youthDevDiag.dev.trainingLoad}% · Fadiga ${youthDevDiag.dev.fatigue}%`}
                      </div>
                    </div>

                    <div className="bg-[#121A22] border border-white/8 rounded-md p-2.5">
                      <div className="text-[10px] text-slate-400">Ritmo Competitivo</div>
                      <div className="text-[11px] text-slate-200 mt-0.5 leading-snug">
                        {youthDevDiag.competitiveSummary}
                      </div>
                    </div>
                  </div>

                  {/* Quick inline plan & intensity control for user's youth */}
                  {isUserPlayer && onAssignYouthTrainingPlan && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <label htmlFor="modal-youth-plan" className="text-[11px] text-slate-400">
                        Ajuste rápido:
                      </label>
                      <select
                        id="modal-youth-plan"
                        aria-label={`Plano individual de ${player.name}`}
                        value={youthDevDiag.dev.currentPlan}
                        onChange={(e) =>
                          onAssignYouthTrainingPlan(
                            player.id,
                            e.target.value as YouthTrainingPlanId,
                            youthDevDiag.dev.intensity,
                            youthDevDiag.dev.targetProfile,
                            youthDevDiag.dev.targetPosition,
                          )
                        }
                        className="bg-[#121A22] border border-white/12 rounded-md px-2.5 py-1 text-[11px] text-white cursor-pointer"
                      >
                        {YOUTH_TRAINING_PLAN_ORDER.map((pid) => (
                          <option key={pid} value={pid}>
                            {YOUTH_TRAINING_PLANS[pid].label}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label={`Intensidade de treino de ${player.name}`}
                        value={youthDevDiag.dev.intensity}
                        onChange={(e) =>
                          onAssignYouthTrainingPlan(
                            player.id,
                            youthDevDiag.dev.currentPlan,
                            e.target.value as YouthTrainingIntensity,
                            youthDevDiag.dev.targetProfile,
                            youthDevDiag.dev.targetPosition,
                          )
                        }
                        className="bg-[#121A22] border border-white/12 rounded-md px-2.5 py-1 text-[11px] text-white cursor-pointer"
                      >
                        {(['leve', 'padrao', 'intensa'] as YouthTrainingIntensity[]).map((ik) => (
                          <option key={ik} value={ik}>
                            Intensidade: {INTENSITY_LABELS[ik].label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {youthDevDiag.dev.activeSpecialProgram && (
                    <div className="text-[11px] text-emerald-300 bg-emerald-950/25 border border-emerald-500/30 rounded-md px-3 py-2">
                      Programa ativo: <strong>{youthDevDiag.dev.activeSpecialProgram.focusLabel}</strong>{' '}
                      ({youthDevDiag.dev.activeSpecialProgram.roundsRemaining} sem. restantes ·{' '}
                      {formatMoney(youthDevDiag.dev.activeSpecialProgram.cost)})
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px] text-slate-300 pt-0.5">
                    <div>
                      <span className="text-emerald-400 font-semibold">Forças: </span>
                      {youthDevDiag.observedStrengths.join(' · ')}
                    </div>
                    <div>
                      <span className="text-amber-400 font-semibold">Atenção: </span>
                      {youthDevDiag.observedDifficulties.join(' · ')}
                    </div>
                  </div>

                  {youthDevDiag.staffRecommendations[0] && (
                    <div className="text-[11px] text-sky-200 border-t border-white/8 pt-2">
                      <span className="text-slate-400">Comissão técnica: </span>
                      {youthDevDiag.staffRecommendations[0]}
                    </div>
                  )}
                </>
              ) : (
                <div className="space-y-1.5 text-[11px] text-slate-300">
                  <div>
                    Último plano na base:{' '}
                    <strong className="text-white">{youthDevDiag.planLabel}</strong>
                    {youthDevDiag.totalInvested > 0 && (
                      <span>
                        {' '}
                        · Investimento formativo:{' '}
                        <strong className="text-amber-300">
                          {formatMoney(youthDevDiag.totalInvested)}
                        </strong>
                      </span>
                    )}
                  </div>
                  {youthDevDiag.dev.completedSpecialPrograms.length > 0 && (
                    <div>
                      Programas concluídos:{' '}
                      {youthDevDiag.dev.completedSpecialPrograms
                        .slice(-3)
                        .map((r) => YOUTH_SPECIAL_PROGRAMS[r.type].shortLabel)
                        .join(' · ')}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Youth Development History by Season */}
          {player.youthDevelopmentHistory && player.youthDevelopmentHistory.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold text-white mb-2">
                Evolução por Temporada na Base
              </h3>
              <div className="border border-white/10 rounded-lg overflow-hidden divide-y divide-white/8">
                {player.youthDevelopmentHistory
                  .slice()
                  .reverse()
                  .map((entry) => {
                    const tMeta = TREND_LABELS[entry.trend];
                    return (
                      <div key={`${entry.season}_${entry.category}`} className="p-3 bg-[#0B1117] space-y-1 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-white">
                            T{entry.season} · {YOUTH_CATEGORY_SPECS[entry.category].label} · {entry.clubName}
                          </span>
                          <span className={`font-semibold ${tMeta.color}`}>
                            {tMeta.label} · {entry.estimatedMinutes} min
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-300">{entry.summary}</p>
                        {(entry.attributeHighlights.length > 0 ||
                          entry.positionChange ||
                          entry.traitDeveloped) && (
                          <div className="text-[11px] font-mono text-sky-300 flex flex-wrap gap-x-3 gap-y-0.5">
                            {entry.attributeHighlights.length > 0 && (
                              <span>{entry.attributeHighlights.join(' · ')}</span>
                            )}
                            {entry.positionChange && (
                              <span className="text-emerald-300 font-sans">
                                Nova posição: {entry.positionChange.from} → {entry.positionChange.to}
                              </span>
                            )}
                            {entry.traitDeveloped && (
                              <span className="text-amber-300 font-sans">
                                Traço desenvolvido: {entry.traitDeveloped}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
              </div>
            </div>
          )}

          {/* Current Season Statistics (for senior players or anyone with senior matches) */}
          {((!isYouth && !isCaptureProspect) || s.matches > 0) && (
            <div>
              <h3 className="text-sm font-semibold text-white mb-3">
                Estatísticas na Temporada Atual
              </h3>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5 text-center font-mono tabular-nums">
                <div className="bg-[#0B1117] border border-white/8 rounded-lg p-2.5">
                  <div className="text-[11px] text-slate-400 font-sans">Jogos</div>
                  <div className="text-sm font-bold text-white">{s.matches}</div>
                </div>
                <div className="bg-[#0B1117] border border-white/8 rounded-lg p-2.5">
                  <div className="text-[11px] text-slate-400 font-sans">Gols</div>
                  <div className="text-sm font-bold text-emerald-400">{s.goals}</div>
                </div>
                <div className="bg-[#0B1117] border border-white/8 rounded-lg p-2.5">
                  <div className="text-[11px] text-slate-400 font-sans">Assistências</div>
                  <div className="text-sm font-bold text-sky-400">{s.assists}</div>
                </div>
                <div className="bg-[#0B1117] border border-white/8 rounded-lg p-2.5">
                  <div className="text-[11px] text-slate-400 font-sans">xG / xA</div>
                  <div className="text-sm font-bold text-white">
                    {s.xg.toFixed(1)} / {s.xa.toFixed(1)}
                  </div>
                </div>
                <div className="bg-[#0B1117] border border-white/8 rounded-lg p-2.5">
                  <div className="text-[11px] text-slate-400 font-sans">% Passe</div>
                  <div className="text-sm font-bold text-white">{passPct}</div>
                </div>
                <div className="bg-[#0B1117] border border-white/8 rounded-lg p-2.5">
                  <div className="text-[11px] text-slate-400 font-sans">Nota Média</div>
                  <div className="text-sm font-bold text-amber-400">{avgRating}</div>
                </div>
              </div>
            </div>
          )}

          {/* Career History */}
          {player.careerHistory.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold text-white mb-2">Histórico de Carreira</h3>
              <div className="border border-white/10 rounded-lg overflow-hidden">
                <table className="w-full text-xs text-left font-mono tabular-nums">
                  <thead className="bg-[#0B1117] text-slate-400 font-sans">
                    <tr>
                      <th className="py-2 px-3">Temp</th>
                      <th className="py-2 px-3">Clube / Categoria</th>
                      <th className="py-2 px-3 text-right">Jogos</th>
                      <th className="py-2 px-3 text-right">Gols</th>
                      <th className="py-2 px-3 text-right">Ast</th>
                      <th className="py-2 px-3 text-right">Nota</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/6">
                    {player.careerHistory.map((h, idx) => (
                      <tr key={`${h.season}_${idx}`}>
                        <td className="py-2 px-3">T{h.season}</td>
                        <td className="py-2 px-3 font-sans">{h.clubName}</td>
                        <td className="py-2 px-3 text-right">{h.matches}</td>
                        <td className="py-2 px-3 text-right text-emerald-400">{h.goals}</td>
                        <td className="py-2 px-3 text-right">{h.assists}</td>
                        <td className="py-2 px-3 text-right text-amber-400">{h.avgRating}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Etapa 5: Trajectory, Origin & Formative Clubs */}
          {(player.formationRecord ||
            (player.transferHistory && player.transferHistory.length > 0) ||
            (player.careerMilestones && player.careerMilestones.length > 0) ||
            player.activeLoan ||
            player.careerStatus === 'retired') && (
            <div className="bg-[#0B1117] border border-white/10 rounded-xl p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">
                  Trajetória, Origem & Clubes Formadores
                </h3>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  {player.careerTrajectoryState && (
                    <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-semibold">
                      {CAREER_TRAJECTORY_LABELS[player.careerTrajectoryState]}
                    </span>
                  )}
                  {player.activeLoan && (
                    <span className="px-2 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-sky-300 font-semibold">
                      Emprestado ({player.activeLoan.originClubName} → {player.activeLoan.loanClubName})
                    </span>
                  )}
                  {player.careerStatus === 'retired' && (
                    <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 font-semibold">
                      Aposentado {player.retiredSeason ? `em T${player.retiredSeason}` : ''}
                    </span>
                  )}
                </div>
              </div>

              {player.formationRecord && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                    <div className="bg-[#121A22] border border-white/8 rounded-lg p-2.5">
                      <div className="text-[10px] text-slate-400">Cidade & Região</div>
                      <div className="font-semibold text-white mt-0.5">
                        {player.formationRecord.originCity} · {player.formationRecord.originRegion}
                      </div>
                    </div>
                    <div className="bg-[#121A22] border border-white/8 rounded-lg p-2.5">
                      <div className="text-[10px] text-slate-400">Origem Formativa</div>
                      <div className="font-semibold text-white mt-0.5 truncate">
                        {player.formationRecord.originProjectOrClub}
                      </div>
                      <div className="text-[10px] text-emerald-400">
                        {ORIGIN_TIER_LABELS[player.formationRecord.originTier]}
                      </div>
                    </div>
                    <div className="bg-[#121A22] border border-white/8 rounded-lg p-2.5">
                      <div className="text-[10px] text-slate-400">Estreia & Títulos</div>
                      <div className="font-semibold text-white mt-0.5">
                        {player.proDebutSeason
                          ? `T${player.proDebutSeason}${player.proDebutClubName ? ` · ${player.proDebutClubName}` : ''}`
                          : 'Ainda na base'}
                      </div>
                      <div className="text-[10px] text-amber-300">
                        {player.titlesWon ?? 0} título(s) conquistado(s)
                      </div>
                    </div>
                  </div>

                  {player.formationRecord.formativeStints.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-xs font-semibold text-slate-300">
                        Reconhecimento Proporcional dos Clubes Formadores
                      </div>
                      <div className="space-y-1.5">
                        {player.formationRecord.formativeStints.map((stint) => {
                          const pct = Math.round(stint.contributionWeight * 100);
                          return (
                            <div
                              key={`${stint.clubId}_${stint.startSeason}`}
                              className="bg-[#121A22] border border-white/8 rounded-lg px-3 py-2 text-xs space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-white">
                                  {stint.clubName}{' '}
                                  <span className="text-[11px] font-normal text-slate-400">
                                    ({stint.categories.map((c) => YOUTH_CATEGORY_SPECS[c]?.label || c).join(', ')} · T{stint.startSeason}–T{stint.endSeason})
                                  </span>
                                </span>
                                <span className="font-mono font-bold text-emerald-400 tabular-nums">
                                  {pct}%
                                </span>
                              </div>
                              <div className="h-1.5 bg-[#0B1117] rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-emerald-500"
                                  style={{ width: `${Math.min(100, Math.max(4, pct))}%` }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {player.transferHistory && player.transferHistory.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-slate-300">
                    Movimentações, Empréstimos & Compensações
                  </div>
                  <div className="divide-y divide-white/8 border border-white/8 rounded-lg bg-[#121A22]">
                    {player.transferHistory
                      .slice(-6)
                      .reverse()
                      .map((tr) => (
                        <div
                          key={tr.id}
                          className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                        >
                          <div>
                            <span className="font-mono text-slate-400">T{tr.season}</span> ·{' '}
                            <span className="font-semibold text-white">
                              {tr.fromClubName} → {tr.toClubName}
                            </span>
                            {tr.type === 'emprestimo' && (
                              <span className="ml-1.5 text-sky-300">(Empréstimo)</span>
                            )}
                            {tr.type === 'retorno_emprestimo' && (
                              <span className="ml-1.5 text-slate-400">(Retorno)</span>
                            )}
                            {tr.type === 'promocao' && (
                              <span className="ml-1.5 text-emerald-300">(Promoção)</span>
                            )}
                          </div>
                          <div className="font-mono tabular-nums text-slate-200">
                            {tr.fee > 0 ? formatMoney(tr.fee) : 'Sem taxa'}
                            {tr.solidarityDistributed > 0 && (
                              <span className="text-emerald-400 ml-1.5">
                                (+{formatMoney(tr.solidarityDistributed)} form.)
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              )}

              {player.loanHistory && player.loanHistory.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-slate-300">
                    Histórico de Empréstimos
                  </div>
                  <div className="divide-y divide-white/8 border border-white/8 rounded-lg bg-[#121A22]">
                    {player.loanHistory.slice(0, 6).map((lh) => (
                      <div
                        key={lh.id}
                        className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                      >
                        <div>
                          <span className="font-mono text-slate-400">
                            T{lh.startSeason}
                            {lh.endSeason !== lh.startSeason ? `–T${lh.endSeason}` : ''}
                          </span>{' '}
                          ·{' '}
                          <span className="font-semibold text-white">
                            {lh.originClubName} → {lh.loanClubName}
                          </span>{' '}
                          <span className="text-sky-300">({LOAN_TYPE_LABELS[lh.type]})</span>
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            {lh.matchesPlayed}J · {lh.goals}G · {lh.assists}A ·{' '}
                            {Math.round(lh.wageSharePct * 100)}% sal. destino
                          </div>
                        </div>
                        <div className="text-right font-mono tabular-nums">
                          <div
                            className={
                              lh.outcome === 'retornou'
                                ? 'text-slate-300 font-sans'
                                : 'text-emerald-400 font-semibold font-sans'
                            }
                          >
                            {lh.outcome === 'comprado_opcao'
                              ? 'Comprado via opção'
                              : lh.outcome === 'comprado_obrigacao'
                                ? 'Comprado via obrigação'
                                : 'Retornou à origem'}
                          </div>
                          {lh.finalFeePaid > 0 && (
                            <div className="text-[10px] text-amber-300">
                              {formatMoney(lh.finalFeePaid)}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {player.careerMilestones && player.careerMilestones.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-slate-300">
                    Marcos da Carreira
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {player.careerMilestones
                      .slice(-6)
                      .reverse()
                      .map((ms) => (
                        <div
                          key={ms.id}
                          className="bg-[#121A22] border border-white/8 rounded-lg p-2.5 text-[11px]"
                        >
                          <div className="font-semibold text-white">
                            T{ms.season} · {ms.title}
                          </div>
                          <div className="text-slate-400 mt-0.5 leading-snug">{ms.detail}</div>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 sm:px-6 py-4 border-t border-white/10 bg-[#0F161E] flex flex-wrap items-center justify-end gap-2.5">
          {isUserPlayer && isYouth ? (
            <>
              {onMoveYouthCategory && activeCompatibleCategories.length > 0 && (
                <select
                  value=""
                  aria-label="Transferir jovem de categoria"
                  onChange={(e) => {
                    const target = e.target.value as YouthCategoryId;
                    if (target) onMoveYouthCategory(player.id, target);
                  }}
                  className="px-3 py-2 text-xs font-semibold rounded-lg bg-[#19232E] border border-white/12 text-slate-200 cursor-pointer"
                >
                  <option value="">Mudar Categoria...</option>
                  {activeCompatibleCategories.map((cid) => (
                    <option key={cid} value={cid}>
                      Mover para {YOUTH_CATEGORY_SPECS[cid].label}
                    </option>
                  ))}
                </select>
              )}

              {onOfferYouthContract &&
                (player.youthContractType !== 'profissional' || player.contractYears <= 2) && (
                  <button
                    type="button"
                    onClick={() =>
                      onOfferYouthContract(
                        player.id,
                        player.age >= 16 ? 'profissional' : 'formacao',
                        player.age >= 16 ? 4 : 3,
                      )
                    }
                    className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#19232E] hover:bg-[#233140] border border-white/10 text-sky-300 flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileSignature className="w-3.5 h-3.5" />
                    {player.youthContractType === 'profissional'
                      ? 'Renovar Contrato (+4a)'
                      : player.age >= 16
                        ? 'Assinar Contrato Profissional'
                        : 'Renovar Vínculo de Formação'}
                  </button>
                )}

              {onReleaseYouth &&
                (confirmRelease ? (
                  <button
                    type="button"
                    onClick={() => {
                      onReleaseYouth(player.id);
                      onClose();
                    }}
                    className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
                  >
                    Confirmar Dispensa ({player.age >= 17 ? 'Vai ao mercado livre' : 'Deixa a base'})
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmRelease(true)}
                    className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#19232E] hover:bg-rose-950/60 border border-white/10 text-slate-300 hover:text-rose-300 flex items-center gap-1.5 cursor-pointer"
                  >
                    <UserMinus className="w-3.5 h-3.5" />
                    Dispensar
                  </button>
                ))}

              {onPromoteYouth && player.age >= 15 && (
                <button
                  type="button"
                  onClick={() => {
                    onPromoteYouth(player.id);
                    onClose();
                  }}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowUpRight className="w-3.5 h-3.5" />
                  Promover ao Profissional
                </button>
              )}
            </>
          ) : isUserPlayer ? (
            <>
              {onTalkToPlayer && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onTalkToPlayer(player);
                  }}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white flex items-center gap-1.5 cursor-pointer"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  Conversar no Gabinete
                </button>
              )}
              {player.activeLoan ? (
                <span className="text-xs text-sky-300/90 bg-sky-950/35 border border-sky-500/25 px-3 py-2 rounded-lg">
                  Emprestado pelo {player.activeLoan.originClubName} até o fim da T{player.activeLoan.endSeason} ({Math.round(player.activeLoan.wageSharePct * 100)}% do salário assumido).
                </span>
              ) : (
                <>
                  {onToggleTransferList && (
                    <button
                      type="button"
                      onClick={() => onToggleTransferList(player.id)}
                      className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#19232E] hover:bg-[#233140] border border-white/10 text-slate-200 flex items-center gap-1.5 cursor-pointer"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                      {player.isTransferListed
                        ? 'Remover da Lista de Transferências'
                        : 'Listar para Transferência'}
                    </button>
                  )}
                  {onOpenLoanModal && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenLoanModal(player, 'out');
                      }}
                      className="px-4 py-2 text-xs font-semibold rounded-lg bg-sky-600/20 hover:bg-sky-600/35 border border-sky-500/40 text-sky-300 flex items-center gap-1.5 cursor-pointer"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                      Emprestar Jogador
                    </button>
                  )}
                  {onSellPlayer && (
                    <button
                      type="button"
                      onClick={() => {
                        onSellPlayer(player.id);
                        onClose();
                      }}
                      className="px-4 py-2 text-xs font-semibold rounded-lg bg-amber-600 hover:bg-amber-500 text-white flex items-center gap-1.5 cursor-pointer"
                    >
                      <DollarSign className="w-3.5 h-3.5" />
                      Vender por {formatMoney(Math.round(player.marketValue * 0.95))}
                    </button>
                  )}
                </>
              )}
            </>
          ) : player.careerStatus === 'retired' ? (
            <span className="text-xs text-amber-300/90">
              Carreira encerrada {player.retiredSeason ? `na Temporada ${player.retiredSeason}` : ''} — registro preservado na memória histórica do futebol.
            </span>
          ) : isCaptureProspect ? (
            <span className="text-xs text-slate-400">
              Use os controles da Rede de Captação para acompanhar, avaliar no CT ou oferecer vaga na base.
            </span>
          ) : player.activeLoan ? (
            <span className="text-xs text-sky-300/90 bg-sky-950/30 border border-sky-500/25 px-3 py-2 rounded-lg">
              {player.activeLoan.originClubId === state?.userClubId
                ? `Atleta do seu clube emprestado ao ${player.activeLoan.loanClubName} até o fim da Temporada ${player.activeLoan.endSeason} (${Math.round(player.activeLoan.wageSharePct * 100)}% do salário coberto).`
                : `Atleta emprestado (${player.activeLoan.originClubName} → ${player.activeLoan.loanClubName}) até o fim da Temporada ${player.activeLoan.endSeason} — indisponível para novas negociações.`}
            </span>
          ) : (
            <>
              {onToggleObservePlayer && (
                <button
                  type="button"
                  onClick={() => onToggleObservePlayer(player.id)}
                  className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#19232E] hover:bg-[#233140] border border-white/10 text-sky-300 flex items-center gap-1.5 cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" />
                  {isObserved ? 'Parar Observação' : 'Designar Observador'}
                </button>
              )}
              {onRequestScoutReport && (
                <button
                  type="button"
                  onClick={() => onRequestScoutReport(player.id)}
                  className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#19232E] hover:bg-[#233140] border border-white/10 text-emerald-300 flex items-center gap-1.5 cursor-pointer"
                >
                  <Binoculars className="w-3.5 h-3.5" />
                  Relatório de Olheiro (R$ 60 mil)
                </button>
              )}
              {onOpenLoanModal && player.clubId !== null && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenLoanModal(player, 'in');
                  }}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-sky-600/25 hover:bg-sky-600/40 border border-sky-500/40 text-sky-200 cursor-pointer"
                >
                  Propor Empréstimo
                </button>
              )}
              {onOpenTransferModal && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenTransferModal(player);
                  }}
                  className="px-5 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                >
                  Apresentar Proposta de Contratação
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
