import React, { useEffect, useMemo, useState } from 'react';
import {
  Club,
  ClubTransferOffer,
  EcosystemCompensationRules,
  GameState,
  LoanObligationConditionType,
  LoanOfferTerms,
  LoanType,
  NegotiationProximitySignal,
  NegotiationSession,
  PersonalContractOffer,
  Player,
  PromisedSquadRole,
} from '../types/game';
import {
  getEligibleLoanDestinations,
  previewSolidarityDistribution,
} from '../engine/footballEcosystemEngine';
import {
  evaluateLoanProposal,
  getDefaultLoanOfferTerms,
  LOAN_TYPE_LABELS,
  OBLIGATION_CONDITION_LABELS,
} from '../engine/loanEngine';
import {
  computeFinancialCommitmentSummary,
  getAgentForPlayer,
  getAgentRelationship,
  getClubRelationship,
  getDefaultClubOffer,
  getDefaultPersonalOffer,
  getEligibleSwapPlayers,
  getPlayerRelationship,
  getRelationshipQualitativeStatus,
  PROMISED_ROLE_META,
  PROMISED_ROLE_ORDER,
  PROXIMITY_SIGNAL_LABELS,
} from '../engine/negotiationEngine';
import { formatMoney } from '../utils/format';
import {
  AlertTriangle,
  ArrowLeftRight,
  Briefcase,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Handshake,
  Landmark,
  ShieldAlert,
  User,
  X,
} from 'lucide-react';

interface TransferNegotiationModalProps {
  state: GameState;
  player: Player;
  sellingClub: Club | null;
  buyingClub: Club;
  clubs?: Record<string, Club>;
  ecosystemRules?: EcosystemCompensationRules;
  initialMode?: 'transfer' | 'loan';
  loanDirection?: 'in' | 'out';
  onClose: () => void;
  onSubmitClubOffer: (
    playerId: string,
    offer: ClubTransferOffer,
  ) => { accepted: boolean; session: NegotiationSession | null; error?: string };
  onSubmitPersonalOffer: (
    playerId: string,
    offer: PersonalContractOffer,
  ) => { accepted: boolean; session: NegotiationSession | null; error?: string };
  onCancelNegotiation: (playerId: string) => void;
  onCompleteLoan?: (
    playerId: string,
    targetClubId: string,
    terms: LoanOfferTerms,
  ) => void;
}

function signalClasses(tone: 'red' | 'amber' | 'sky' | 'emerald' | 'slate'): string {
  switch (tone) {
    case 'emerald':
      return 'bg-[#E9F7F0] border-emerald-200 text-emerald-700';
    case 'sky':
      return 'bg-sky-50 border-sky-200 text-sky-700';
    case 'amber':
      return 'bg-amber-50 border-amber-200 text-amber-700';
    case 'red':
      return 'bg-rose-50 border-rose-200 text-rose-700';
    default:
      return 'bg-[#F8FAF9] border-[#CBD5D0] text-slate-700';
  }
}

function relationTextTone(tone: 'emerald' | 'sky' | 'slate' | 'amber' | 'red'): string {
  switch (tone) {
    case 'emerald':
      return 'text-emerald-700';
    case 'sky':
      return 'text-sky-700';
    case 'amber':
      return 'text-amber-700';
    case 'red':
      return 'text-rose-700';
    default:
      return 'text-slate-700';
  }
}

export const TransferNegotiationModal: React.FC<TransferNegotiationModalProps> = ({
  state,
  player,
  sellingClub,
  buyingClub,
  clubs,
  ecosystemRules,
  initialMode = 'transfer',
  loanDirection = 'in',
  onClose,
  onSubmitClubOffer,
  onSubmitPersonalOffer,
  onCancelNegotiation,
  onCompleteLoan,
}) => {
  const [initialSellingClub] = useState<Club | null>(() => sellingClub);
  const effectiveSellingClub = sellingClub && sellingClub.id !== buyingClub.id ? sellingClub : initialSellingClub;

  const canLoanOut =
    loanDirection === 'out' &&
    Boolean(
      onCompleteLoan &&
        player.clubId === buyingClub.id &&
        !player.activeLoan &&
        player.squadLevel !== 'youth',
    );
  const canLoanIn =
    loanDirection === 'in' &&
    Boolean(
      onCompleteLoan &&
        sellingClub &&
        sellingClub.id !== buyingClub.id &&
        !player.activeLoan &&
        player.squadLevel !== 'youth',
    );

  const [mode, setMode] = useState<'transfer' | 'loan'>(
    canLoanOut ? 'loan' : initialMode === 'loan' && canLoanIn ? 'loan' : 'transfer',
  );

  const session: NegotiationSession | null = state.negotiations?.sessions?.[player.id] ?? null;
  const isFreeAgent = !sellingClub || Boolean(session?.isFreeAgent);
  const effectiveStage = session?.stage ?? (isFreeAgent ? 'pessoal' : 'clube');

  // Club-to-club offer state
  const [clubOffer, setClubOffer] = useState<ClubTransferOffer>(
    () => session?.lastClubOffer ?? getDefaultClubOffer(state, player),
  );
  // Personal contract offer state
  const [personalOffer, setPersonalOffer] = useState<PersonalContractOffer>(
    () => session?.lastPersonalOffer ?? getDefaultPersonalOffer(state, player),
  );
  const [showClausesSection, setShowClausesSection] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Sync defaults if player changes
  useEffect(() => {
    setClubOffer(session?.lastClubOffer ?? getDefaultClubOffer(state, player));
    setPersonalOffer(session?.lastPersonalOffer ?? getDefaultPersonalOffer(state, player));
    setFormError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [player.id]);

  // Loan state (Etapa 3: simple, buy option, buy obligation)
  const eligibleDestinations = useMemo(
    () => (canLoanOut ? getEligibleLoanDestinations(state, player.id) : []),
    [canLoanOut, state, player.id],
  );
  const [selectedDestClubId, setSelectedDestClubId] = useState<string>(
    () => eligibleDestinations[0]?.club.id || '',
  );
  const maxDuration: 1 | 2 = player.contractYears >= 2 ? 2 : 1;
  const [loanTerms, setLoanTerms] = useState<LoanOfferTerms>(() =>
    getDefaultLoanOfferTerms(
      state,
      player,
      loanDirection,
      'simples',
      eligibleDestinations[0]?.club.id,
    ),
  );
  const [loanFeedback, setLoanFeedback] = useState<{
    accepted: boolean;
    message: string;
    counterTerms?: LoanOfferTerms;
    relationshipLabel?: string;
  } | null>(null);

  const agent = useMemo(() => getAgentForPlayer(state, player), [state, player]);
  const clubRelStatus = useMemo(
    () =>
      sellingClub
        ? getRelationshipQualitativeStatus(getClubRelationship(state, sellingClub.id).score)
        : null,
    [state, sellingClub],
  );
  const playerRelStatus = useMemo(
    () => getRelationshipQualitativeStatus(getPlayerRelationship(state, player.id).score),
    [state, player.id],
  );
  const agentRelStatus = useMemo(
    () => getRelationshipQualitativeStatus(getAgentRelationship(state, agent.id).score),
    [state, agent.id],
  );

  const eligibleSwaps = useMemo(
    () => getEligibleSwapPlayers(state, sellingClub),
    [state, sellingClub],
  );

  const activeClubOfferForSummary =
    effectiveStage === 'clube'
      ? clubOffer
      : session?.agreedClubOffer ?? (isFreeAgent ? null : clubOffer);

  const commitment = useMemo(
    () =>
      computeFinancialCommitmentSummary(
        state,
        activeClubOfferForSummary,
        effectiveStage === 'clube' ? null : personalOffer,
      ),
    [state, activeClubOfferForSummary, personalOffer, effectiveStage],
  );

  const solidarityPreview = previewSolidarityDistribution(
    player,
    sellingClub,
    buyingClub,
    activeClubOfferForSummary?.upfrontFee ?? 0,
    ecosystemRules,
    clubs || state.clubs,
  );

  const handleClubOfferSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const res = onSubmitClubOffer(player.id, clubOffer);
    if (res.error) {
      setFormError(res.error);
    }
  };

  const handlePersonalOfferSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const res = onSubmitPersonalOffer(player.id, personalOffer);
    if (res.error) {
      setFormError(res.error);
    }
  };

  const handleApplyClubCounter = () => {
    if (!session?.clubCounterOffer) return;
    setClubOffer({ ...session.clubCounterOffer });
    setFormError(null);
  };

  const handleApplyPersonalCounter = () => {
    if (!session?.personalCounterOffer) return;
    setPersonalOffer({ ...session.personalCounterOffer });
    setFormError(null);
  };

  const handleChangeLoanType = (nextType: LoanType) => {
    const defaults = getDefaultLoanOfferTerms(
      state,
      player,
      loanDirection,
      nextType,
      selectedDestClubId || undefined,
    );
    setLoanTerms((prev) => ({
      ...defaults,
      durationSeasons: prev.durationSeasons,
      wageSharePct: prev.wageSharePct,
    }));
    setLoanFeedback(null);
  };

  const handleSubmitLoan = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCompleteLoan) return;
    const targetClubId = loanDirection === 'out' ? selectedDestClubId : buyingClub.id;
    if (!targetClubId) {
      setLoanFeedback({
        accepted: false,
        message: 'Nenhum clube interessado disponível para receber o atleta neste momento.',
      });
      return;
    }
    const evalRes = evaluateLoanProposal({
      state,
      playerId: player.id,
      targetClubId,
      direction: loanDirection,
      terms: loanTerms,
    });
    setLoanFeedback({
      accepted: evalRes.accepted,
      message: evalRes.reason,
      counterTerms: evalRes.counterTerms,
      relationshipLabel: evalRes.relationshipLabel,
    });
    if (evalRes.accepted) {
      onCompleteLoan(player.id, targetClubId, loanTerms);
    }
  };

  const selectedDestination = useMemo(
    () => eligibleDestinations.find((d) => d.club.id === selectedDestClubId) || null,
    [eligibleDestinations, selectedDestClubId],
  );
  const loanPartnerClubId =
    loanDirection === 'out' ? selectedDestClubId : sellingClub?.id || '';
  const loanPartnerRelStatus = useMemo(
    () =>
      loanPartnerClubId
        ? getRelationshipQualitativeStatus(getClubRelationship(state, loanPartnerClubId).score)
        : null,
    [state, loanPartnerClubId],
  );
  const weeklyCoveredAmount = Math.round(player.wage * loanTerms.wageSharePct);
  const weeklyOriginResidual = Math.max(0, player.wage - weeklyCoveredAmount);
  const currentSeason = state.season;
  const maxLoanFeeSlider = Math.max(250_000, Math.round(player.marketValue * 0.25));
  const maxBuyFeeSlider = Math.max(1_000_000, Math.round(player.marketValue * 1.8));

  const isTransferCompleted = effectiveStage === 'concluida';
  const isTransferClosed = effectiveStage === 'encerrada';
  const isCompleted = Boolean(isTransferCompleted || loanFeedback?.accepted);

  const currentSignalKey: NegotiationProximitySignal =
    effectiveStage === 'clube'
      ? session?.clubSignal ?? 'considerando'
      : effectiveStage === 'pessoal'
        ? session?.personalSignal ?? 'considerando'
        : effectiveStage === 'concluida'
          ? 'acordo_fechado'
          : 'encerrada';
  const currentSignalMeta = PROXIMITY_SIGNAL_LABELS[currentSignalKey];

  const maxFeeSlider = Math.max(
    1_500_000,
    Math.round(player.marketValue * 2.1),
    clubOffer.upfrontFee + 500_000,
  );
  const maxWageSlider = Math.max(
    150_000,
    Math.round(player.wage * 2.6),
    personalOffer.weeklyWage + 20_000,
  );
  const maxLuvasSlider = Math.max(
    500_000,
    Math.round(player.marketValue * (isFreeAgent ? 0.5 : 0.25)),
    personalOffer.signingBonus + 100_000,
  );
  const maxCommSlider = Math.max(
    250_000,
    Math.round(personalOffer.weeklyWage * 12),
    personalOffer.agentCommission + 50_000,
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 backdrop-blur-[2px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Negociação por ${player.name}`}
    >
      <div className="w-full max-w-4xl bg-white border border-[#CBD5D0] rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden max-h-[94dvh] sm:max-h-[92vh] flex flex-col pb-safe">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-5 sm:px-6 py-4 border-b border-[#E2E8E5] bg-[#F8FAF9] shrink-0">
          <div className="min-w-0">
            <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2">
              <span>
                {canLoanOut
                  ? `Empréstimo de Saída · ${buyingClub.name}`
                  : mode === 'loan' && effectiveSellingClub
                    ? `Proposta de Empréstimo com ${effectiveSellingClub.name}`
                    : isFreeAgent
                      ? 'Jogador Livre · Negociação Direta (Sem taxa de transferência)'
                      : effectiveStage === 'clube'
                        ? `Fase 1 · Negociando com ${effectiveSellingClub?.name ?? sellingClub?.name}`
                        : `Fase 2 · Contrato com ${player.name} & ${agent.name}`}
              </span>
            </div>
            <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 truncate mt-0.5">
              {canLoanOut || mode === 'loan' ? 'Empréstimo:' : 'Mesa de Negociação:'}{' '}
              {player.name} ({player.position} · {player.age} anos)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar negociação"
            className="p-2 rounded-lg bg-[#EDF2EF] hover:bg-[#E2E8E5] text-slate-700 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switch (preserves existing loan entry point without altering loan logic) */}
        {canLoanIn && !canLoanOut && !isCompleted && (
          <div className="px-5 sm:px-6 pt-3 shrink-0">
            <div className="grid grid-cols-2 gap-2 p-1 rounded-lg bg-[#F4F7F5] border border-[#E2E8E5] max-w-md">
              <button
                type="button"
                onClick={() => setMode('transfer')}
                className={`py-1.5 px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  mode === 'transfer'
                    ? 'bg-[#0F764A] text-white'
                    : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                Negociação Definitiva
              </button>
              <button
                type="button"
                onClick={() => setMode('loan')}
                className={`py-1.5 px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  mode === 'loan'
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                Proposta de Empréstimo
              </button>
            </div>
          </div>
        )}

        {/* Scrollable Body */}
        <div className="overflow-y-auto flex-1">
          {mode === 'transfer' && !canLoanOut ? (
            <div className="p-5 sm:p-6 space-y-5">
              {/* Stage Progress & Qualitative Relationships Strip */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
                {/* Stepper */}
                <div className="lg:col-span-5 bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3 flex items-center gap-3 text-xs">
                  {!isFreeAgent ? (
                    <>
                      <div
                        className={`flex-1 rounded-md px-2.5 py-2 border ${
                          effectiveStage === 'clube'
                            ? 'bg-[#0F764A] border-[#0F764A] text-white'
                            : 'bg-[#E9F7F0] border-emerald-200 text-emerald-800'
                        }`}
                      >
                        <div
                          className={`text-[10px] uppercase tracking-wider ${
                            effectiveStage === 'clube' ? 'text-emerald-100' : 'text-emerald-700'
                          }`}
                        >
                          Fase 1
                        </div>
                        <div className="font-semibold flex items-center gap-1.5 mt-0.5">
                          <Building2 className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{sellingClub?.shortName || 'Clube'}</span>
                        </div>
                      </div>
                      <div
                        className={`flex-1 rounded-md px-2.5 py-2 border ${
                          effectiveStage === 'pessoal'
                            ? 'bg-[#0F764A] border-[#0F764A] text-white'
                            : effectiveStage === 'concluida'
                              ? 'bg-[#E9F7F0] border-emerald-200 text-emerald-800'
                              : 'bg-white border-[#E2E8E5] text-slate-600'
                        }`}
                      >
                        <div
                          className={`text-[10px] uppercase tracking-wider ${
                            effectiveStage === 'pessoal' ? 'text-emerald-100' : 'text-slate-500'
                          }`}
                        >
                          Fase 2
                        </div>
                        <div className="font-semibold flex items-center gap-1.5 mt-0.5">
                          <User className="w-3.5 h-3.5 shrink-0" />
                          <span>Jogador & Agente</span>
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="flex-1 rounded-md px-3 py-2 bg-[#E9F7F0] border border-emerald-300 text-emerald-950">
                      <div className="text-[10px] uppercase tracking-wider text-emerald-700 font-semibold">
                        Agente Livre · Sem Taxa entre Clubes
                      </div>
                      <div className="font-semibold mt-0.5">
                        Negociação direta com {player.name} e {agent.name}
                      </div>
                    </div>
                  )}
                </div>

                {/* 3 Independent Qualitative Relationships (NO raw numbers!) */}
                <div className="lg:col-span-7 bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3 grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                  {clubRelStatus && sellingClub ? (
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-slate-500 truncate">
                        Relação c/ {sellingClub.shortName}
                      </div>
                      <div className={`font-semibold mt-0.5 ${relationTextTone(clubRelStatus.tone)}`}>
                        Relação {clubRelStatus.label}
                      </div>
                    </div>
                  ) : (
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-slate-500">
                        Vínculo Atual
                      </div>
                      <div className="font-semibold text-emerald-700 mt-0.5">Livre no Mercado</div>
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-[10px] uppercase tracking-wider text-slate-500 truncate">
                      Relação c/ Atleta
                    </div>
                    <div className={`font-semibold mt-0.5 ${relationTextTone(playerRelStatus.tone)}`}>
                      Relação {playerRelStatus.label}
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10px] uppercase tracking-wider text-slate-500 truncate">
                      Agente · {agent.name}
                    </div>
                    <div className={`font-semibold mt-0.5 ${relationTextTone(agentRelStatus.tone)}`}>
                      Relação {agentRelStatus.label}
                    </div>
                  </div>
                </div>
              </div>

              {/* Current Signal Banner */}
              <div
                className={`px-4 py-3 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${signalClasses(
                  currentSignalMeta.tone,
                )}`}
              >
                <div className="flex items-center gap-2 font-semibold">
                  {isTransferCompleted ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : isTransferClosed || currentSignalKey === 'ultima_oportunidade' ? (
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                  ) : (
                    <Handshake className="w-4 h-4 shrink-0" />
                  )}
                  <span>Situação atual: {currentSignalMeta.label}</span>
                </div>
                <div className="text-[11px] font-mono tabular-nums opacity-90">
                  Orç. Transf.: {formatMoney(buyingClub.transferBudget)} · Caixa:{' '}
                  {formatMoney(buyingClub.balance)}
                </div>
              </div>

              {/* Completed or Closed Terminal State */}
              {isTransferCompleted ? (
                <div className="bg-[#E9F7F0] border border-emerald-200 rounded-xl p-5 space-y-4 text-xs">
                  <div className="flex items-start gap-3">
                    <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <div className="text-sm font-bold text-slate-900">
                        Contratação concluída: {player.name} é o novo reforço do {buyingClub.name}!
                      </div>
                      <p className="text-emerald-700/90">
                        Todos os compromissos financeiros (entrada, luvas, comissão, parcelas futuras e bônus condicionais) foram registrados no departamento financeiro e a promessa de função foi vinculada ao contrato.
                      </p>
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={onClose}
                      className="px-5 py-2 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white font-semibold cursor-pointer"
                    >
                      Concluir
                    </button>
                  </div>
                </div>
              ) : isTransferClosed ? (
                <div className="bg-rose-50 border border-rose-200 rounded-xl p-5 space-y-3 text-xs">
                  <div className="flex items-start gap-3">
                    <AlertTriangle className="w-5 h-5 text-rose-700 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <div className="text-sm font-bold text-slate-900">Negociação encerrada</div>
                      <p className="text-rose-700/90">
                        {session?.closedReason ||
                          'A outra parte decidiu encerrar as conversas após a falta de convergência nas propostas.'}
                      </p>
                      {session?.cooldownUntilSeason && session?.cooldownUntilRound && (
                        <p className="text-[11px] text-slate-700">
                          Nova abordagem liberada a partir de T{session.cooldownUntilSeason} · S
                          {session.cooldownUntilRound}.
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={onClose}
                      className="px-4 py-2 rounded-lg bg-[#EDF2EF] hover:bg-[#E2E8E5] text-slate-800 font-semibold cursor-pointer"
                    >
                      Fechar Mesa
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                  {/* LEFT COLUMN: ACTIVE PHASE OFFER FORM */}
                  <div className="lg:col-span-7 space-y-4">
                    {effectiveStage === 'clube' && sellingClub ? (
                      <form onSubmit={handleClubOfferSubmit} className="space-y-4">
                        <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-4 space-y-4">
                          <div className="flex items-center justify-between border-b border-[#E2E8E5] pb-2.5">
                            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 min-w-0">
                              <Building2 className="w-4 h-4 text-emerald-700 shrink-0" />
                              <span className="truncate">Condições para {sellingClub.name}</span>
                            </h3>
                            <span className="text-[11px] font-mono text-slate-500 whitespace-nowrap shrink-0">
                              Ref. Mercado: {formatMoney(player.marketValue)} · {player.contractYears}a
                            </span>
                          </div>

                          {/* Upfront Fee */}
                          <div>
                            <div className="flex justify-between text-xs mb-1">
                              <label htmlFor="club-upfront-input" className="text-slate-700 font-medium">
                                Pagamento à Vista (R$)
                              </label>
                              <span className="font-mono font-bold text-emerald-700 tabular-nums">
                                {formatMoney(clubOffer.upfrontFee)}
                              </span>
                            </div>
                            <input
                              id="club-upfront-input"
                              type="range"
                              min={0}
                              max={maxFeeSlider}
                              step={50_000}
                              value={clubOffer.upfrontFee}
                              onChange={(e) =>
                                setClubOffer((prev) => ({
                                  ...prev,
                                  upfrontFee: Number(e.target.value),
                                }))
                              }
                              className="w-full accent-emerald-500"
                            />
                          </div>

                          {/* Installments */}
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                            <div className="sm:col-span-2">
                              <div className="flex justify-between text-xs mb-1">
                                <label
                                  htmlFor="club-installments-input"
                                  className="text-slate-700 font-medium"
                                >
                                  Parcelas Futuras (Total)
                                </label>
                                <span className="font-mono font-bold text-sky-700 tabular-nums">
                                  {formatMoney(clubOffer.installmentsTotal)}
                                </span>
                              </div>
                              <input
                                id="club-installments-input"
                                type="range"
                                min={0}
                                max={Math.max(1_000_000, Math.round(player.marketValue * 1.3))}
                                step={50_000}
                                value={clubOffer.installmentsTotal}
                                onChange={(e) =>
                                  setClubOffer((prev) => ({
                                    ...prev,
                                    installmentsTotal: Number(e.target.value),
                                  }))
                                }
                                className="w-full accent-sky-500"
                              />
                            </div>
                            <div>
                              <label
                                htmlFor="club-inst-seasons"
                                className="block text-[11px] text-slate-500 mb-1"
                              >
                                Prazo
                              </label>
                              <select
                                id="club-inst-seasons"
                                value={clubOffer.installmentSeasons}
                                onChange={(e) =>
                                  setClubOffer((prev) => ({
                                    ...prev,
                                    installmentSeasons: Number(e.target.value) as 1 | 2 | 3,
                                  }))
                                }
                                className="w-full bg-white border border-[#E2E8E5] rounded-lg px-2.5 py-1.5 text-xs text-slate-900"
                              >
                                <option value={1}>1 temporada</option>
                                <option value={2}>2 temporadas</option>
                                <option value={3}>3 temporadas</option>
                              </select>
                            </div>
                          </div>

                          {/* Club Add-ons & Sell-on % */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <div className="flex justify-between text-xs mb-1">
                                <label htmlFor="club-addons-input" className="text-slate-700 font-medium">
                                  Bônus por Metas (18 jogos)
                                </label>
                                <span className="font-mono text-amber-700 font-semibold tabular-nums">
                                  {formatMoney(clubOffer.performanceAddOns)}
                                </span>
                              </div>
                              <input
                                id="club-addons-input"
                                type="range"
                                min={0}
                                max={Math.max(500_000, Math.round(player.marketValue * 0.45))}
                                step={25_000}
                                value={clubOffer.performanceAddOns}
                                onChange={(e) =>
                                  setClubOffer((prev) => ({
                                    ...prev,
                                    performanceAddOns: Number(e.target.value),
                                  }))
                                }
                                className="w-full accent-amber-500"
                              />
                            </div>

                            <div>
                              <div className="flex justify-between text-xs mb-1">
                                <label htmlFor="club-sellon-input" className="text-slate-700 font-medium">
                                  % de Futura Venda
                                </label>
                                <span className="font-mono text-slate-900 font-semibold tabular-nums">
                                  {clubOffer.sellOnPct}%
                                </span>
                              </div>
                              <input
                                id="club-sellon-input"
                                type="range"
                                min={0}
                                max={30}
                                step={5}
                                value={clubOffer.sellOnPct}
                                onChange={(e) =>
                                  setClubOffer((prev) => ({
                                    ...prev,
                                    sellOnPct: Number(e.target.value),
                                  }))
                                }
                                className="w-full accent-emerald-500"
                              />
                            </div>
                          </div>

                          {/* Optional Player Swap */}
                          <div>
                            <label
                              htmlFor="club-swap-select"
                              className="block text-xs text-slate-700 font-medium mb-1"
                            >
                              Incluir Jogador na Negociação (Opcional)
                            </label>
                            <select
                              id="club-swap-select"
                              value={clubOffer.includedPlayerId || ''}
                              onChange={(e) =>
                                setClubOffer((prev) => ({
                                  ...prev,
                                  includedPlayerId: e.target.value || null,
                                }))
                              }
                              className="w-full bg-white border border-[#E2E8E5] rounded-lg px-3 py-2 text-xs text-slate-900"
                            >
                              <option value="">Nenhum jogador envolvido</option>
                              {eligibleSwaps.map((sp) => (
                                <option key={sp.id} value={sp.id}>
                                  {sp.name} ({sp.position} · {sp.age}a · {formatMoney(sp.marketValue)})
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        {formError && (
                          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-start gap-2">
                            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-700" />
                            <span>{formError}</span>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              onCancelNegotiation(player.id);
                              onClose();
                            }}
                            className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#EDF2EF] hover:bg-rose-50 border border-[#E2E8E5] text-slate-700 hover:text-rose-700 cursor-pointer"
                          >
                            Encerrar Conversa
                          </button>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={onClose}
                              className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#EDF2EF] hover:bg-[#E2E8E5] text-slate-800 cursor-pointer"
                            >
                              Pausar
                            </button>
                            <button
                              type="submit"
                              className="px-5 py-2 text-xs font-semibold rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white cursor-pointer"
                            >
                              Enviar Proposta ao Clube
                            </button>
                          </div>
                        </div>
                      </form>
                    ) : (
                      /* STAGE 2: PERSONAL CONTRACT NEGOTIATION (PLAYER & AGENT) */
                      <form onSubmit={handlePersonalOfferSubmit} className="space-y-4">
                        <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-4 space-y-4">
                          <div className="flex items-center justify-between border-b border-[#E2E8E5] pb-2.5">
                            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 min-w-0">
                              <Briefcase className="w-4 h-4 text-emerald-700 shrink-0" />
                              <span className="truncate">Proposta Contratual · {player.name}</span>
                            </h3>
                            <span className="text-[11px] font-mono text-slate-500 whitespace-nowrap shrink-0">
                              {isFreeAgent ? 'Passe Livre' : 'Clubes acordados'}
                            </span>
                          </div>

                          {/* Weekly Wage & Years */}
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                            <div className="sm:col-span-2">
                              <div className="flex justify-between text-xs mb-1">
                                <label
                                  htmlFor="personal-wage-input"
                                  className="text-slate-700 font-medium"
                                >
                                  Salário Semanal Recorrente
                                </label>
                                <span className="font-mono font-bold text-emerald-700 tabular-nums">
                                  {formatMoney(personalOffer.weeklyWage, false)}/sem
                                </span>
                              </div>
                              <input
                                id="personal-wage-input"
                                type="range"
                                min={2_000}
                                max={maxWageSlider}
                                step={1_000}
                                value={personalOffer.weeklyWage}
                                onChange={(e) =>
                                  setPersonalOffer((prev) => ({
                                    ...prev,
                                    weeklyWage: Number(e.target.value),
                                  }))
                                }
                                className="w-full accent-emerald-500"
                              />
                            </div>
                            <div>
                              <label
                                htmlFor="personal-years-select"
                                className="block text-[11px] text-slate-500 mb-1"
                              >
                                Duração
                              </label>
                              <select
                                id="personal-years-select"
                                value={personalOffer.contractYears}
                                onChange={(e) =>
                                  setPersonalOffer((prev) => ({
                                    ...prev,
                                    contractYears: Number(e.target.value),
                                  }))
                                }
                                className="w-full bg-white border border-[#E2E8E5] rounded-lg px-2.5 py-1.5 text-xs text-slate-900"
                              >
                                {[1, 2, 3, 4, 5].map((y) => (
                                  <option key={y} value={y}>
                                    {y} {y === 1 ? 'temporada' : 'temporadas'}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>

                          {/* Luvas (Signing Bonus) & Agent Commission */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <div className="flex justify-between text-xs mb-1">
                                <label
                                  htmlFor="personal-luvas-input"
                                  className="text-slate-700 font-medium"
                                >
                                  Luvas (Pagamento Único)
                                </label>
                                <span className="font-mono font-bold text-amber-700 tabular-nums">
                                  {formatMoney(personalOffer.signingBonus)}
                                </span>
                              </div>
                              <input
                                id="personal-luvas-input"
                                type="range"
                                min={0}
                                max={maxLuvasSlider}
                                step={10_000}
                                value={personalOffer.signingBonus}
                                onChange={(e) =>
                                  setPersonalOffer((prev) => ({
                                    ...prev,
                                    signingBonus: Number(e.target.value),
                                  }))
                                }
                                className="w-full accent-amber-500"
                              />
                              <div className="text-[10px] text-slate-500 mt-0.5">
                                Pago na assinatura; não entra na folha salarial semanal.
                              </div>
                            </div>

                            <div>
                              <div className="flex justify-between text-xs mb-1">
                                <label
                                  htmlFor="personal-commission-input"
                                  className="text-slate-700 font-medium"
                                >
                                  Comissão do Agente
                                </label>
                                <span className="font-mono font-bold text-sky-700 tabular-nums">
                                  {formatMoney(personalOffer.agentCommission)}
                                </span>
                              </div>
                              <input
                                id="personal-commission-input"
                                type="range"
                                min={0}
                                max={maxCommSlider}
                                step={5_000}
                                value={personalOffer.agentCommission}
                                onChange={(e) =>
                                  setPersonalOffer((prev) => ({
                                    ...prev,
                                    agentCommission: Number(e.target.value),
                                  }))
                                }
                                className="w-full accent-sky-500"
                              />
                              <div className="text-[10px] text-slate-500 mt-0.5">
                                {agent.agencyName} · descontado no ato da assinatura.
                              </div>
                            </div>
                          </div>

                          {/* Promised Squad Role & Importance */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label
                                htmlFor="personal-role-select"
                                className="block text-xs text-slate-700 font-medium mb-1"
                              >
                                Função Prometida no Elenco
                              </label>
                              <select
                                id="personal-role-select"
                                value={personalOffer.promisedRole}
                                onChange={(e) => {
                                  const nextRole = e.target.value as PromisedSquadRole;
                                  setPersonalOffer((prev) => ({
                                    ...prev,
                                    promisedRole: nextRole,
                                    squadImportance: PROMISED_ROLE_META[nextRole].importance,
                                  }));
                                }}
                                className="w-full bg-white border border-[#E2E8E5] rounded-lg px-3 py-2 text-xs text-slate-900"
                              >
                                {PROMISED_ROLE_ORDER.map((r) => (
                                  <option key={r} value={r}>
                                    {PROMISED_ROLE_META[r].label}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className="bg-white border border-[#E2E8E5] rounded-lg px-3 py-2">
                              <div className="text-[10px] uppercase tracking-wider text-slate-500">
                                Importância no Elenco
                              </div>
                              <div className="text-xs font-semibold text-emerald-700 mt-0.5">
                                {PROMISED_ROLE_META[personalOffer.promisedRole].importance}
                              </div>
                              <div className="text-[10px] text-slate-500 leading-snug mt-0.5">
                                {PROMISED_ROLE_META[personalOffer.promisedRole].description}
                              </div>
                            </div>
                          </div>

                          {/* Conditional Bonuses & Clauses Disclosure (keeps UI clean, not a spreadsheet) */}
                          <div className="border-t border-[#E2E8E5] pt-3">
                            <button
                              type="button"
                              onClick={() => setShowClausesSection((v) => !v)}
                              aria-expanded={showClausesSection}
                              className="w-full flex items-center justify-between text-xs font-semibold text-slate-800 hover:text-slate-900 cursor-pointer"
                            >
                              <span>
                                Bônus Condicionais & Cláusulas (
                                {formatMoney(
                                  personalOffer.appearanceBonus +
                                    personalOffer.goalAssistBonus +
                                    personalOffer.titleBonus +
                                    personalOffer.performanceBonus,
                                )}{' '}
                                em metas)
                              </span>
                              {showClausesSection ? (
                                <ChevronUp className="w-4 h-4 text-slate-500" />
                              ) : (
                                <ChevronDown className="w-4 h-4 text-slate-500" />
                              )}
                            </button>

                            {showClausesSection && (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3 pt-3 border-t border-[#E2E8E5]">
                                <div>
                                  <div className="flex justify-between text-[11px] mb-1">
                                    <label htmlFor="bonus-app-input" className="text-slate-700">
                                      Bônus por Jogos (15 partidas)
                                    </label>
                                    <span className="font-mono text-slate-900">
                                      {formatMoney(personalOffer.appearanceBonus)}
                                    </span>
                                  </div>
                                  <input
                                    id="bonus-app-input"
                                    type="range"
                                    min={0}
                                    max={Math.max(250_000, personalOffer.weeklyWage * 8)}
                                    step={10_000}
                                    value={personalOffer.appearanceBonus}
                                    onChange={(e) =>
                                      setPersonalOffer((prev) => ({
                                        ...prev,
                                        appearanceBonus: Number(e.target.value),
                                      }))
                                    }
                                    className="w-full accent-emerald-500"
                                  />
                                </div>

                                <div>
                                  <div className="flex justify-between text-[11px] mb-1">
                                    <label htmlFor="bonus-ga-input" className="text-slate-700">
                                      Bônus Gols & Assistências
                                    </label>
                                    <span className="font-mono text-slate-900">
                                      {formatMoney(personalOffer.goalAssistBonus)}
                                    </span>
                                  </div>
                                  <input
                                    id="bonus-ga-input"
                                    type="range"
                                    min={0}
                                    max={Math.max(250_000, personalOffer.weeklyWage * 8)}
                                    step={10_000}
                                    value={personalOffer.goalAssistBonus}
                                    onChange={(e) =>
                                      setPersonalOffer((prev) => ({
                                        ...prev,
                                        goalAssistBonus: Number(e.target.value),
                                      }))
                                    }
                                    className="w-full accent-emerald-500"
                                  />
                                </div>

                                <div>
                                  <div className="flex justify-between text-[11px] mb-1">
                                    <label htmlFor="bonus-title-input" className="text-slate-700">
                                      Bônus por Títulos Coletivos
                                    </label>
                                    <span className="font-mono text-slate-900">
                                      {formatMoney(personalOffer.titleBonus)}
                                    </span>
                                  </div>
                                  <input
                                    id="bonus-title-input"
                                    type="range"
                                    min={0}
                                    max={Math.max(400_000, personalOffer.weeklyWage * 10)}
                                    step={15_000}
                                    value={personalOffer.titleBonus}
                                    onChange={(e) =>
                                      setPersonalOffer((prev) => ({
                                        ...prev,
                                        titleBonus: Number(e.target.value),
                                      }))
                                    }
                                    className="w-full accent-emerald-500"
                                  />
                                </div>

                                <div>
                                  <div className="flex justify-between text-[11px] mb-1">
                                    <label htmlFor="bonus-perf-input" className="text-slate-700">
                                      Bônus Desempenho (Nota ≥ 7,2)
                                    </label>
                                    <span className="font-mono text-slate-900">
                                      {formatMoney(personalOffer.performanceBonus)}
                                    </span>
                                  </div>
                                  <input
                                    id="bonus-perf-input"
                                    type="range"
                                    min={0}
                                    max={Math.max(250_000, personalOffer.weeklyWage * 8)}
                                    step={10_000}
                                    value={personalOffer.performanceBonus}
                                    onChange={(e) =>
                                      setPersonalOffer((prev) => ({
                                        ...prev,
                                        performanceBonus: Number(e.target.value),
                                      }))
                                    }
                                    className="w-full accent-emerald-500"
                                  />
                                </div>

                                <div>
                                  <label
                                    htmlFor="clause-release-select"
                                    className="block text-[11px] text-slate-700 mb-1"
                                  >
                                    Multa Rescisória
                                  </label>
                                  <select
                                    id="clause-release-select"
                                    value={personalOffer.releaseClause}
                                    onChange={(e) =>
                                      setPersonalOffer((prev) => ({
                                        ...prev,
                                        releaseClause: Number(e.target.value),
                                      }))
                                    }
                                    className="w-full bg-white border border-[#E2E8E5] rounded-lg px-2.5 py-1.5 text-xs text-slate-900"
                                  >
                                    <option value={0}>Sem multa fixada</option>
                                    <option value={Math.round(player.marketValue * 1.6)}>
                                      {formatMoney(Math.round(player.marketValue * 1.6))} (1,6x)
                                    </option>
                                    <option value={Math.round(player.marketValue * 2.2)}>
                                      {formatMoney(Math.round(player.marketValue * 2.2))} (2,2x)
                                    </option>
                                  </select>
                                </div>

                                <div>
                                  <label
                                    htmlFor="clause-promo-select"
                                    className="block text-[11px] text-slate-700 mb-1"
                                  >
                                    Reajuste Salarial por Acesso
                                  </label>
                                  <select
                                    id="clause-promo-select"
                                    value={personalOffer.promotionWageRisePct}
                                    onChange={(e) =>
                                      setPersonalOffer((prev) => ({
                                        ...prev,
                                        promotionWageRisePct: Number(e.target.value),
                                      }))
                                    }
                                    className="w-full bg-white border border-[#E2E8E5] rounded-lg px-2.5 py-1.5 text-xs text-slate-900"
                                  >
                                    <option value={0}>Sem cláusula de acesso</option>
                                    <option value={10}>+10% em caso de acesso</option>
                                    <option value={15}>+15% em caso de acesso</option>
                                  </select>
                                </div>
                              </div>
                            )}
                          </div>
                        </div>

                        {formError && (
                          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-start gap-2">
                            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-700" />
                            <span>{formError}</span>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              onCancelNegotiation(player.id);
                              onClose();
                            }}
                            className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#EDF2EF] hover:bg-rose-50 border border-[#E2E8E5] text-slate-700 hover:text-rose-700 cursor-pointer"
                          >
                            Encerrar Conversa
                          </button>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={onClose}
                              className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#EDF2EF] hover:bg-[#E2E8E5] text-slate-800 cursor-pointer"
                            >
                              Pausar
                            </button>
                            <button
                              type="submit"
                              className="px-5 py-2 text-xs font-semibold rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white cursor-pointer"
                            >
                              Enviar Proposta Contratual
                            </button>
                          </div>
                        </div>
                      </form>
                    )}
                  </div>

                  {/* RIGHT COLUMN: REACTIONS, COUNTEROFFER & TOTAL FINANCIAL COMMITMENT */}
                  <div className="lg:col-span-5 space-y-4">
                    {/* Reactions Card */}
                    <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-4 space-y-3 text-xs">
                      <h3 className="font-semibold text-slate-900">Reação na Mesa</h3>
                      {effectiveStage === 'clube' && sellingClub ? (
                        <div className="space-y-1">
                          <div className="text-[11px] text-slate-500 font-semibold">
                            {sellingClub.name}
                          </div>
                          <p className="text-slate-800 leading-relaxed">
                            {session?.clubReaction ||
                              `${sellingClub.name} aguarda sua proposta inicial pelos direitos de ${player.name}.`}
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          <div className="bg-white border border-[#E2E8E5] rounded-lg p-2.5 space-y-1">
                            <div className="text-[10px] uppercase tracking-wider text-emerald-700 font-semibold">
                              Jogador · {player.name}
                            </div>
                            <p className="text-slate-800 leading-relaxed">
                              {session?.playerReaction ||
                                `${player.name} avalia projeto esportivo, função prometida e salário.`}
                            </p>
                          </div>
                          <div className="bg-white border border-[#E2E8E5] rounded-lg p-2.5 space-y-1">
                            <div className="text-[10px] uppercase tracking-wider text-sky-700 font-semibold">
                              Empresário · {agent.name} ({agent.agencyName})
                            </div>
                            <p className="text-slate-800 leading-relaxed">
                              {session?.agentReaction ||
                                `${agent.name} analisa luvas, comissão e segurança contratual do atleta.`}
                            </p>
                          </div>
                        </div>
                      )}

                      {/* Counteroffer Box */}
                      {effectiveStage === 'clube' && session?.clubCounterOffer && (
                        <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-2">
                          <div className="text-[11px] font-bold text-amber-700">
                            Contraproposta Recebida ({sellingClub?.shortName})
                          </div>
                          <div className="font-mono tabular-nums text-[11px] text-amber-700 space-y-0.5">
                            <div>À vista: {formatMoney(session.clubCounterOffer.upfrontFee)}</div>
                            {session.clubCounterOffer.installmentsTotal > 0 && (
                              <div>
                                Parcelas: {formatMoney(session.clubCounterOffer.installmentsTotal)}{' '}
                                ({session.clubCounterOffer.installmentSeasons} temp.)
                              </div>
                            )}
                            {session.clubCounterOffer.performanceAddOns > 0 && (
                              <div>
                                Metas: {formatMoney(session.clubCounterOffer.performanceAddOns)}
                              </div>
                            )}
                            {session.clubCounterOffer.sellOnPct > 0 && (
                              <div>Futura venda: {session.clubCounterOffer.sellOnPct}%</div>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={handleApplyClubCounter}
                            className="w-full py-1.5 rounded-md bg-amber-600/30 hover:bg-amber-600/45 border border-amber-400/40 text-amber-700 font-semibold cursor-pointer"
                          >
                            Aplicar Contraproposta
                          </button>
                        </div>
                      )}

                      {effectiveStage === 'pessoal' && session?.personalCounterOffer && (
                        <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-2">
                          <div className="text-[11px] font-bold text-amber-700">
                            Contraproposta de Jogador & Agente
                          </div>
                          <div className="font-mono tabular-nums text-[11px] text-amber-700 space-y-0.5">
                            <div>
                              Salário:{' '}
                              {formatMoney(session.personalCounterOffer.weeklyWage, false)}/sem ·{' '}
                              {session.personalCounterOffer.contractYears}a
                            </div>
                            <div>
                              Luvas: {formatMoney(session.personalCounterOffer.signingBonus)} ·
                              Comissão: {formatMoney(session.personalCounterOffer.agentCommission)}
                            </div>
                            <div className="font-sans">
                              Função:{' '}
                              <strong>
                                {PROMISED_ROLE_META[session.personalCounterOffer.promisedRole].label}
                              </strong>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={handleApplyPersonalCounter}
                            className="w-full py-1.5 rounded-md bg-amber-600/30 hover:bg-amber-600/45 border border-amber-400/40 text-amber-700 font-semibold cursor-pointer"
                          >
                            Aplicar Contraproposta
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Financial Commitment Breakdown */}
                    <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-4 space-y-2.5 text-xs">
                      <h3 className="font-semibold text-slate-900">Compromisso Financeiro Total</h3>
                      <div className="space-y-1.5 font-mono tabular-nums text-[11px]">
                        {!isFreeAgent && (
                          <>
                            <div className="flex justify-between">
                              <span className="font-sans text-slate-500">Transferência à vista</span>
                              <span className="text-slate-900">
                                {formatMoney(commitment.upfrontTransferFee)}
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="font-sans text-slate-500">
                                Parcelas futuras ({commitment.installmentSeasons}a)
                              </span>
                              <span className="text-sky-700">
                                {formatMoney(commitment.futureInstallmentsTotal)}
                              </span>
                            </div>
                          </>
                        )}
                        {effectiveStage !== 'clube' && (
                          <>
                            <div className="flex justify-between">
                              <span className="font-sans text-slate-500">Luvas (único)</span>
                              <span className="text-amber-700">
                                {formatMoney(commitment.signingBonus)}
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="font-sans text-slate-500">Comissão agente</span>
                              <span className="text-sky-700">
                                {formatMoney(commitment.agentCommission)}
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="font-sans text-slate-500">
                                Salários ({commitment.contractYears}a ·{' '}
                                {formatMoney(commitment.weeklyWage, false)}/sem)
                              </span>
                              <span className="text-slate-900">
                                {formatMoney(commitment.totalGuaranteedWages)}
                              </span>
                            </div>
                          </>
                        )}
                        <div className="flex justify-between">
                          <span className="font-sans text-slate-500">Bônus condicionais (máx.)</span>
                          <span className="text-slate-700">
                            {formatMoney(commitment.conditionalBonusesMax)}
                          </span>
                        </div>
                        {commitment.includedPlayerName && (
                          <div className="flex justify-between">
                            <span className="font-sans text-slate-500">Jogador envolvido</span>
                            <span className="font-sans text-emerald-700 font-semibold">
                              {commitment.includedPlayerName}
                            </span>
                          </div>
                        )}
                        <div className="border-t border-[#E2E8E5] pt-2 mt-2 flex justify-between text-xs font-bold">
                          <span className="font-sans text-slate-800">Desembolso Imediato</span>
                          <span className="text-emerald-700">
                            {formatMoney(commitment.totalImmediateCashOut)}
                          </span>
                        </div>
                        <div className="flex justify-between text-[11px]">
                          <span className="font-sans text-slate-500">Compromisso Garantido</span>
                          <span className="text-slate-900 font-semibold">
                            {formatMoney(commitment.totalGuaranteedCommitment)}
                          </span>
                        </div>
                      </div>

                      {solidarityPreview.totalCompensation > 0 && solidarityPreview.shares.length > 0 && (
                        <div className="bg-[#E9F7F0] border border-emerald-200 rounded-lg p-2.5 text-[11px] space-y-1 mt-2">
                          <div className="flex items-center justify-between text-emerald-700 font-semibold">
                            <span className="flex items-center gap-1">
                              <Landmark className="w-3 h-3" />
                              Solidariedade ({solidarityPreview.isInternational ? 'Int.' : 'Nac.'})
                            </span>
                            <span className="font-mono">
                              {formatMoney(solidarityPreview.totalCompensation)}
                            </span>
                          </div>
                          <div className="text-slate-500 text-[10px]">
                            Inclusa na taxa à vista (sem custo extra ao comprador).
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* ETAPA 3: SISTEMA COMPLETO DE EMPRÉSTIMOS (Simples, Opção de Compra, Obrigação de Compra) */
            <form onSubmit={handleSubmitLoan} className="p-5 sm:p-6">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Left Column: Loan Modality & Terms */}
                <div className="lg:col-span-7 space-y-4">
                  {/* Modality Selector */}
                  <div>
                    <div className="text-xs font-semibold text-slate-700 mb-2">
                      Modalidade de Empréstimo
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {(['simples', 'opcao_compra', 'obrigacao_compra'] as LoanType[]).map((t) => {
                        const active = loanTerms.type === t;
                        return (
                          <button
                            key={t}
                            type="button"
                            onClick={() => handleChangeLoanType(t)}
                            className={`px-3 py-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                              active
                                ? 'bg-sky-50 border-sky-400 text-slate-900'
                                : 'bg-[#F4F7F5] border-[#E2E8E5] text-slate-700 hover:border-[#CBD5D0]'
                            }`}
                          >
                            <div className="text-xs font-bold leading-tight">
                              {LOAN_TYPE_LABELS[t]}
                            </div>
                            <div className="text-[10px] text-slate-500 mt-0.5">
                              {t === 'simples'
                                ? 'Retorno automático ao fim'
                                : t === 'opcao_compra'
                                  ? 'Direito não obrigatório'
                                  : 'Compra vinculada a meta'}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Destination Club (when loaning OUT) */}
                  {canLoanOut && (
                    <div>
                      <label
                        htmlFor="loan-dest-select"
                        className="block text-xs text-slate-700 font-medium mb-1.5"
                      >
                        Clube Interessado / Destino
                      </label>
                      {eligibleDestinations.length === 0 ? (
                        <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-700">
                          Nenhum clube elegível disponível no momento (verifique se o elenco principal mantém ao menos 15 atletas e 2 goleiros).
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          <select
                            id="loan-dest-select"
                            value={selectedDestClubId}
                            onChange={(e) => {
                              const nextId = e.target.value;
                              setSelectedDestClubId(nextId);
                              const chosen = eligibleDestinations.find((d) => d.club.id === nextId);
                              if (chosen) {
                                setLoanTerms((prev) => ({
                                  ...prev,
                                  wageSharePct: chosen.suggestedWageSharePct,
                                }));
                              }
                              setLoanFeedback(null);
                            }}
                            className="w-full bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg px-3 py-2 text-xs text-slate-900"
                          >
                            {eligibleDestinations.map((d) => (
                              <option key={d.club.id} value={d.club.id}>
                                {d.club.name} (Rep {d.club.reputation}) — {d.interestReason}
                              </option>
                            ))}
                          </select>
                          {selectedDestination && (
                            <div className="text-[11px] text-slate-500">
                              Motivo: <span className="text-sky-700">{selectedDestination.interestReason}</span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Duration & Loan Fee */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="loan-duration-select"
                        className="block text-xs text-slate-700 font-medium mb-1.5"
                      >
                        Duração do Empréstimo
                      </label>
                      <select
                        id="loan-duration-select"
                        value={loanTerms.durationSeasons}
                        onChange={(e) => {
                          setLoanTerms((prev) => ({
                            ...prev,
                            durationSeasons: Number(e.target.value) as 1 | 2,
                          }));
                          setLoanFeedback(null);
                        }}
                        className="w-full bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg px-3 py-2 text-xs text-slate-900"
                      >
                        <option value={1}>1 temporada (até fim da T{currentSeason})</option>
                        {maxDuration >= 2 && (
                          <option value={2}>2 temporadas (até fim da T{currentSeason + 1})</option>
                        )}
                      </select>
                      <div className="text-[10px] text-slate-500 mt-1">
                        Vínculo atual do atleta: {player.contractYears} temporada(s) restante(s)
                      </div>
                    </div>

                    <div>
                      <div className="flex justify-between text-xs mb-1.5">
                        <label htmlFor="loan-fee-input" className="text-slate-700 font-medium">
                          Taxa de Empréstimo
                        </label>
                        <span className="font-mono font-bold text-emerald-700 tabular-nums">
                          {loanTerms.loanFee > 0 ? formatMoney(loanTerms.loanFee) : 'Sem taxa'}
                        </span>
                      </div>
                      <input
                        id="loan-fee-input"
                        type="range"
                        min={0}
                        max={maxLoanFeeSlider}
                        step={25_000}
                        value={loanTerms.loanFee}
                        onChange={(e) => {
                          setLoanTerms((prev) => ({ ...prev, loanFee: Number(e.target.value) }));
                          setLoanFeedback(null);
                        }}
                        className="w-full accent-emerald-500 mt-1"
                      />
                      <div className="flex justify-between text-[10px] text-slate-500 font-mono mt-0.5">
                        <span>R$ 0</span>
                        <span>{formatMoney(maxLoanFeeSlider)}</span>
                      </div>
                    </div>
                  </div>

                  {/* Wage Split Slider */}
                  <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-lg p-3.5 space-y-2">
                    <div className="flex justify-between text-xs">
                      <label htmlFor="loan-wage-share-input" className="text-slate-700 font-medium">
                        Divisão Salarial (Clube Destino)
                      </label>
                      <span className="font-mono font-bold text-sky-700 tabular-nums">
                        {Math.round(loanTerms.wageSharePct * 100)}% ({formatMoney(weeklyCoveredAmount, false)}/sem)
                      </span>
                    </div>
                    <input
                      id="loan-wage-share-input"
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={Math.round(loanTerms.wageSharePct * 100)}
                      onChange={(e) => {
                        setLoanTerms((prev) => ({
                          ...prev,
                          wageSharePct: Number(e.target.value) / 100,
                        }));
                        setLoanFeedback(null);
                      }}
                      className="w-full accent-sky-500"
                    />
                    <div className="flex justify-between text-[11px] text-slate-500 font-mono tabular-nums">
                      <span>
                        {canLoanOut ? buyingClub.shortName : effectiveSellingClub?.shortName}:{' '}
                        {Math.round((1 - loanTerms.wageSharePct) * 100)}% ({formatMoney(weeklyOriginResidual, false)}/sem)
                      </span>
                      <span>
                        {canLoanOut ? selectedDestination?.club.shortName || 'Destino' : buyingClub.shortName}:{' '}
                        {Math.round(loanTerms.wageSharePct * 100)}% ({formatMoney(weeklyCoveredAmount, false)}/sem)
                      </span>
                    </div>
                  </div>

                  {/* Buy Option / Buy Obligation Clause Controls */}
                  {loanTerms.type !== 'simples' && (
                    <div className="bg-[#F4F7F5] border border-sky-200 rounded-lg p-4 space-y-3.5">
                      <div className="text-xs font-bold text-sky-700">
                        {loanTerms.type === 'opcao_compra'
                          ? 'Condições da Opção de Compra'
                          : 'Condições da Obrigação de Compra'}
                      </div>

                      <div>
                        <div className="flex justify-between text-xs mb-1">
                          <label htmlFor="loan-buy-fee-input" className="text-slate-700 font-medium">
                            Valor de Compra Acordado
                          </label>
                          <span className="font-mono font-bold text-slate-900 tabular-nums">
                            {formatMoney(loanTerms.buyFee ?? 0)}
                          </span>
                        </div>
                        <input
                          id="loan-buy-fee-input"
                          type="range"
                          min={50_000}
                          max={maxBuyFeeSlider}
                          step={50_000}
                          value={Math.max(50_000, loanTerms.buyFee ?? 50_000)}
                          onChange={(e) => {
                            setLoanTerms((prev) => ({ ...prev, buyFee: Number(e.target.value) }));
                            setLoanFeedback(null);
                          }}
                          className="w-full accent-sky-500"
                        />
                        <div className="flex justify-between text-[10px] text-slate-500 font-mono">
                          <span>Valor de mercado: {formatMoney(player.marketValue)}</span>
                          <span>Máx: {formatMoney(maxBuyFeeSlider)}</span>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="loan-buy-installments"
                            className="block text-[11px] text-slate-500 mb-1"
                          >
                            Pagamento na Conversão
                          </label>
                          <select
                            id="loan-buy-installments"
                            value={loanTerms.buyInstallmentSeasons ?? 1}
                            onChange={(e) => {
                              setLoanTerms((prev) => ({
                                ...prev,
                                buyInstallmentSeasons: Number(e.target.value) as 1 | 2 | 3,
                              }));
                              setLoanFeedback(null);
                            }}
                            className="w-full bg-white border border-[#E2E8E5] rounded-lg px-2.5 py-2 text-xs text-slate-900"
                          >
                            <option value={1}>À vista (1x)</option>
                            <option value={2}>Parcelado em 2 temporadas</option>
                            <option value={3}>Parcelado em 3 temporadas</option>
                          </select>
                        </div>

                        <div>
                          <label
                            htmlFor="loan-sellon-select"
                            className="block text-[11px] text-slate-500 mb-1"
                          >
                            Percentual de Futura Venda
                          </label>
                          <select
                            id="loan-sellon-select"
                            value={loanTerms.sellOnPct ?? 0}
                            onChange={(e) => {
                              setLoanTerms((prev) => ({
                                ...prev,
                                sellOnPct: Number(e.target.value),
                              }));
                              setLoanFeedback(null);
                            }}
                            className="w-full bg-white border border-[#E2E8E5] rounded-lg px-2.5 py-2 text-xs text-slate-900"
                          >
                            <option value={0}>Sem cláusula (0%)</option>
                            <option value={5}>5% de futura venda</option>
                            <option value={10}>10% de futura venda</option>
                            <option value={15}>15% de futura venda</option>
                            <option value={20}>20% de futura venda</option>
                          </select>
                        </div>
                      </div>

                      {loanTerms.type === 'opcao_compra' && (
                        <div>
                          <label
                            htmlFor="loan-option-deadline"
                            className="block text-[11px] text-slate-500 mb-1"
                          >
                            Prazo Limite para Exercer a Opção (Temp. {currentSeason + loanTerms.durationSeasons - 1})
                          </label>
                          <select
                            id="loan-option-deadline"
                            value={loanTerms.optionDeadlineRound ?? Math.max(1, state.totalRounds - 2)}
                            onChange={(e) => {
                              setLoanTerms((prev) => ({
                                ...prev,
                                optionDeadlineRound: Number(e.target.value),
                              }));
                              setLoanFeedback(null);
                            }}
                            className="w-full bg-white border border-[#E2E8E5] rounded-lg px-2.5 py-2 text-xs text-slate-900"
                          >
                            <option value={24}>Até a Rodada 24</option>
                            <option value={28}>Até a Rodada 28</option>
                            <option value={30}>Até a Rodada 30</option>
                            <option value={state.totalRounds}>
                              Até a Rodada {state.totalRounds} (fim da temporada)
                            </option>
                          </select>
                        </div>
                      )}

                      {loanTerms.type === 'obrigacao_compra' && (
                        <div className="space-y-2.5">
                          <div>
                            <label
                              htmlFor="loan-obligation-type"
                              className="block text-[11px] text-slate-500 mb-1"
                            >
                              Condição de Ativação da Obrigação
                            </label>
                            <select
                              id="loan-obligation-type"
                              value={loanTerms.obligationConditionType || 'jogos'}
                              onChange={(e) => {
                                const condType = e.target.value as LoanObligationConditionType;
                                const defaultTarget =
                                  condType === 'jogos'
                                    ? 12
                                    : condType === 'participacao_pct'
                                      ? 55
                                      : 1;
                                setLoanTerms((prev) => ({
                                  ...prev,
                                  obligationConditionType: condType,
                                  obligationTargetValue: defaultTarget,
                                }));
                                setLoanFeedback(null);
                              }}
                              className="w-full bg-white border border-[#E2E8E5] rounded-lg px-2.5 py-2 text-xs text-slate-900"
                            >
                              {(Object.keys(OBLIGATION_CONDITION_LABELS) as LoanObligationConditionType[]).map(
                                (key) => (
                                  <option key={key} value={key}>
                                    {OBLIGATION_CONDITION_LABELS[key]}
                                  </option>
                                ),
                              )}
                            </select>
                          </div>

                          {(loanTerms.obligationConditionType || 'jogos') === 'jogos' && (
                            <div>
                              <div className="flex justify-between text-[11px] mb-1">
                                <span className="text-slate-700">Mínimo de partidas disputadas</span>
                                <span className="font-mono font-bold text-amber-700">
                                  {loanTerms.obligationTargetValue ?? 12} jogos
                                </span>
                              </div>
                              <input
                                type="range"
                                min={6}
                                max={24}
                                step={2}
                                value={loanTerms.obligationTargetValue ?? 12}
                                onChange={(e) => {
                                  setLoanTerms((prev) => ({
                                    ...prev,
                                    obligationConditionType: 'jogos',
                                    obligationTargetValue: Number(e.target.value),
                                  }));
                                  setLoanFeedback(null);
                                }}
                                className="w-full accent-amber-500"
                              />
                            </div>
                          )}

                          {loanTerms.obligationConditionType === 'participacao_pct' && (
                            <div>
                              <div className="flex justify-between text-[11px] mb-1">
                                <span className="text-slate-700">Percentual mínimo de jogos do clube</span>
                                <span className="font-mono font-bold text-amber-700">
                                  {loanTerms.obligationTargetValue ?? 55}%
                                </span>
                              </div>
                              <input
                                type="range"
                                min={35}
                                max={80}
                                step={5}
                                value={loanTerms.obligationTargetValue ?? 55}
                                onChange={(e) => {
                                  setLoanTerms((prev) => ({
                                    ...prev,
                                    obligationConditionType: 'participacao_pct',
                                    obligationTargetValue: Number(e.target.value),
                                  }));
                                  setLoanFeedback(null);
                                }}
                                className="w-full accent-amber-500"
                              />
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Right Column: Relationship, Summary & Response */}
                <div className="lg:col-span-5 space-y-4">
                  {/* Club Relationship & Legal Ownership */}
                  <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-4 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">Relação entre Clubes</span>
                      <span
                        className={`font-semibold ${
                          loanPartnerRelStatus
                            ? relationTextTone(loanPartnerRelStatus.tone)
                            : 'text-slate-700'
                        }`}
                      >
                        {loanPartnerRelStatus?.label || 'Neutra'}
                      </span>
                    </div>
                    <div className="flex items-start gap-2 text-[11px] text-slate-700 pt-1 border-t border-[#E2E8E5]">
                      <ArrowLeftRight className="w-3.5 h-3.5 text-sky-700 shrink-0 mt-0.5" />
                      <span>
                        Direitos federativos permanecem com{' '}
                        <strong className="text-slate-900">
                          {canLoanOut ? buyingClub.shortName : effectiveSellingClub?.shortName}
                        </strong>{' '}
                        durante o empréstimo.
                      </span>
                    </div>
                  </div>

                  {/* Financial Impact Summary */}
                  <div className="bg-[#F4F7F5] border border-[#E2E8E5] rounded-xl p-4 space-y-2 text-xs">
                    <h3 className="font-semibold text-slate-900">Resumo Financeiro do Empréstimo</h3>
                    <div className="space-y-1.5 font-mono tabular-nums text-[11px]">
                      <div className="flex justify-between">
                        <span className="font-sans text-slate-500">
                          {canLoanOut ? 'Taxa recebida à vista' : 'Taxa paga à vista'}
                        </span>
                        <span className="text-emerald-700 font-semibold">
                          {loanTerms.loanFee > 0 ? formatMoney(loanTerms.loanFee) : 'R$ 0'}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="font-sans text-slate-500">
                          {canLoanOut ? 'Alívio semanal na folha' : 'Custo salarial semanal'}
                        </span>
                        <span className="text-sky-700">
                          {formatMoney(weeklyCoveredAmount, false)}/sem
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="font-sans text-slate-500">Encerramento previsto</span>
                        <span className="text-slate-900">
                          Fim da Temp. {currentSeason + loanTerms.durationSeasons - 1}
                        </span>
                      </div>
                      {loanTerms.type !== 'simples' && (
                        <>
                          <div className="border-t border-[#E2E8E5] pt-2 mt-1 flex justify-between">
                            <span className="font-sans text-slate-700">
                              {loanTerms.type === 'opcao_compra'
                                ? 'Opção de compra'
                                : 'Obrigação de compra'}
                            </span>
                            <span className="text-amber-700 font-bold">
                              {formatMoney(loanTerms.buyFee ?? 0)}
                              {(loanTerms.buyInstallmentSeasons ?? 1) > 1
                                ? ` (${loanTerms.buyInstallmentSeasons}x)`
                                : ''}
                            </span>
                          </div>
                          {(loanTerms.sellOnPct ?? 0) > 0 && (
                            <div className="flex justify-between">
                              <span className="font-sans text-slate-500">Cláusula de revenda</span>
                              <span className="text-slate-800">{loanTerms.sellOnPct}%</span>
                            </div>
                          )}
                          <p className="font-sans text-[10px] text-slate-500 pt-1 leading-relaxed">
                            O valor da compra não é contabilizado agora — só entra no financeiro se a opção for exercida ou a obrigação ativada.
                          </p>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Evaluation Response / Counter-proposal */}
                  {loanFeedback && (
                    <div
                      className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
                        loanFeedback.accepted
                          ? 'bg-[#E9F7F0] border-emerald-200 text-emerald-700'
                          : 'bg-amber-50 border-amber-200 text-amber-700'
                      }`}
                    >
                      {loanFeedback.accepted ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                      )}
                      <div className="space-y-2 flex-1">
                        <div>{loanFeedback.message}</div>
                        {loanFeedback.counterTerms && !loanFeedback.accepted && (
                          <button
                            type="button"
                            onClick={() => {
                              setLoanTerms(loanFeedback.counterTerms!);
                              setLoanFeedback(null);
                            }}
                            className="w-full py-1.5 rounded-md bg-amber-600/30 hover:bg-amber-600/45 border border-amber-400/40 text-amber-700 font-semibold cursor-pointer"
                          >
                            Aplicar Contraproposta
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Submit Actions */}
                  <div className="flex items-center justify-end gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={onClose}
                      className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#EDF2EF] hover:bg-[#E2E8E5] text-slate-800 cursor-pointer"
                    >
                      {loanFeedback?.accepted ? 'Concluir' : 'Cancelar'}
                    </button>
                    {!loanFeedback?.accepted && (
                      <button
                        type="submit"
                        disabled={canLoanOut && eligibleDestinations.length === 0}
                        className="px-5 py-2 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-45 disabled:cursor-not-allowed text-white cursor-pointer"
                      >
                        Enviar Proposta de Empréstimo
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
