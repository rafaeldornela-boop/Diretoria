import React, { useEffect, useState } from 'react';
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
import { PlayerConversationPanel } from './PlayerConversationPanel';
import { MedicalConditionBadge, PlayerMedicalSection } from './PlayerMedicalUI';
import { buildPlayerMedicalViewFromState } from '../utils/medicalDisplay';
import type { DispatchAIOperationFn } from '../ai/aiStateTransaction';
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
  describePlayerPersonalityQualitative,
  formatTenScale,
  potentialToBand,
} from '../engine/playerIdentityEngine';
import { getPlayerBehavioralOverview } from '../engine/playerBehaviorEngine';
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
  onDispatchAIOperation?: DispatchAIOperationFn;
  getCareerSessionId?: () => number;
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
  surpresa: { label: 'Surpresa Positiva', color: 'text-emerald-700' },
  acelerada: { label: 'Evolução Acelerada', color: 'text-emerald-700' },
  constante: { label: 'Evolução Constante', color: 'text-sky-700' },
  lenta: { label: 'Ritmo Lento', color: 'text-slate-500' },
  estagnada: { label: 'Estagnada', color: 'text-amber-700' },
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
  onDispatchAIOperation,
  getCareerSessionId,
}) => {
  const [confirmRelease, setConfirmRelease] = useState(false);
  const [activeModalTab, setActiveModalTab] = useState<
    'overview' | 'profile' | 'career' | 'conversation'
  >('overview');

  useEffect(() => {
    setActiveModalTab('overview');
    setConfirmRelease(false);
  }, [player.id]);

  const canConverseDirectly =
    isUserPlayer &&
    Boolean(state) &&
    Boolean(onDispatchAIOperation) &&
    player.careerStatus !== 'retired';
  const savedDialogueCount = Math.max(
    0,
    (state?.playerAIDialogues?.[player.id]?.recentTranscript.length ?? 0) - 1,
  );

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
  const seniorMedicalView =
    !isYouth && !isCaptureProspect
      ? buildPlayerMedicalViewFromState(
          state,
          player,
          club?.id ?? player.clubId ?? state?.userClubId ?? 'unknown',
          { isExternalView: !isUserPlayer },
        )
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

  const hasProfileTab = Boolean(
    isUserPlayer ||
      isYouth ||
      userCaptureReport ||
      externalVis?.hasAnyIntel ||
      (player.captureObservationHistory && player.captureObservationHistory.length > 0) ||
      (youthDevDiag &&
        (isYouth ||
          youthDevDiag.dev.completedSpecialPrograms.length > 0 ||
          youthDevDiag.dev.recentEvents.length > 0)) ||
      (player.youthDevelopmentHistory && player.youthDevelopmentHistory.length > 0),
  );

  const hasCareerTab = Boolean(
    (isUserPlayer && !isYouth && player.contract) ||
      player.activeLoan ||
      player.youthOriginSource ||
      player.originCity ||
      player.originClubOrProject ||
      player.careerHistory.length > 0 ||
      player.formationRecord ||
      (player.transferHistory && player.transferHistory.length > 0) ||
      (player.loanHistory && player.loanHistory.length > 0) ||
      (player.careerMilestones && player.careerMilestones.length > 0) ||
      player.careerStatus === 'retired',
  );

  const headerProfileSummary =
    isUserPlayer || isYouth
      ? `${player.playingProfile} · ${player.personality.archetype}`
      : userCaptureReport
        ? userCaptureReport.observedProfile
        : externalVis?.observedProfile
          ? `${externalVis.observedProfile} · ${externalVis.knownPersonality || 'Em apuração'}`
          : 'Aguardando observação';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Perfil de ${player.name}`}
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl bg-white border-t sm:border border-[#CBD5D0] rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden h-[93dvh] sm:h-auto sm:max-h-[90vh] flex flex-col pb-safe"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile Sheet Handle */}
        <div className="sm:hidden flex justify-center pt-2 pb-0.5 bg-[#F8FAF9] shrink-0">
          <span aria-hidden="true" className="w-10 h-1 rounded-full bg-slate-300" />
        </div>

        {/* Header */}
        <div className="px-4 sm:px-6 pt-2.5 sm:pt-4 pb-3 sm:pb-4 border-b border-[#E2E8E5] bg-[#F8FAF9] shrink-0 space-y-2">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 sm:gap-3.5 min-w-0 flex-1">
              <CharacterPortrait
                id={player.id}
                name={player.name}
                role="player"
                primaryColor={club?.primaryColor || '#10B981'}
                secondaryColor={club?.secondaryColor || '#F8FAFC'}
                size={48}
                age={player.age}
              />
              <div className="min-w-0 flex-1">
                <h2 className="font-display text-lg sm:text-2xl font-bold text-slate-900 truncate leading-tight">
                  {player.name}
                </h2>
                <div className="flex items-center gap-1.5 text-xs text-slate-600 mt-0.5 min-w-0 flex-wrap">
                  <span className="font-mono font-bold text-[#0F764A] shrink-0">
                    {player.position}
                    {player.secondaryPositions?.length > 0
                      ? `/${player.secondaryPositions.join('/')}`
                      : ''}
                  </span>
                  {isYouth && player.youthCategory && (
                    <>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className="font-semibold text-sky-700 shrink-0">
                        {YOUTH_CATEGORY_SPECS[player.youthCategory].label}
                      </span>
                    </>
                  )}
                  <span className="text-slate-300" aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums shrink-0">{player.age}a</span>
                  <span className="text-slate-300" aria-hidden="true">·</span>
                  <CountryFlag country={player.nationality} size={14} />
                  {club && (
                    <>
                      <span className="text-slate-300 hidden sm:inline" aria-hidden="true">·</span>
                      <ClubCrest
                        shortName={club.shortName}
                        primaryColor={club.primaryColor}
                        secondaryColor={club.secondaryColor}
                        size={16}
                      />
                    </>
                  )}
                  <span className="truncate text-slate-500">
                    {club ? (
                      <>
                        <span className="sm:hidden">{club.shortName}</span>
                        <span className="hidden sm:inline">{club.name}</span>
                      </>
                    ) : isCaptureProspect ? (
                      player.originCity || 'Base Regional'
                    ) : (
                      'Mercado Livre'
                    )}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <div className="hidden sm:block text-right">
                <div className="text-[10px] font-semibold text-slate-500">
                  {isYouth || isCaptureProspect ? 'Projeção Estimada' : 'Projeção'}
                </div>
                <div className="text-sm font-bold text-[#0F764A] whitespace-nowrap">
                  {headerProjectionLabel}
                </div>
                <div className="text-[11px] text-slate-500 font-mono tabular-nums whitespace-nowrap">
                  {headerSubNote}
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Fechar perfil"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-[#EDF2EF] hover:bg-[#E2E8E5] text-slate-700 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Mobile Compact Projection & Profile Strip */}
          <div
            className={`${
              activeModalTab === 'conversation' ? 'hidden' : 'flex'
            } flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] pt-1 border-t border-[#EDF2EF] sm:border-t-0 sm:pt-0`}
          >
            <span className="text-slate-600 truncate max-w-full">
              <span className="font-semibold text-slate-700">Perfil:</span> {headerProfileSummary}
            </span>
            <span className="sm:hidden font-semibold text-[#0F764A] whitespace-nowrap">
              {headerProjectionLabel}
            </span>
          </div>
        </div>

        {/* Section Tabs Bar (Single-row horizontally scrollable on mobile, 44px touch targets) */}
        <div
          role="tablist"
          aria-label="Seções do dossiê do jogador"
          className="px-4 sm:px-6 bg-white border-b border-[#E2E8E5] flex items-center gap-1 overflow-x-auto shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeModalTab === 'overview'}
            onClick={() => setActiveModalTab('overview')}
            className={`min-h-[44px] px-3 sm:px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeModalTab === 'overview'
                ? 'border-[#0F764A] text-[#0F764A]'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            Resumo
          </button>

          {hasProfileTab && (
            <button
              type="button"
              role="tab"
              aria-selected={activeModalTab === 'profile'}
              onClick={() => setActiveModalTab('profile')}
              className={`min-h-[44px] px-3 sm:px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeModalTab === 'profile'
                  ? 'border-[#0F764A] text-[#0F764A]'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {isYouth ? 'Base & Perfil' : 'Perfil'}
            </button>
          )}

          {hasCareerTab && (
            <button
              type="button"
              role="tab"
              aria-selected={activeModalTab === 'career'}
              onClick={() => setActiveModalTab('career')}
              className={`min-h-[44px] px-3 sm:px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeModalTab === 'career'
                  ? 'border-[#0F764A] text-[#0F764A]'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Contrato & Carreira
            </button>
          )}

          {canConverseDirectly && (
            <button
              type="button"
              role="tab"
              aria-selected={activeModalTab === 'conversation'}
              onClick={() => setActiveModalTab('conversation')}
              className={`min-h-[44px] px-3 sm:px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                activeModalTab === 'conversation'
                  ? 'border-[#0F764A] text-[#0F764A]'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              Conversar
              {savedDialogueCount > 0 && (
                <span className="font-mono text-[11px] text-[#0F764A] tabular-nums">
                  ({savedDialogueCount})
                </span>
              )}
            </button>
          )}
        </div>

        {/* Body */}
        {activeModalTab === 'conversation' && canConverseDirectly && state && onDispatchAIOperation ? (
          <div className="p-3.5 sm:p-5 overflow-y-auto flex-1 bg-[#F4F7F5]/60">
            <PlayerConversationPanel
              state={state}
              player={player}
              club={club}
              onDispatchAIOperation={onDispatchAIOperation}
              getCareerSessionId={getCareerSessionId}
              compactHeader
            />
          </div>
        ) : (
        <div className="p-4 sm:p-6 overflow-y-auto flex-1 space-y-5">
          {/* Youth Status Alert Banner (Always visible on Overview) */}
          {activeModalTab === 'overview' && isYouth && youthObs && (player.ageLimitWarning || youthObs.readyForPromotion) && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-start gap-2.5 ${
                player.ageLimitWarning
                  ? 'bg-amber-50 border-amber-200 text-amber-800'
                  : 'bg-[#E9F7F0] border-emerald-200 text-emerald-800'
              }`}
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="leading-relaxed">
                {player.ageLimitWarning
                  ? `${youthObs.ageStatusLabel} — decida entre promover ao profissional, mover de categoria ou dispensar.`
                  : `${youthObs.readinessLabel} — comissão técnica indica que o jovem já tem condições de subir ao elenco principal.`}
              </span>
            </div>
          )}

          {/* Contract & Condition strip (Overview) */}
          {activeModalTab === 'overview' && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3 font-mono tabular-nums">
              <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-3">
                <div className="text-[11px] text-slate-500 font-sans truncate">
                  {isYouth ? 'Patrimônio' : 'Valor de Mercado'}
                </div>
                <div className="text-sm sm:text-base font-bold text-[#0F764A] mt-0.5 truncate">
                  {formatMoney(player.marketValue)}
                </div>
              </div>
              <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-3">
                <div className="text-[11px] text-slate-500 font-sans truncate">
                  {isYouth ? 'Bolsa / Salário' : 'Salário Sem.'}
                </div>
                <div className="text-sm sm:text-base font-bold text-slate-900 mt-0.5 truncate">
                  {formatMoney(player.wage, false)}
                </div>
              </div>
              <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-3">
                <div className="text-[11px] text-slate-500 font-sans truncate">Vínculo</div>
                <div className="text-sm sm:text-base font-bold text-slate-900 font-sans mt-0.5 truncate">
                  {isYouth
                    ? `${CONTRACT_LABELS[player.youthContractType ?? 'formacao']} · ${player.contractYears}a`
                    : `${player.contractYears} ${player.contractYears === 1 ? 'ano' : 'anos'}`}
                </div>
              </div>
              <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-3">
                <div className="text-[11px] text-slate-500 font-sans truncate">
                  {seniorMedicalView ? 'Condição / Moral' : 'Físico / Moral'}
                </div>
                <div className="text-sm sm:text-base font-bold text-slate-900 mt-0.5 flex items-center gap-1.5 flex-wrap">
                  {seniorMedicalView ? (
                    <>
                      <MedicalConditionBadge view={seniorMedicalView} surface="light" className="text-sm sm:text-base" />
                      <span className="text-slate-400 font-normal">/</span>
                      <span>{player.morale}%</span>
                    </>
                  ) : (
                    <>
                      {player.fitness}% / {player.morale}%
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Individual Medical Intelligence Section (Senior players, Overview tab) */}
          {activeModalTab === 'overview' && seniorMedicalView && (
            <PlayerMedicalSection view={seniorMedicalView} />
          )}

          {/* Signed Contract Terms & Role Promise (Career tab) */}
          {activeModalTab === 'career' && isUserPlayer && !isYouth && player.contract && (() => {
            const c = player.contract;
            const tracker = c.promiseTracker;
            const roleMeta = PROMISED_ROLE_META[c.promisedRole];
            const statusMeta =
              tracker.status === 'cumprida'
                ? { label: 'Promessa Cumprida', cls: 'bg-[#E9F7F0] border-emerald-200 text-emerald-700' }
                : tracker.status === 'em_risco'
                  ? { label: 'Promessa em Risco', cls: 'bg-amber-50 border-amber-200 text-amber-700' }
                  : tracker.status === 'descumprida'
                    ? { label: 'Promessa Descumprida', cls: 'bg-rose-50 border-rose-200 text-rose-700' }
                    : { label: 'Em Avaliação', cls: 'bg-sky-50 border-sky-200 text-sky-700' };

            return (
              <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-4 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-slate-500">
                      Contrato & Função Prometida
                    </div>
                    <div className="text-sm font-bold text-slate-900 mt-0.5">
                      {roleMeta.label}{' '}
                      <span className="text-xs font-normal text-slate-500">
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
                  <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700 flex items-center gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Atleta solicitou transferência por quebra da promessa de espaço no elenco.
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono tabular-nums text-[11px]">
                  <div className="bg-white border border-[#E2E8E5] rounded-md px-2.5 py-2">
                    <div className="text-[10px] text-slate-500 font-sans">Titularidade (Elegível)</div>
                    <div className="font-bold text-slate-900 mt-0.5">
                      {tracker.matchesStarted} / {tracker.eligibleTeamMatches} jogos
                    </div>
                  </div>
                  <div className="bg-white border border-[#E2E8E5] rounded-md px-2.5 py-2">
                    <div className="text-[10px] text-slate-500 font-sans">Luvas na Assinatura</div>
                    <div className="font-bold text-amber-700 mt-0.5">
                      {c.signingBonus > 0 ? formatMoney(c.signingBonus) : 'Sem luvas'}
                    </div>
                  </div>
                  <div className="bg-white border border-[#E2E8E5] rounded-md px-2.5 py-2">
                    <div className="text-[10px] text-slate-500 font-sans">Cláusulas</div>
                    <div className="font-bold text-slate-800 mt-0.5 font-sans truncate">
                      {c.releaseClause > 0
                        ? `Multa ${formatMoney(c.releaseClause)}`
                        : c.promotionWageRisePct > 0
                          ? `Acesso +${c.promotionWageRisePct}%`
                          : 'Contrato padrão'}
                    </div>
                  </div>
                </div>

                {tracker.note && (
                  <div className="text-[11px] text-slate-700">{tracker.note}</div>
                )}
              </div>
            );
          })()}

          {/* Active Loan Contract Details (Overview when action pending, or Career tab) */}
          {(activeModalTab === 'career' ||
            (activeModalTab === 'overview' &&
              player.activeLoan?.type === 'opcao_compra' &&
              (player.activeLoan.optionDecision ?? 'pendente') === 'pendente')) &&
            player.activeLoan && (() => {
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
              <div className="bg-[#F4F7F5] border border-sky-200 rounded-lg p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-sky-700">
                      Contrato de Empréstimo Ativo
                    </div>
                    <div className="text-sm font-bold text-slate-900 mt-0.5">
                      {LOAN_TYPE_LABELS[loanType]} · {loan.originClubName} → {loan.loanClubName}
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-md border bg-sky-50 border-sky-200 text-sky-700 text-[11px] font-semibold font-mono tabular-nums">
                    Fim: Temp. {loan.endSeason}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono tabular-nums text-[11px]">
                  <div className="bg-white border border-[#E2E8E5] rounded-md px-2.5 py-2">
                    <div className="text-[10px] text-slate-500 font-sans">Divisão Salarial</div>
                    <div className="font-bold text-slate-900 mt-0.5">
                      {Math.round(loan.wageSharePct * 100)}% destino /{' '}
                      {Math.round((1 - loan.wageSharePct) * 100)}% origem
                    </div>
                  </div>
                  <div className="bg-white border border-[#E2E8E5] rounded-md px-2.5 py-2">
                    <div className="text-[10px] text-slate-500 font-sans">Desempenho no Empréstimo</div>
                    <div className="font-bold text-emerald-700 mt-0.5">
                      {loan.matchesPlayed ?? 0}J · {loan.goalsDuringLoan ?? 0}G ·{' '}
                      {loan.assistsDuringLoan ?? 0}A
                    </div>
                  </div>
                  <div className="bg-white border border-[#E2E8E5] rounded-md px-2.5 py-2">
                    <div className="text-[10px] text-slate-500 font-sans">
                      {loanType === 'simples'
                        ? 'Taxa de Empréstimo'
                        : loanType === 'opcao_compra'
                          ? 'Opção de Compra'
                          : 'Obrigação de Compra'}
                    </div>
                    <div className="font-bold text-amber-700 mt-0.5">
                      {loanType === 'simples'
                        ? (loan.loanFee ?? 0) > 0
                          ? formatMoney(loan.loanFee!)
                          : 'Sem taxa'
                        : `${formatMoney(loan.buyFee ?? 0)}${(loan.buyInstallmentSeasons ?? 1) > 1 ? ` (${loan.buyInstallmentSeasons}x)` : ''}`}
                    </div>
                  </div>
                </div>

                {loanType === 'opcao_compra' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-700 bg-white border border-[#E2E8E5] rounded-md px-3 py-2">
                    <span>
                      Prazo limite: Rodada {loan.optionDeadlineRound ?? state?.totalRounds ?? 32} (Temp.{' '}
                      {loan.optionDeadlineSeason ?? loan.endSeason})
                      {(loan.sellOnPct ?? 0) > 0 ? ` · ${loan.sellOnPct}% futura venda` : ''}
                    </span>
                    <span className="font-semibold text-amber-700">
                      {loan.optionDecision === 'recusada'
                        ? 'Opção recusada'
                        : loan.optionDecision === 'expirada'
                          ? 'Prazo expirado'
                          : 'Decisão pendente'}
                    </span>
                  </div>
                )}

                {obProgress && (
                  <div className="space-y-1.5 bg-white border border-amber-200 rounded-md px-3 py-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-amber-700 font-semibold">{obProgress.label}</span>
                      {(loan.sellOnPct ?? 0) > 0 && (
                        <span className="text-slate-500 font-mono">{loan.sellOnPct}% revenda</span>
                      )}
                    </div>
                    <div className="h-1.5 bg-[#F4F7F5] rounded-full overflow-hidden">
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
                        className="px-3 py-1.5 rounded-md bg-[#EDF2EF] hover:bg-rose-50 border border-[#E2E8E5] text-slate-800 hover:text-rose-700 text-xs font-semibold cursor-pointer"
                      >
                        Recusar Opção
                      </button>
                    )}
                    {onExerciseLoanOption && (
                      <button
                        type="button"
                        onClick={() => onExerciseLoanOption(player.id)}
                        className="px-3.5 py-1.5 rounded-md bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold cursor-pointer"
                      >
                        Exercer Opção de Compra ({formatMoney(loan.buyFee ?? 0)})
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Formation Origin Metadata (Career tab) */}
          {activeModalTab === 'career' &&
            (player.youthOriginSource || player.originCity || player.originClubOrProject) && (
            <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-2">
              <div className="text-slate-700">
                <span className="text-slate-500">Origem na Formação: </span>
                <strong className="text-slate-900">
                  {player.youthOriginSource
                    ? ORIGIN_SOURCE_LABELS[player.youthOriginSource]
                    : 'Formação de Base'}
                </strong>
                {player.originCity && <span> · {player.originCity}</span>}
                {player.originClubOrProject && (
                  <span className="text-emerald-700"> · {player.originClubOrProject}</span>
                )}
              </div>
              {player.isHomegrown && (
                <span className="text-[11px] text-emerald-700 font-semibold">
                  Formado na Base
                </span>
              )}
            </div>
          )}

          {/* Personality, Traits & Ambition (Profile tab) */}
          {activeModalTab === 'profile' &&
            (isUserPlayer || isYouth || userCaptureReport || externalVis?.hasAnyIntel) && (
            <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-4 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-slate-500">
                  Personalidade:{' '}
                  <strong className="text-slate-900">
                    {isUserPlayer || isYouth
                      ? player.personality.archetype
                      : userCaptureReport
                        ? userCaptureReport.knowledge >= 65
                          ? player.personality.archetype
                          : 'Em observação'
                        : externalVis?.knownPersonality || 'Em apuração'}
                  </strong>
                </span>
                <span className="text-slate-500">
                  Objetivo:{' '}
                  <strong className="text-slate-800">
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
              <div className="text-slate-700 leading-relaxed">
                <span className="text-slate-500">Características: </span>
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

          {/* Human Profile, Coach Relationship, Personal Life, Dressing Room & Memories (Profile tab) */}
          {activeModalTab === 'profile' && isUserPlayer && state && (() => {
            const qualPers = describePlayerPersonalityQualitative(player);
            const behOverview = getPlayerBehavioralOverview(state, player);
            const coachBadgeColor =
              behOverview.coachStatus === 'aliado' || behOverview.coachStatus === 'confiante'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                : behOverview.coachStatus === 'profissional'
                  ? 'bg-slate-50 border-slate-200 text-slate-700'
                  : behOverview.coachStatus === 'inquieto'
                    ? 'bg-amber-50 border-amber-200 text-amber-700'
                    : 'bg-rose-50 border-rose-200 text-rose-700';

            return (
              <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-4 space-y-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Perfil Humano & Vestiário
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Personalidade percebida, momento fora de campo e vínculos no clube
                    </p>
                  </div>
                  <span className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold ${coachBadgeColor}`}>
                    {behOverview.coachStatusLabel}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="bg-white border border-[#E2E8E5] rounded-lg p-3 space-y-1">
                    <div className="text-[10px] uppercase tracking-wider font-semibold text-slate-500">
                      Personalidade · {qualPers.headline}
                    </div>
                    <p className="text-slate-700 leading-relaxed">{qualPers.summary}</p>
                    <div className="text-[11px] text-emerald-700 font-medium pt-0.5">
                      {qualPers.tendencies.join(' · ')}
                    </div>
                  </div>

                  <div className="bg-white border border-[#E2E8E5] rounded-lg p-3 space-y-1.5">
                    <div className="text-[10px] uppercase tracking-wider font-semibold text-slate-500">
                      Situação no Elenco & Vida Pessoal
                    </div>
                    <div className="font-semibold text-slate-900">
                      {behOverview.situationTag}
                    </div>
                    <div className="text-[11px] text-slate-600">
                      {behOverview.squadStandingLabel}
                    </div>
                    <div className="text-[11px] text-slate-500 pt-0.5 border-t border-[#EDF2EF]">
                      {behOverview.personalLifeSummary}
                    </div>
                    {behOverview.activeLifeEffect && (
                      <div
                        className={`text-[11px] px-2 py-1 rounded border mt-1 ${
                          behOverview.activeLifeEffect.sentiment === 'positivo'
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                            : behOverview.activeLifeEffect.sentiment === 'negativo'
                              ? 'bg-amber-50 border-amber-200 text-amber-800'
                              : 'bg-slate-50 border-slate-200 text-slate-700'
                        }`}
                      >
                        {behOverview.activeLifeEffect.summary}
                      </div>
                    )}
                    {player.behavior?.personalLife.activeLeave && (
                      <div className="text-[11px] px-2 py-1 rounded border mt-1 bg-sky-50 border-sky-200 text-sky-800">
                        <span className="font-semibold">Licença pessoal</span> ·{' '}
                        {player.behavior.personalLife.activeLeave.label} (
                        {player.behavior.personalLife.activeLeave.matchesRemaining} jogo(s) /{' '}
                        {player.behavior.personalLife.activeLeave.trainingDaysRemaining} dia(s) de treino)
                      </div>
                    )}
                  </div>
                </div>

                {behOverview.activePromises.length > 0 && (
                  <div className="bg-amber-50/70 border border-amber-200 rounded-lg px-3 py-2 space-y-1">
                    <div className="text-[10px] uppercase tracking-wider font-semibold text-amber-800">
                      Compromissos em andamento
                    </div>
                    {behOverview.activePromises.map((pr) => (
                      <div key={pr.id} className="text-[11px] text-amber-900 flex items-center justify-between gap-2">
                        <span>{pr.description}</span>
                        <span className="font-mono text-[10px] text-amber-700 shrink-0">
                          Prazo T{pr.deadlineSeason} S{pr.deadlineRound}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {behOverview.relevantRelations.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-700">
                      Relações Relevantes no Vestiário
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {behOverview.relevantRelations.slice(0, 4).map((rel) => (
                        <div
                          key={rel.id}
                          className="bg-white border border-[#E2E8E5] rounded-lg px-3 py-2 text-[11px]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900">{rel.otherPlayerName}</span>
                            <span
                              className={`font-semibold ${
                                rel.sentiment === 'positivo'
                                  ? 'text-emerald-700'
                                  : rel.sentiment === 'negativo'
                                    ? 'text-rose-700'
                                    : 'text-amber-700'
                              }`}
                            >
                              {rel.typeLabel}
                            </span>
                          </div>
                          <p className="text-slate-500 mt-0.5 leading-snug">{rel.note}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {behOverview.memories.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-700">
                      Memórias & Acontecimentos Recentes
                    </div>
                    <div className="divide-y divide-[#EDF2EF] bg-white border border-[#E2E8E5] rounded-lg">
                      {behOverview.memories.slice(0, 4).map((mem) => (
                        <div key={mem.id} className="px-3 py-2 flex items-start justify-between gap-2 text-[11px]">
                          <span className="text-slate-700 leading-snug">{mem.summary}</span>
                          <span className="font-mono text-[10px] text-slate-500 shrink-0">
                            T{mem.season} S{mem.round}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {/* Attributes Grid (Overview tab) */}
          {activeModalTab === 'overview' && (
          <div>
            <div className="flex flex-wrap items-center justify-between gap-1.5 mb-3">
              <h3 className="text-sm font-semibold text-slate-900">
                {isCaptureProspect
                  ? 'Leitura da Captação (0–10)'
                  : isYouth
                    ? 'Qualidades na Base (0–10)'
                    : isUserPlayer
                      ? 'Qualidades Técnicas & Físicas'
                      : 'Leitura de Qualidades (0–10)'}
              </h3>
              {isCaptureProspect && userCaptureReport && (
                <span className="text-[11px] text-slate-500">
                  Leitura {userCaptureReport.knowledge}% · margem ±{userCaptureReport.uncertaintyTenScale.toFixed(1).replace('.', ',')}
                </span>
              )}
              {isYouth && youthObs && (
                <span className="text-[11px] text-slate-500">
                  Confiança {youthObs.staffReliability}% · estimativa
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
                        : 'bg-[#EDF2EF]';

                return (
                  <div key={key} className="flex items-center gap-2.5 sm:gap-3 text-xs">
                    <span className="w-24 sm:w-28 text-slate-700 shrink-0 truncate">{label}</span>
                    <div className="flex-1 h-2 bg-[#F4F7F5] rounded-full overflow-hidden">
                      <div className={`h-full ${barColor}`} style={{ width: `${barPct}%` }} />
                    </div>
                    <span className="w-14 sm:w-16 text-right font-mono font-bold text-slate-900 tabular-nums shrink-0">
                      {displayVal}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
          )}

          {/* Capture & Observation History (Profile tab) */}
          {activeModalTab === 'profile' &&
            player.captureObservationHistory &&
            player.captureObservationHistory.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold text-slate-900 mb-2">
                Histórico de Captação & Observação
              </h3>
              <div className="border border-[#E2E8E5] rounded-xl overflow-hidden divide-y divide-[#EDF2EF]">
                {player.captureObservationHistory
                  .slice()
                  .reverse()
                  .slice(0, 6)
                  .map((obs, idx) => (
                    <div key={`${obs.season}_${obs.round}_${idx}`} className="p-3 bg-[#F4F7F5] text-xs space-y-0.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-slate-900">
                          T{obs.season} R{obs.round} · {obs.sourceName}
                        </span>
                        <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                          Leitura {obs.knowledge}%
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-700">{obs.summary}</p>
                    </div>
                  ))}
              </div>
            </div>
          )}

          {/* Individual Development Summary (Profile tab) */}
          {activeModalTab === 'profile' &&
            youthDevDiag &&
            (isYouth || youthDevDiag.dev.completedSpecialPrograms.length > 0 || youthDevDiag.dev.recentEvents.length > 0) && (
            <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">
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
                    className="px-2.5 py-1 rounded-md bg-[#EDF2EF] hover:bg-[#E2E8E5] border border-[#E2E8E5] text-emerald-700 text-[11px] font-semibold cursor-pointer"
                  >
                    Abrir Painel de Desenvolvimento
                  </button>
                )}
              </div>

              {isYouth ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div className="bg-white border border-[#E2E8E5] rounded-md p-2.5">
                      <div className="text-[10px] text-slate-500">Plano & Intensidade</div>
                      <div className="font-semibold text-slate-900 mt-0.5">
                        {youthDevDiag.planLabel}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Carga {youthDevDiag.intensityLabel} · {youthDevDiag.dev.continuityRounds} sem.
                      </div>
                    </div>

                    <div className="bg-white border border-[#E2E8E5] rounded-md p-2.5">
                      <div className="text-[10px] text-slate-500">Condição & Evolução</div>
                      <div className="font-semibold text-slate-900 mt-0.5">
                        {youthDevDiag.conditionLabel} · {youthDevDiag.recentEvolutionLabel}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                        {player.activeInjury && player.activeInjury.roundsRemaining > 0
                          ? `${player.activeInjury.label || 'Lesão'} (${player.activeInjury.roundsRemaining}s)`
                          : `Carga ${youthDevDiag.dev.trainingLoad}% · Fadiga ${youthDevDiag.dev.fatigue}%`}
                      </div>
                    </div>

                    <div className="bg-white border border-[#E2E8E5] rounded-md p-2.5">
                      <div className="text-[10px] text-slate-500">Ritmo Competitivo</div>
                      <div className="text-[11px] text-slate-800 mt-0.5 leading-snug">
                        {youthDevDiag.competitiveSummary}
                      </div>
                    </div>
                  </div>

                  {/* Quick inline plan & intensity control for user's youth */}
                  {isUserPlayer && onAssignYouthTrainingPlan && (
                    <div className="grid grid-cols-1 sm:flex sm:flex-wrap sm:items-center gap-2 pt-1">
                      <label htmlFor="modal-youth-plan" className="text-[11px] text-slate-500">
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
                        className="w-full sm:w-auto min-h-[40px] bg-white border border-[#E2E8E5] rounded-lg px-2.5 py-1.5 text-xs text-slate-900 cursor-pointer"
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
                        className="w-full sm:w-auto min-h-[40px] bg-white border border-[#E2E8E5] rounded-lg px-2.5 py-1.5 text-xs text-slate-900 cursor-pointer"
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
                    <div className="text-[11px] text-emerald-700 bg-[#E9F7F0] border border-emerald-200 rounded-md px-3 py-2">
                      Programa ativo: <strong>{youthDevDiag.dev.activeSpecialProgram.focusLabel}</strong>{' '}
                      ({youthDevDiag.dev.activeSpecialProgram.roundsRemaining} sem. restantes ·{' '}
                      {formatMoney(youthDevDiag.dev.activeSpecialProgram.cost)})
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px] text-slate-700 pt-0.5">
                    <div>
                      <span className="text-emerald-700 font-semibold">Forças: </span>
                      {youthDevDiag.observedStrengths.join(' · ')}
                    </div>
                    <div>
                      <span className="text-amber-700 font-semibold">Atenção: </span>
                      {youthDevDiag.observedDifficulties.join(' · ')}
                    </div>
                  </div>

                  {youthDevDiag.staffRecommendations[0] && (
                    <div className="text-[11px] text-sky-700 border-t border-[#E2E8E5] pt-2">
                      <span className="text-slate-500">Comissão técnica: </span>
                      {youthDevDiag.staffRecommendations[0]}
                    </div>
                  )}
                </>
              ) : (
                <div className="space-y-1.5 text-[11px] text-slate-700">
                  <div>
                    Último plano na base:{' '}
                    <strong className="text-slate-900">{youthDevDiag.planLabel}</strong>
                    {youthDevDiag.totalInvested > 0 && (
                      <span>
                        {' '}
                        · Investimento formativo:{' '}
                        <strong className="text-amber-700">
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

          {/* Youth Development History by Season (Profile tab) */}
          {activeModalTab === 'profile' &&
            player.youthDevelopmentHistory &&
            player.youthDevelopmentHistory.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold text-slate-900 mb-2">
                Evolução por Temporada na Base
              </h3>
              <div className="border border-[#E2E8E5] rounded-xl overflow-hidden divide-y divide-[#EDF2EF]">
                {player.youthDevelopmentHistory
                  .slice()
                  .reverse()
                  .map((entry) => {
                    const tMeta = TREND_LABELS[entry.trend];
                    return (
                      <div key={`${entry.season}_${entry.category}`} className="p-3 bg-[#F4F7F5] space-y-1 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-slate-900">
                            T{entry.season} · {YOUTH_CATEGORY_SPECS[entry.category].label} · {entry.clubName}
                          </span>
                          <span className={`font-semibold ${tMeta.color}`}>
                            {tMeta.label} · {entry.estimatedMinutes} min
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-700">{entry.summary}</p>
                        {(entry.attributeHighlights.length > 0 ||
                          entry.positionChange ||
                          entry.traitDeveloped) && (
                          <div className="text-[11px] font-mono text-sky-700 flex flex-wrap gap-x-3 gap-y-0.5">
                            {entry.attributeHighlights.length > 0 && (
                              <span>{entry.attributeHighlights.join(' · ')}</span>
                            )}
                            {entry.positionChange && (
                              <span className="text-emerald-700 font-sans">
                                Nova posição: {entry.positionChange.from} → {entry.positionChange.to}
                              </span>
                            )}
                            {entry.traitDeveloped && (
                              <span className="text-amber-700 font-sans">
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

          {/* Current Season Statistics (Overview tab) */}
          {activeModalTab === 'overview' && ((!isYouth && !isCaptureProspect) || s.matches > 0) && (
            <div>
              <h3 className="text-sm font-semibold text-slate-900 mb-2.5">
                Estatísticas na Temporada
              </h3>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center font-mono tabular-nums">
                <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-2.5">
                  <div className="text-[10px] sm:text-[11px] text-slate-500 font-sans">Jogos</div>
                  <div className="text-sm font-bold text-slate-900 mt-0.5">{s.matches}</div>
                </div>
                <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-2.5">
                  <div className="text-[10px] sm:text-[11px] text-slate-500 font-sans">Gols</div>
                  <div className="text-sm font-bold text-[#0F764A] mt-0.5">{s.goals}</div>
                </div>
                <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-2.5">
                  <div className="text-[10px] sm:text-[11px] text-slate-500 font-sans">Assist.</div>
                  <div className="text-sm font-bold text-sky-700 mt-0.5">{s.assists}</div>
                </div>
                <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-2.5">
                  <div className="text-[10px] sm:text-[11px] text-slate-500 font-sans">xG / xA</div>
                  <div className="text-xs sm:text-sm font-bold text-slate-900 mt-0.5">
                    {s.xg.toFixed(1)}/{s.xa.toFixed(1)}
                  </div>
                </div>
                <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-2.5">
                  <div className="text-[10px] sm:text-[11px] text-slate-500 font-sans">Passe</div>
                  <div className="text-sm font-bold text-slate-900 mt-0.5">{passPct}</div>
                </div>
                <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-2.5">
                  <div className="text-[10px] sm:text-[11px] text-slate-500 font-sans">Nota</div>
                  <div className="text-sm font-bold text-amber-700 mt-0.5">{avgRating}</div>
                </div>
              </div>
            </div>
          )}

          {/* Career History (Career tab — mobile cards + desktop table) */}
          {activeModalTab === 'career' && player.careerHistory.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold text-slate-900 mb-2">Histórico de Carreira</h3>
              {/* Mobile stacked rows */}
              <div className="sm:hidden border border-[#E2E8E5] rounded-xl overflow-hidden divide-y divide-[#EDF2EF]">
                {player.careerHistory.map((h, idx) => (
                  <div key={`${h.season}_${idx}`} className="p-3 bg-[#F8FAF9] flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 truncate">
                        <span className="font-mono text-slate-500 mr-1.5">T{h.season}</span>
                        {h.clubName}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                        {h.matches}J · <span className="text-[#0F764A] font-semibold">{h.goals}G</span> · {h.assists}A
                      </div>
                    </div>
                    <div className="text-right shrink-0 font-mono tabular-nums">
                      <div className="text-xs font-bold text-amber-700">{h.avgRating}</div>
                      <div className="text-[10px] text-slate-400 font-sans">Nota</div>
                    </div>
                  </div>
                ))}
              </div>
              {/* Desktop table */}
              <div className="hidden sm:block border border-[#E2E8E5] rounded-xl overflow-hidden">
                <table className="w-full text-xs text-left font-mono tabular-nums">
                  <thead className="bg-[#F4F7F5] text-slate-500 font-sans">
                    <tr>
                      <th className="py-2 px-3">Temp</th>
                      <th className="py-2 px-3">Clube / Categoria</th>
                      <th className="py-2 px-3 text-right">Jogos</th>
                      <th className="py-2 px-3 text-right">Gols</th>
                      <th className="py-2 px-3 text-right">Ast</th>
                      <th className="py-2 px-3 text-right">Nota</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EDF2EF]">
                    {player.careerHistory.map((h, idx) => (
                      <tr key={`${h.season}_${idx}`}>
                        <td className="py-2 px-3">T{h.season}</td>
                        <td className="py-2 px-3 font-sans">{h.clubName}</td>
                        <td className="py-2 px-3 text-right">{h.matches}</td>
                        <td className="py-2 px-3 text-right text-emerald-700">{h.goals}</td>
                        <td className="py-2 px-3 text-right">{h.assists}</td>
                        <td className="py-2 px-3 text-right text-amber-700">{h.avgRating}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Etapa 5: Trajectory, Origin & Formative Clubs (Career tab) */}
          {activeModalTab === 'career' &&
            (player.formationRecord ||
              (player.transferHistory && player.transferHistory.length > 0) ||
              (player.careerMilestones && player.careerMilestones.length > 0) ||
              player.activeLoan ||
              player.careerStatus === 'retired') && (
            <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  Trajetória, Origem & Clubes Formadores
                </h3>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  {player.careerTrajectoryState && (
                    <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 font-semibold">
                      {CAREER_TRAJECTORY_LABELS[player.careerTrajectoryState]}
                    </span>
                  )}
                  {player.activeLoan && (
                    <span className="px-2 py-0.5 rounded bg-sky-50 border border-sky-200 text-sky-700 font-semibold">
                      Emprestado ({player.activeLoan.originClubName} → {player.activeLoan.loanClubName})
                    </span>
                  )}
                  {player.careerStatus === 'retired' && (
                    <span className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-700 font-semibold">
                      Aposentado {player.retiredSeason ? `em T${player.retiredSeason}` : ''}
                    </span>
                  )}
                </div>
              </div>

              {player.formationRecord && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                    <div className="bg-white border border-[#E2E8E5] rounded-lg p-2.5">
                      <div className="text-[10px] text-slate-500">Cidade & Região</div>
                      <div className="font-semibold text-slate-900 mt-0.5">
                        {player.formationRecord.originCity} · {player.formationRecord.originRegion}
                      </div>
                    </div>
                    <div className="bg-white border border-[#E2E8E5] rounded-lg p-2.5">
                      <div className="text-[10px] text-slate-500">Origem Formativa</div>
                      <div className="font-semibold text-slate-900 mt-0.5 truncate">
                        {player.formationRecord.originProjectOrClub}
                      </div>
                      <div className="text-[10px] text-emerald-700">
                        {ORIGIN_TIER_LABELS[player.formationRecord.originTier]}
                      </div>
                    </div>
                    <div className="bg-white border border-[#E2E8E5] rounded-lg p-2.5">
                      <div className="text-[10px] text-slate-500">Estreia & Títulos</div>
                      <div className="font-semibold text-slate-900 mt-0.5">
                        {player.proDebutSeason
                          ? `T${player.proDebutSeason}${player.proDebutClubName ? ` · ${player.proDebutClubName}` : ''}`
                          : 'Ainda na base'}
                      </div>
                      <div className="text-[10px] text-amber-700">
                        {player.titlesWon ?? 0} título(s) conquistado(s)
                      </div>
                    </div>
                  </div>

                  {player.formationRecord.formativeStints.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-xs font-semibold text-slate-700">
                        Reconhecimento Proporcional dos Clubes Formadores
                      </div>
                      <div className="space-y-1.5">
                        {player.formationRecord.formativeStints.map((stint) => {
                          const pct = Math.round(stint.contributionWeight * 100);
                          return (
                            <div
                              key={`${stint.clubId}_${stint.startSeason}`}
                              className="bg-white border border-[#E2E8E5] rounded-lg px-3 py-2 text-xs space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-slate-900">
                                  {stint.clubName}{' '}
                                  <span className="text-[11px] font-normal text-slate-500">
                                    ({stint.categories.map((c) => YOUTH_CATEGORY_SPECS[c]?.label || c).join(', ')} · T{stint.startSeason}–T{stint.endSeason})
                                  </span>
                                </span>
                                <span className="font-mono font-bold text-emerald-700 tabular-nums">
                                  {pct}%
                                </span>
                              </div>
                              <div className="h-1.5 bg-[#F4F7F5] rounded-full overflow-hidden">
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
                  <div className="text-xs font-semibold text-slate-700">
                    Movimentações, Empréstimos & Compensações
                  </div>
                  <div className="divide-y divide-[#EDF2EF] border border-[#E2E8E5] rounded-lg bg-white">
                    {player.transferHistory
                      .slice(-6)
                      .reverse()
                      .map((tr) => (
                        <div
                          key={tr.id}
                          className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                        >
                          <div>
                            <span className="font-mono text-slate-500">T{tr.season}</span> ·{' '}
                            <span className="font-semibold text-slate-900">
                              {tr.fromClubName} → {tr.toClubName}
                            </span>
                            {tr.type === 'emprestimo' && (
                              <span className="ml-1.5 text-sky-700">(Empréstimo)</span>
                            )}
                            {tr.type === 'retorno_emprestimo' && (
                              <span className="ml-1.5 text-slate-500">(Retorno)</span>
                            )}
                            {tr.type === 'promocao' && (
                              <span className="ml-1.5 text-emerald-700">(Promoção)</span>
                            )}
                          </div>
                          <div className="font-mono tabular-nums text-slate-800">
                            {tr.fee > 0 ? formatMoney(tr.fee) : 'Sem taxa'}
                            {tr.solidarityDistributed > 0 && (
                              <span className="text-emerald-700 ml-1.5">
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
                  <div className="text-xs font-semibold text-slate-700">
                    Histórico de Empréstimos
                  </div>
                  <div className="divide-y divide-[#EDF2EF] border border-[#E2E8E5] rounded-lg bg-white">
                    {player.loanHistory.slice(0, 6).map((lh) => (
                      <div
                        key={lh.id}
                        className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                      >
                        <div>
                          <span className="font-mono text-slate-500">
                            T{lh.startSeason}
                            {lh.endSeason !== lh.startSeason ? `–T${lh.endSeason}` : ''}
                          </span>{' '}
                          ·{' '}
                          <span className="font-semibold text-slate-900">
                            {lh.originClubName} → {lh.loanClubName}
                          </span>{' '}
                          <span className="text-sky-700">({LOAN_TYPE_LABELS[lh.type]})</span>
                          <div className="text-[10px] text-slate-500 mt-0.5">
                            {lh.matchesPlayed}J · {lh.goals}G · {lh.assists}A ·{' '}
                            {Math.round(lh.wageSharePct * 100)}% sal. destino
                          </div>
                        </div>
                        <div className="text-right font-mono tabular-nums">
                          <div
                            className={
                              lh.outcome === 'retornou'
                                ? 'text-slate-700 font-sans'
                                : 'text-emerald-700 font-semibold font-sans'
                            }
                          >
                            {lh.outcome === 'comprado_opcao'
                              ? 'Comprado via opção'
                              : lh.outcome === 'comprado_obrigacao'
                                ? 'Comprado via obrigação'
                                : 'Retornou à origem'}
                          </div>
                          {lh.finalFeePaid > 0 && (
                            <div className="text-[10px] text-amber-700">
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
                  <div className="text-xs font-semibold text-slate-700">
                    Marcos da Carreira
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {player.careerMilestones
                      .slice(-6)
                      .reverse()
                      .map((ms) => (
                        <div
                          key={ms.id}
                          className="bg-white border border-[#E2E8E5] rounded-lg p-2.5 text-[11px]"
                        >
                          <div className="font-semibold text-slate-900">
                            T{ms.season} · {ms.title}
                          </div>
                          <div className="text-slate-500 mt-0.5 leading-snug">{ms.detail}</div>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
        )}

        {/* Footer Actions */}
        {activeModalTab === 'conversation' && canConverseDirectly ? (
          <div className="px-4 sm:px-6 py-2.5 border-t border-[#E2E8E5] bg-[#F8FAF9] flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setActiveModalTab('overview')}
              className="min-h-[42px] px-3.5 py-2 text-xs font-semibold rounded-xl bg-white hover:bg-[#EDF2EF] border border-[#E2E8E5] text-slate-700 cursor-pointer whitespace-nowrap"
            >
              Voltar ao Resumo
            </button>
            {onTalkToPlayer && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onTalkToPlayer(player);
                }}
                className="min-h-[42px] px-3.5 py-2 text-xs font-semibold rounded-xl bg-[#EDF2EF] hover:bg-[#E2E8E5] border border-[#E2E8E5] text-[#0F764A] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                Abrir no Gabinete
              </button>
            )}
          </div>
        ) : (
        <div className="px-4 sm:px-6 py-3 sm:py-4 border-t border-[#E2E8E5] bg-[#F8FAF9] shrink-0">
          {isUserPlayer && isYouth ? (
            <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center sm:justify-end gap-2">
              {onTalkToPlayer && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onTalkToPlayer(player);
                  }}
                  className="min-h-[44px] px-3.5 py-2 text-xs font-semibold rounded-xl bg-[#0F764A] hover:bg-[#0B5E3A] text-white flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                  Conversar
                </button>
              )}
              {onMoveYouthCategory && activeCompatibleCategories.length > 0 && (
                <select
                  value=""
                  aria-label="Transferir jovem de categoria"
                  onChange={(e) => {
                    const target = e.target.value as YouthCategoryId;
                    if (target) onMoveYouthCategory(player.id, target);
                  }}
                  className="min-h-[44px] px-3 py-2 text-xs font-semibold rounded-xl bg-[#EDF2EF] border border-[#E2E8E5] text-slate-800 cursor-pointer"
                >
                  <option value="">Categoria...</option>
                  {activeCompatibleCategories.map((cid) => (
                    <option key={cid} value={cid}>
                      Mover p/ {YOUTH_CATEGORY_SPECS[cid].label}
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
                    className="min-h-[44px] px-3 py-2 text-xs font-semibold rounded-xl bg-[#EDF2EF] hover:bg-[#E2E8E5] border border-[#E2E8E5] text-sky-700 flex items-center justify-center gap-1.5 cursor-pointer truncate"
                  >
                    <FileSignature className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      {player.youthContractType === 'profissional'
                        ? 'Renovar (+4a)'
                        : player.age >= 16
                          ? 'Contrato Pro'
                          : 'Renovar Base'}
                    </span>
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
                    className="col-span-2 sm:col-span-1 min-h-[44px] px-3.5 py-2 text-xs font-semibold rounded-xl bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
                  >
                    Confirmar Dispensa ({player.age >= 17 ? 'Mercado livre' : 'Deixa a base'})
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmRelease(true)}
                    className="min-h-[44px] px-3.5 py-2 text-xs font-semibold rounded-xl bg-[#EDF2EF] hover:bg-rose-50 border border-[#E2E8E5] text-slate-700 hover:text-rose-700 flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <UserMinus className="w-3.5 h-3.5 shrink-0" />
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
                  className="col-span-2 sm:col-span-1 min-h-[44px] px-4 py-2 text-xs font-semibold rounded-xl bg-[#0F764A] hover:bg-[#0B5E3A] text-white flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                  Promover ao Profissional
                </button>
              )}
            </div>
          ) : isUserPlayer ? (
            <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center sm:justify-end gap-2">
              {onTalkToPlayer && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onTalkToPlayer(player);
                  }}
                  className={`${
                    player.activeLoan ? 'col-span-2 sm:col-span-1' : ''
                  } min-h-[44px] px-3.5 py-2 text-xs font-semibold rounded-xl bg-[#0F764A] hover:bg-[#0B5E3A] text-white flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap`}
                >
                  <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                  <span>Conversar</span>
                </button>
              )}
              {player.activeLoan ? (
                <span className="col-span-2 sm:col-span-1 text-xs text-sky-800 bg-sky-50 border border-sky-200 px-3 py-2 rounded-xl leading-snug">
                  Emprestado pelo {player.activeLoan.originClubName} até T{player.activeLoan.endSeason} ({Math.round(player.activeLoan.wageSharePct * 100)}% do salário).
                </span>
              ) : (
                <>
                  {onToggleTransferList && (
                    <button
                      type="button"
                      onClick={() => onToggleTransferList(player.id)}
                      className="min-h-[44px] px-3 py-2 text-xs font-semibold rounded-xl bg-[#EDF2EF] hover:bg-[#E2E8E5] border border-[#E2E8E5] text-slate-800 flex items-center justify-center gap-1.5 cursor-pointer truncate"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">
                        {player.isTransferListed ? 'Remover Lista' : 'Listar Venda'}
                      </span>
                    </button>
                  )}
                  {onOpenLoanModal && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenLoanModal(player, 'out');
                      }}
                      className="min-h-[44px] px-3 py-2 text-xs font-semibold rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-800 flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                      Emprestar
                    </button>
                  )}
                  {onSellPlayer && (
                    <button
                      type="button"
                      onClick={() => {
                        onSellPlayer(player.id);
                        onClose();
                      }}
                      className="min-h-[44px] px-3 py-2 text-xs font-semibold rounded-xl bg-amber-600 hover:bg-amber-500 text-white flex items-center justify-center gap-1 cursor-pointer truncate"
                    >
                      <DollarSign className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">
                        Vender {formatMoney(Math.round(player.marketValue * 0.95))}
                      </span>
                    </button>
                  )}
                </>
              )}
            </div>
          ) : player.careerStatus === 'retired' ? (
            <span className="block text-xs text-amber-800 leading-relaxed">
              Carreira encerrada {player.retiredSeason ? `na Temporada ${player.retiredSeason}` : ''} — registro preservado na memória histórica do futebol.
            </span>
          ) : isCaptureProspect ? (
            <span className="block text-xs text-slate-500 leading-relaxed">
              Use os controles da Rede de Captação para acompanhar, avaliar no CT ou oferecer vaga na base.
            </span>
          ) : player.activeLoan ? (
            <span className="block text-xs text-sky-800 bg-sky-50 border border-sky-200 px-3 py-2 rounded-xl leading-snug">
              {player.activeLoan.originClubId === state?.userClubId
                ? `Atleta do seu clube emprestado ao ${player.activeLoan.loanClubName} até T${player.activeLoan.endSeason} (${Math.round(player.activeLoan.wageSharePct * 100)}% do salário coberto).`
                : `Atleta emprestado (${player.activeLoan.originClubName} → ${player.activeLoan.loanClubName}) até T${player.activeLoan.endSeason} — indisponível para novas negociações.`}
            </span>
          ) : (
            <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center sm:justify-end gap-2">
              {onToggleObservePlayer && (
                <button
                  type="button"
                  onClick={() => onToggleObservePlayer(player.id)}
                  className="min-h-[44px] px-3 py-2 text-xs font-semibold rounded-xl bg-[#EDF2EF] hover:bg-[#E2E8E5] border border-[#E2E8E5] text-sky-700 flex items-center justify-center gap-1.5 cursor-pointer truncate"
                >
                  <Eye className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {isObserved ? 'Parar Obs.' : 'Observar'}
                  </span>
                </button>
              )}
              {onRequestScoutReport && (
                <button
                  type="button"
                  onClick={() => onRequestScoutReport(player.id)}
                  className="min-h-[44px] px-3 py-2 text-xs font-semibold rounded-xl bg-[#EDF2EF] hover:bg-[#E2E8E5] border border-[#E2E8E5] text-[#0F764A] flex items-center justify-center gap-1.5 cursor-pointer truncate"
                >
                  <Binoculars className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Olheiro (60k)</span>
                </button>
              )}
              {onOpenLoanModal && player.clubId !== null && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenLoanModal(player, 'in');
                  }}
                  className="min-h-[44px] px-3.5 py-2 text-xs font-semibold rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-800 flex items-center justify-center cursor-pointer whitespace-nowrap"
                >
                  Empréstimo
                </button>
              )}
              {onOpenTransferModal && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenTransferModal(player);
                  }}
                  className={`${
                    onOpenLoanModal && player.clubId !== null ? '' : 'col-span-2 sm:col-span-1'
                  } min-h-[44px] px-4 py-2 text-xs font-semibold rounded-xl bg-[#0F764A] hover:bg-[#0B5E3A] text-white flex items-center justify-center cursor-pointer whitespace-nowrap`}
                >
                  Propor Contratação
                </button>
              )}
            </div>
          )}
        </div>
        )}
      </div>
    </div>
  );
};
