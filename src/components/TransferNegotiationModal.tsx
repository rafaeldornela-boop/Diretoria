import React, { useState } from 'react';
import { Club, EcosystemCompensationRules, Player } from '../types/game';
import { previewSolidarityDistribution } from '../engine/footballEcosystemEngine';
import { evaluateTransferOffer } from '../engine/seasonEngine';
import { formatMoney } from '../utils/format';
import { X, CheckCircle2, AlertTriangle, Landmark } from 'lucide-react';

interface TransferNegotiationModalProps {
  player: Player;
  sellingClub: Club | null;
  buyingClub: Club;
  clubs?: Record<string, Club>;
  ecosystemRules?: EcosystemCompensationRules;
  onClose: () => void;
  onCompleteTransfer: (
    playerId: string,
    fee: number,
    wage: number,
    years: number,
  ) => void;
}

export const TransferNegotiationModal: React.FC<TransferNegotiationModalProps> = ({
  player,
  sellingClub,
  buyingClub,
  clubs,
  ecosystemRules,
  onClose,
  onCompleteTransfer,
}) => {
  const [offerFee, setOfferFee] = useState<number>(Math.round(player.marketValue * 1.05));
  const [offeredWage, setOfferedWage] = useState<number>(Math.round(player.wage * 1.1));
  const [contractYears, setContractYears] = useState<number>(4);
  const [feedback, setFeedback] = useState<{
    accepted: boolean;
    message: string;
    counterFee?: number;
  } | null>(null);

  const solidarityPreview = previewSolidarityDistribution(
    player,
    sellingClub,
    buyingClub,
    offerFee,
    ecosystemRules,
    clubs || {},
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Negociação por ${player.name}`}
    >
      <div className="w-full max-w-lg bg-[#121A22] border border-white/15 rounded-xl shadow-2xl overflow-hidden max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10 bg-[#0F161E]">
          <div>
            <div className="text-xs text-slate-400">
              {sellingClub ? `Negociando com ${sellingClub.name}` : 'Contratação de Promessa Global'}
            </div>
            <h2 className="font-display text-lg font-bold text-white">
              Proposta por {player.name} ({player.position} · {player.age} anos)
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

        <form onSubmit={handleSubmitOffer} className="p-6 space-y-5">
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
      </div>
    </div>
  );
};
