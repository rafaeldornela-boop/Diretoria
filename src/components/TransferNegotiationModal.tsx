import React, { useMemo, useState } from 'react';
import { Club, EcosystemCompensationRules, GameState, Player } from '../types/game';
import {
  evaluateManualLoanOffer,
  getEligibleLoanDestinations,
  previewSolidarityDistribution,
} from '../engine/footballEcosystemEngine';
import { evaluateTransferOffer } from '../engine/seasonEngine';
import { formatMoney } from '../utils/format';
import { X, CheckCircle2, AlertTriangle, Landmark, ArrowLeftRight } from 'lucide-react';

interface TransferNegotiationModalProps {
  state?: GameState;
  player: Player;
  sellingClub: Club | null;
  buyingClub: Club;
  clubs?: Record<string, Club>;
  ecosystemRules?: EcosystemCompensationRules;
  initialMode?: 'transfer' | 'loan';
  loanDirection?: 'in' | 'out';
  onClose: () => void;
  onCompleteTransfer: (
    playerId: string,
    fee: number,
    wage: number,
    years: number,
  ) => void;
  onCompleteLoan?: (
    playerId: string,
    targetClubId: string,
    durationSeasons: 1 | 2,
    wageSharePct: number,
  ) => void;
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
  onCompleteTransfer,
  onCompleteLoan,
}) => {
  const canLoanOut =
    loanDirection === 'out' &&
    Boolean(state && onCompleteLoan && player.clubId === buyingClub.id && !player.activeLoan && player.squadLevel !== 'youth');
  const canLoanIn =
    loanDirection === 'in' &&
    Boolean(
      state &&
        onCompleteLoan &&
        sellingClub &&
        sellingClub.id !== buyingClub.id &&
        !player.activeLoan &&
        player.squadLevel !== 'youth',
    );

  const [mode, setMode] = useState<'transfer' | 'loan'>(
    canLoanOut ? 'loan' : initialMode === 'loan' && canLoanIn ? 'loan' : 'transfer',
  );

  // Permanent transfer state
  const [offerFee, setOfferFee] = useState<number>(Math.round(player.marketValue * 1.05));
  const [offeredWage, setOfferedWage] = useState<number>(Math.round(player.wage * 1.1));
  const [contractYears, setContractYears] = useState<number>(4);
  const [feedback, setFeedback] = useState<{
    accepted: boolean;
    message: string;
    counterFee?: number;
  } | null>(null);

  // Loan state
  const eligibleDestinations = useMemo(
    () => (canLoanOut && state ? getEligibleLoanDestinations(state, player.id) : []),
    [canLoanOut, state, player.id],
  );
  const [selectedDestClubId, setSelectedDestClubId] = useState<string>(
    () => eligibleDestinations[0]?.club.id || '',
  );
  const maxDuration: 1 | 2 = player.contractYears >= 2 ? 2 : 1;
  const [loanDuration, setLoanDuration] = useState<1 | 2>(1);
  const [wageSharePct, setWageSharePct] = useState<number>(() =>
    loanDirection === 'out'
      ? eligibleDestinations[0]?.suggestedWageSharePct ?? 0.65
      : 0.7,
  );
  const [loanFeedback, setLoanFeedback] = useState<{
    accepted: boolean;
    message: string;
    suggestedWageSharePct?: number;
  } | null>(null);

  const solidarityPreview = previewSolidarityDistribution(
    player,
    sellingClub,
    buyingClub,
    offerFee,
    ecosystemRules,
    clubs || {},
  );

  const selectedDestination = useMemo(
    () => eligibleDestinations.find((d) => d.club.id === selectedDestClubId) || null,
    [eligibleDestinations, selectedDestClubId],
  );

  const handleSubmitOffer = (e: React.FormEvent) => {
    e.preventDefault();
    const res = evaluateTransferOffer(
      player,
      sellingClub,
      buyingClub,
      offerFee,
      offeredWage,
    );
    setFeedback({
      accepted: res.accepted,
      message: res.reason,
      counterFee: res.counterFee,
    });
    if (res.accepted) {
      onCompleteTransfer(player.id, offerFee, offeredWage, contractYears);
    }
  };

  const handleSubmitLoan = (e: React.FormEvent) => {
    e.preventDefault();
    if (!state || !onCompleteLoan) return;
    const targetClubId = loanDirection === 'out' ? selectedDestClubId : buyingClub.id;
    if (!targetClubId) {
      setLoanFeedback({
        accepted: false,
        message: 'Nenhum clube interessado disponível para receber o atleta neste momento.',
      });
      return;
    }
    const evalRes = evaluateManualLoanOffer({
      state,
      playerId: player.id,
      targetClubId,
      durationSeasons: loanDuration,
      wageSharePct,
      direction: loanDirection,
    });
    setLoanFeedback({
      accepted: evalRes.accepted,
      message: evalRes.reason,
      suggestedWageSharePct: evalRes.suggestedWageSharePct,
    });
    if (evalRes.accepted) {
      onCompleteLoan(player.id, targetClubId, loanDuration, wageSharePct);
    }
  };

  const weeklyCoveredAmount = Math.round(player.wage * wageSharePct);
  const weeklyOriginResidual = Math.max(0, player.wage - weeklyCoveredAmount);
  const currentSeason = state?.season ?? 1;
  const isCompleted = Boolean(feedback?.accepted || loanFeedback?.accepted);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Negociação por ${player.name}`}
    >
      <div className="w-full max-w-lg bg-[#121A22] border border-white/15 rounded-xl shadow-2xl overflow-hidden max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-white/10 bg-[#0F161E]">
          <div>
            <div className="text-xs text-slate-400">
              {canLoanOut
                ? `Empréstimo de Saída · ${buyingClub.name}`
                : mode === 'loan' && sellingClub
                  ? `Proposta de Empréstimo com ${sellingClub.name}`
                  : sellingClub
                    ? `Negociando com ${sellingClub.name}`
                    : 'Contratação de Promessa Global'}
            </div>
            <h2 className="font-display text-lg font-bold text-white">
              {canLoanOut || mode === 'loan' ? 'Empréstimo:' : 'Proposta por'} {player.name} ({player.position} · {player.age} anos)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar negociação"
            className="p-2 rounded-lg bg-[#19232E] hover:bg-[#233140] text-slate-300 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {canLoanIn && !canLoanOut && !isCompleted && (
          <div className="px-5 sm:px-6 pt-4">
            <div className="grid grid-cols-2 gap-2 p-1 rounded-lg bg-[#0B1117] border border-white/10">
              <button
                type="button"
                onClick={() => setMode('transfer')}
                className={`py-2 px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  mode === 'transfer'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Compra Definitiva
              </button>
              <button
                type="button"
                onClick={() => setMode('loan')}
                className={`py-2 px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  mode === 'loan'
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Proposta de Empréstimo
              </button>
            </div>
          </div>
        )}

        {mode === 'transfer' && !canLoanOut ? (
          <form onSubmit={handleSubmitOffer} className="p-5 sm:p-6 space-y-5">
            <div className="grid grid-cols-2 gap-3 text-xs font-mono tabular-nums">
              <div className="bg-[#0B1117] border border-white/8 rounded-lg p-3">
                <div className="text-slate-400 font-sans">Seu Orçamento</div>
                <div className="text-base font-bold text-emerald-400">
                  {formatMoney(buyingClub.transferBudget)}
                </div>
              </div>
              <div className="bg-[#0B1117] border border-white/8 rounded-lg p-3">
                <div className="text-slate-400 font-sans">Valor de Mercado</div>
                <div className="text-base font-bold text-white">
                  {formatMoney(player.marketValue)}
                </div>
                <div className="text-[10px] font-sans text-slate-400 mt-0.5">
                  Contrato: {player.contractYears}a
                  {player.marketInterestClubIds && player.marketInterestClubIds.length > 0
                    ? ` · ${player.marketInterestClubIds.length} interessado(s)`
                    : ''}
                </div>
              </div>
            </div>

            {solidarityPreview.totalCompensation > 0 && solidarityPreview.shares.length > 0 && (
              <div className="bg-emerald-950/25 border border-emerald-500/25 rounded-lg p-3 text-[11px] space-y-1">
                <div className="flex items-center justify-between text-emerald-300 font-semibold">
                  <span className="flex items-center gap-1.5">
                    <Landmark className="w-3.5 h-3.5" />
                    Mecanismo de Solidariedade ({solidarityPreview.isInternational ? 'Internacional' : 'Nacional'})
                  </span>
                  <span className="font-mono tabular-nums">
                    {formatMoney(solidarityPreview.totalCompensation)}
                  </span>
                </div>
                <div className="text-slate-300">
                  Valor já incluso na taxa proposta (sem custo extra). Formadores:{' '}
                  {solidarityPreview.shares
                    .map((s) => `${s.clubName} (${Math.round(s.weight * 100)}%)`)
                    .join(' · ')}
                </div>
              </div>
            )}

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <label htmlFor="offer-fee-input" className="text-slate-300 font-medium">
                  Valor da Transferência (R$)
                </label>
                <span className="font-mono font-bold text-emerald-400 tabular-nums">
                  {formatMoney(offerFee)}
                </span>
              </div>
              <input
                id="offer-fee-input"
                type="range"
                min={Math.max(50_000, Math.round(player.marketValue * 0.5))}
                max={Math.max(1_000_000, Math.round(player.marketValue * 1.8))}
                step={50_000}
                value={offerFee}
                onChange={(e) => setOfferFee(Number(e.target.value))}
                className="w-full accent-emerald-500"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <label htmlFor="offer-wage-input" className="text-slate-300 font-medium">
                  Salário Semanal Oferecido (R$/sem)
                </label>
                <span className="font-mono font-bold text-white tabular-nums">
                  {formatMoney(offeredWage, false)}/sem
                </span>
              </div>
              <input
                id="offer-wage-input"
                type="range"
                min={2_000}
                max={Math.max(150_000, Math.round(player.wage * 2.2))}
                step={1_000}
                value={offeredWage}
                onChange={(e) => setOfferedWage(Number(e.target.value))}
                className="w-full accent-emerald-500"
              />
            </div>

            <div>
              <label htmlFor="contract-years-select" className="block text-xs text-slate-300 font-medium mb-1.5">
                Duração do Contrato
              </label>
              <select
                id="contract-years-select"
                value={contractYears}
                onChange={(e) => setContractYears(Number(e.target.value))}
                className="w-full bg-[#0B1117] border border-white/12 rounded-lg px-3 py-2 text-xs text-white"
              >
                {[2, 3, 4, 5].map((y) => (
                  <option key={y} value={y}>
                    {y} temporadas
                  </option>
                ))}
              </select>
            </div>

            {feedback && (
              <div
                className={`p-3.5 rounded-lg border text-xs flex items-start gap-2.5 ${
                  feedback.accepted
                    ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
                    : 'bg-amber-950/60 border-amber-500/40 text-amber-200'
                }`}
              >
                {feedback.accepted ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                )}
                <div className="space-y-1.5">
                  <div>{feedback.message}</div>
                  {feedback.counterFee && !feedback.accepted && (
                    <button
                      type="button"
                      onClick={() => setOfferFee(feedback.counterFee!)}
                      className="text-emerald-300 underline font-semibold cursor-pointer"
                    >
                      Ajustar proposta para {formatMoney(feedback.counterFee)}
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#19232E] hover:bg-[#233140] text-slate-200 cursor-pointer"
              >
                {feedback?.accepted ? 'Concluir' : 'Cancelar'}
              </button>
              {!feedback?.accepted && (
                <button
                  type="submit"
                  className="px-5 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                >
                  Enviar Proposta Oficial
                </button>
              )}
            </div>
          </form>
        ) : (
          <form onSubmit={handleSubmitLoan} className="p-5 sm:p-6 space-y-5">
            <div className="grid grid-cols-2 gap-3 text-xs font-mono tabular-nums">
              <div className="bg-[#0B1117] border border-white/8 rounded-lg p-3">
                <div className="text-slate-400 font-sans">Salário Atual do Atleta</div>
                <div className="text-base font-bold text-white">
                  {formatMoney(player.wage, false)}/sem
                </div>
                <div className="text-[10px] font-sans text-slate-400 mt-0.5">
                  Contrato restante: {player.contractYears}a
                </div>
              </div>
              <div className="bg-[#0B1117] border border-white/8 rounded-lg p-3">
                <div className="text-slate-400 font-sans">
                  {canLoanOut ? 'Alívio na Folha do Clube' : 'Custo Semanal Estimado'}
                </div>
                <div className="text-base font-bold text-sky-400">
                  {formatMoney(weeklyCoveredAmount, false)}/sem
                </div>
                <div className="text-[10px] font-sans text-slate-400 mt-0.5">
                  {canLoanOut
                    ? `Clube mantém ${formatMoney(weeklyOriginResidual, false)}/sem`
                    : `${sellingClub?.shortName} paga ${formatMoney(weeklyOriginResidual, false)}/sem`}
                </div>
              </div>
            </div>

            {canLoanOut && (
              <div>
                <label htmlFor="loan-dest-select" className="block text-xs text-slate-300 font-medium mb-1.5">
                  Clube Interessado / Destino
                </label>
                {eligibleDestinations.length === 0 ? (
                  <div className="p-3 rounded-lg bg-amber-950/40 border border-amber-500/30 text-xs text-amber-200">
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
                        if (chosen) setWageSharePct(chosen.suggestedWageSharePct);
                        setLoanFeedback(null);
                      }}
                      className="w-full bg-[#0B1117] border border-white/12 rounded-lg px-3 py-2 text-xs text-white"
                    >
                      {eligibleDestinations.map((d) => (
                        <option key={d.club.id} value={d.club.id}>
                          {d.club.name} (Rep {d.club.reputation}) — {d.interestReason}
                        </option>
                      ))}
                    </select>
                    {selectedDestination && (
                      <div className="text-[11px] text-slate-400">
                        Motivo: <span className="text-sky-300">{selectedDestination.interestReason}</span> · Disposto a cobrir ~{Math.round(selectedDestination.suggestedWageSharePct * 100)}% do salário.
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <div>
              <label htmlFor="loan-duration-select" className="block text-xs text-slate-300 font-medium mb-1.5">
                Duração do Empréstimo & Retorno Automático
              </label>
              <select
                id="loan-duration-select"
                value={loanDuration}
                onChange={(e) => {
                  setLoanDuration(Number(e.target.value) as 1 | 2);
                  setLoanFeedback(null);
                }}
                className="w-full bg-[#0B1117] border border-white/12 rounded-lg px-3 py-2 text-xs text-white"
              >
                <option value={1}>
                  1 temporada (retorna ao fim da Temporada {currentSeason})
                </option>
                {maxDuration >= 2 && (
                  <option value={2}>
                    2 temporadas (retorna ao fim da Temporada {currentSeason + 1})
                  </option>
                )}
              </select>
              {maxDuration < 2 && (
                <div className="text-[11px] text-slate-500 mt-1">
                  Empréstimo limitado a 1 temporada pelo prazo restante do contrato atual.
                </div>
              )}
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <label htmlFor="loan-wage-share-input" className="text-slate-300 font-medium">
                  Cota Salarial Assumida pelo Clube Destino
                </label>
                <span className="font-mono font-bold text-sky-400 tabular-nums">
                  {Math.round(wageSharePct * 100)}% ({formatMoney(weeklyCoveredAmount, false)}/sem)
                </span>
              </div>
              <input
                id="loan-wage-share-input"
                type="range"
                min={30}
                max={100}
                step={5}
                value={Math.round(wageSharePct * 100)}
                onChange={(e) => {
                  setWageSharePct(Number(e.target.value) / 100);
                  setLoanFeedback(null);
                }}
                className="w-full accent-sky-500"
              />
            </div>

            <div className="bg-sky-950/20 border border-sky-500/25 rounded-lg p-3 text-[11px] text-slate-300 flex items-start gap-2">
              <ArrowLeftRight className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />
              <span>
                O vínculo definitivo permanece com {canLoanOut ? buyingClub.shortName : sellingClub?.shortName}. O mesmo ID, histórico formativo e evolução acompanham o atleta até o retorno automático em T{currentSeason + loanDuration - 1}.
              </span>
            </div>

            {loanFeedback && (
              <div
                className={`p-3.5 rounded-lg border text-xs flex items-start gap-2.5 ${
                  loanFeedback.accepted
                    ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
                    : 'bg-amber-950/60 border-amber-500/40 text-amber-200'
                }`}
              >
                {loanFeedback.accepted ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                )}
                <div className="space-y-1.5">
                  <div>{loanFeedback.message}</div>
                  {loanFeedback.suggestedWageSharePct !== undefined && !loanFeedback.accepted && (
                    <button
                      type="button"
                      onClick={() => setWageSharePct(loanFeedback.suggestedWageSharePct!)}
                      className="text-sky-300 underline font-semibold cursor-pointer"
                    >
                      Ajustar cota salarial para {Math.round(loanFeedback.suggestedWageSharePct * 100)}%
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#19232E] hover:bg-[#233140] text-slate-200 cursor-pointer"
              >
                {loanFeedback?.accepted ? 'Concluir' : 'Cancelar'}
              </button>
              {!loanFeedback?.accepted && (
                <button
                  type="submit"
                  disabled={canLoanOut && eligibleDestinations.length === 0}
                  className="px-5 py-2 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-45 disabled:cursor-not-allowed text-white cursor-pointer"
                >
                  Confirmar Proposta de Empréstimo
                </button>
              )}
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
