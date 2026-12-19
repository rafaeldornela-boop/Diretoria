import React from 'react';
import { AlertTriangle, Check, Clock, ExternalLink, MessageSquare, X } from 'lucide-react';
import type { CEOPendingDecisionItem } from '../engine/ceoCabinetEngine';
import { formatMoney } from '../utils/format';
import { CharacterPortrait } from './CharacterPortrait';

interface UrgentCEODecisionsModalProps {
  isOpen: boolean;
  decisions: CEOPendingDecisionItem[];
  currentRound: number;
  clubPrimaryColor: string;
  clubSecondaryColor: string;
  onClose: () => void;
  onResolveProposal: (proposalId: string, approve: boolean) => void;
  onApproveProject: (projectId: string) => void;
  onCancelProject: (projectId: string) => void;
  onRespondIncomingOffer: (offerId: string, action: 'accept' | 'reject') => void;
  onRespondAgentPitch: (pitchId: string, action: 'accept' | 'decline') => void;
  onExerciseLoanOption: (playerId: string) => void;
  onDeclineLoanOption: (playerId: string) => void;
  onNavigateToDecision: (item: CEOPendingDecisionItem) => void;
}

export const UrgentCEODecisionsModal: React.FC<UrgentCEODecisionsModalProps> = ({
  isOpen,
  decisions,
  currentRound,
  clubPrimaryColor,
  clubSecondaryColor,
  onClose,
  onResolveProposal,
  onApproveProject,
  onCancelProject,
  onRespondIncomingOffer,
  onRespondAgentPitch,
  onExerciseLoanOption,
  onDeclineLoanOption,
  onNavigateToDecision,
}) => {
  if (!isOpen || decisions.length === 0) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="urgent-ceo-decisions-title"
        className="w-full max-w-2xl bg-white border border-[#E2E8E5] rounded-t-2xl sm:rounded-2xl shadow-2xl max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E2E8E5] bg-rose-50/70 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center shrink-0 mt-0.5">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="urgent-ceo-decisions-title"
                className="font-display text-base sm:text-lg font-bold text-slate-900"
              >
                Decisões Urgentes do CEO ({decisions.length})
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Estas pendências estão na última semana de escolha e exigem uma decisão antes de avançar a semana ou a partida.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white/80 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Decision List */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-3.5 flex-1 bg-[#F8FAF9]">
          {decisions.map((item) => {
            const roundsLeft =
              item.deadlineRound !== undefined ? item.deadlineRound - currentRound : undefined;
            const deadlineLabel =
              roundsLeft !== undefined
                ? roundsLeft <= 0
                  ? `Última semana (S${item.deadlineRound})`
                  : roundsLeft === 1
                    ? `Prazo acaba na próxima semana (S${item.deadlineRound})`
                    : `Prazo até S${item.deadlineRound}`
                : null;

            return (
              <div
                key={item.id}
                className="bg-white rounded-xl border border-[#E2E8E5] p-4 space-y-3 shadow-xs"
              >
                <div className="flex items-start gap-3">
                  <CharacterPortrait
                    id={item.requesterId || item.id}
                    name={item.requesterName}
                    role={item.requesterPortraitRole || 'staff'}
                    primaryColor={clubPrimaryColor}
                    secondaryColor={clubSecondaryColor}
                    size={48}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 mb-1">
                      <span className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 text-[10px] font-bold uppercase tracking-wide">
                        Urgente
                      </span>
                      {deadlineLabel && (
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold ${
                            item.isDeadlineExpiring
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          <Clock className="w-3 h-3" />
                          {deadlineLabel}
                        </span>
                      )}
                      {item.financialImpact !== 0 && (
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold tabular-nums ${
                            item.financialImpact < 0
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {item.financialImpact < 0
                            ? `+${formatMoney(Math.abs(item.financialImpact))}`
                            : `-${formatMoney(item.financialImpact)}`}
                        </span>
                      )}
                    </div>
                    <h3 className="text-sm font-bold text-slate-900 leading-snug">
                      {item.title}
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {item.requesterName} · {item.requesterRole}
                    </p>
                  </div>
                </div>

                <div className="text-xs text-slate-700 space-y-1.5 pl-0 sm:pl-[60px]">
                  <p className="leading-relaxed">{item.justification}</p>
                  <p className="text-[11px] text-slate-500">
                    <strong className="text-slate-700">Parecer:</strong> {item.recommendation}
                  </p>
                </div>

                {/* Actions */}
                <div className="pt-2.5 border-t border-[#EDF2EF] flex flex-wrap items-center justify-end gap-2 pl-0 sm:pl-[60px]">
                  {item.proposalId && (
                    <>
                      <button
                        type="button"
                        onClick={() => onResolveProposal(item.proposalId!, false)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
                      >
                        Recusar
                      </button>
                      <button
                        type="button"
                        onClick={() => onResolveProposal(item.proposalId!, true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold transition-colors cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Aprovar
                      </button>
                    </>
                  )}

                  {!item.proposalId && item.projectId && (
                    <>
                      <button
                        type="button"
                        onClick={() => onCancelProject(item.projectId!)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
                      >
                        Cancelar Projeto
                      </button>
                      {item.supportsDirectResolve && (
                        <button
                          type="button"
                          onClick={() => onApproveProject(item.projectId!)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold transition-colors cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Aprovar e Iniciar
                        </button>
                      )}
                    </>
                  )}

                  {item.incomingOfferId && (
                    <>
                      <button
                        type="button"
                        onClick={() => onNavigateToDecision(item)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Contrapropor / Mercado
                      </button>
                      <button
                        type="button"
                        onClick={() => onRespondIncomingOffer(item.incomingOfferId!, 'reject')}
                        className="px-3 py-1.5 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-700 text-xs font-semibold transition-colors cursor-pointer"
                      >
                        Recusar
                      </button>
                      <button
                        type="button"
                        onClick={() => onRespondIncomingOffer(item.incomingOfferId!, 'accept')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold transition-colors cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Aceitar Proposta
                      </button>
                    </>
                  )}

                  {item.loanPlayerId && (
                    <>
                      <button
                        type="button"
                        onClick={() => onDeclineLoanOption(item.loanPlayerId!)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
                      >
                        Recusar Opção
                      </button>
                      <button
                        type="button"
                        onClick={() => onExerciseLoanOption(item.loanPlayerId!)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold transition-colors cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Exercer Compra
                      </button>
                    </>
                  )}

                  {item.pitchId && (
                    <>
                      <button
                        type="button"
                        onClick={() => onRespondAgentPitch(item.pitchId!, 'decline')}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
                      >
                        Dispensar Indicação
                      </button>
                      <button
                        type="button"
                        onClick={() => onRespondAgentPitch(item.pitchId!, 'accept')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold transition-colors cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Abrir Negociação
                      </button>
                    </>
                  )}

                  {!item.proposalId &&
                    !item.projectId &&
                    !item.incomingOfferId &&
                    !item.loanPlayerId &&
                    !item.pitchId && (
                      <button
                        type="button"
                        onClick={() => onNavigateToDecision(item)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-xs font-semibold transition-colors cursor-pointer"
                      >
                        {item.targetTab === 'conversations' ? (
                          <MessageSquare className="w-3.5 h-3.5" />
                        ) : (
                          <ExternalLink className="w-3.5 h-3.5" />
                        )}
                        {item.actionLabel}
                      </button>
                    )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[#E2E8E5] bg-white flex items-center justify-between gap-3">
          <span className="text-[11px] text-slate-500">
            Responda às pendências na última semana de prazo para liberar o avanço da semana/partida.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg border border-[#E2E8E5] hover:bg-[#F4F7F5] text-slate-700 text-xs font-semibold transition-colors cursor-pointer shrink-0"
          >
            Decidir Depois
          </button>
        </div>
      </div>
    </div>
  );
};
