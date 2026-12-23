import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Loader2,
  RefreshCw,
  Send,
  ShieldAlert,
  Users,
  X,
} from 'lucide-react';
import type {
  Club,
  GameState,
  StaffAIDialogueTone,
  StaffAIStance,
} from '../types/game';
import {
  deriveStaffProfessionalIdentity,
  getOrCreateStaffConversation,
  getStaffContextualQuickTopics,
  resolveStaffMember,
  sendStaffDialogueMessage,
} from '../ai/staffAI';
import type { DispatchAIOperationFn } from '../ai/aiStateTransaction';
import { CharacterPortrait } from './CharacterPortrait';

interface StaffConversationPanelProps {
  state: GameState;
  staffId: string;
  club: Club | null;
  onDispatchAIOperation: DispatchAIOperationFn;
  getCareerSessionId?: () => number;
  onOpenTechnicalMeeting?: () => void;
  compactHeader?: boolean;
}

const TONE_LABELS: Record<StaffAIDialogueTone, { label: string; className: string }> = {
  analitico: { label: 'Analítico', className: 'text-slate-600' },
  propositivo: { label: 'Propositivo', className: 'text-emerald-700' },
  cauteloso: { label: 'Cauteloso', className: 'text-amber-700' },
  firme: { label: 'Firme', className: 'text-slate-800' },
  divergente: { label: 'Divergente', className: 'text-amber-800' },
  colaborativo: { label: 'Colaborativo', className: 'text-emerald-700' },
  preocupado: { label: 'Preocupado', className: 'text-rose-700' },
};

const STANCE_LABELS: Record<StaffAIStance, { label: string; className: string }> = {
  alinhado: { label: 'Alinhado', className: 'text-emerald-700' },
  ressalva: { label: 'Com ressalva', className: 'text-amber-700' },
  divergente: { label: 'Divergente', className: 'text-rose-700' },
};

const MEMORY_CATEGORY_LABELS: Record<string, string> = {
  conversa: 'Conversa',
  recomendacao: 'Recomendação',
  decisao_aceita: 'Decisão aceita',
  decisao_rejeitada: 'Decisão rejeitada',
  avaliacao: 'Avaliação',
  divergencia: 'Divergência',
  reuniao: 'Reunião Técnica',
  objetivo: 'Objetivo',
};

export const StaffConversationPanel: React.FC<StaffConversationPanelProps> = ({
  state,
  staffId,
  club,
  onDispatchAIOperation,
  getCareerSessionId,
  onOpenTechnicalMeeting,
  compactHeader = false,
}) => {
  const [draft, setDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [showMemoryDrawer, setShowMemoryDrawer] = useState(false);
  const [errorBanner, setErrorBanner] = useState<{
    message: string;
    retryable: boolean;
    lastAttemptText: string;
  } | null>(null);

  const feedRef = useRef<HTMLDivElement | null>(null);
  const latestStateRef = useRef<GameState>(state);
  latestStateRef.current = state;
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const member = useMemo(() => resolveStaffMember(state, staffId), [state, staffId]);
  const identity = useMemo(
    () => deriveStaffProfessionalIdentity(state, staffId),
    [state, staffId],
  );
  const conversation = useMemo(
    () => getOrCreateStaffConversation(state, staffId),
    [state, staffId],
  );
  const quickTopics = useMemo(
    () => getStaffContextualQuickTopics(state, staffId),
    [state, staffId],
  );

  const staffRecommendations = useMemo(
    () =>
      (state.staffAI?.recommendations || [])
        .filter((r) => r.staffId === staffId)
        .slice(-8)
        .reverse(),
    [state.staffAI?.recommendations, staffId],
  );

  const pendingRecCount = useMemo(
    () => staffRecommendations.filter((r) => r.status === 'pendente').length,
    [staffRecommendations],
  );

  const recById = useMemo(() => {
    const map = new Map(staffRecommendations.map((r) => [r.id, r]));
    return map;
  }, [staffRecommendations]);

  useEffect(() => {
    setErrorBanner(null);
    setDraft('');
  }, [staffId]);

  useEffect(() => {
    if (feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
  }, [staffId, conversation.recentTranscript.length, isSending]);

  if (!member || !identity) {
    return (
      <div className="p-6 text-sm text-slate-600">
        Profissional não encontrado na estrutura atual do clube.
      </div>
    );
  }

  const totalMemoryCount = conversation.memories.length + staffRecommendations.length;

  const handleSend = async (rawText?: string) => {
    const text = (rawText ?? draft).trim();
    if (!text || isSending) return;

    setIsSending(true);
    setErrorBanner(null);

    const res = await sendStaffDialogueMessage(latestStateRef.current, staffId, text, {
      careerSessionId: getCareerSessionId?.(),
    });

    if (!res.ok) {
      if (isMountedRef.current) {
        setIsSending(false);
        setErrorBanner({
          message: res.error.message,
          retryable: res.error.retryable,
          lastAttemptText: text,
        });
      }
      return;
    }

    const outcome = await onDispatchAIOperation({
      type: 'staff_dialogue_turn',
      guard: res.guard,
      payload: res.turnPayload,
    });

    if (!isMountedRef.current) return;
    setIsSending(false);

    if (!outcome.applied) {
      setErrorBanner({
        message: outcome.errorMessage,
        retryable: outcome.retryable,
        lastAttemptText: text,
      });
      return;
    }

    setDraft('');
  };

  const handleDecideRecommendation = (recId: string, decision: 'aceita' | 'rejeitada') => {
    void onDispatchAIOperation({
      type: 'staff_recommendation_decision',
      recommendationId: recId,
      decision,
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  return (
    <div className="flex flex-col bg-white">
      {/* Professional Identity & Specialty Strip */}
      <div className="px-5 py-3.5 bg-[#F8FAF9] border-b border-[#E2E8E5] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {!compactHeader && (
              <CharacterPortrait
                id={member.staffId}
                name={member.name}
                role={member.kind === 'coach' ? 'coach' : 'staff'}
                primaryColor={club?.primaryColor || '#0F764A'}
                secondaryColor={club?.secondaryColor || '#F8FAFC'}
                size={40}
              />
            )}
            <div className="min-w-0">
              {compactHeader ? (
                <div className="text-xs font-semibold text-slate-800 truncate">
                  Perfil: {identity.personalityLabel} · {member.specialty}
                </div>
              ) : (
                <>
                  <div className="text-sm font-display font-bold text-slate-900 truncate">
                    {member.name} · {member.roleLabel}
                  </div>
                  <div className="text-xs text-slate-600 truncate">
                    {identity.personalityLabel} · {member.specialty}
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {onOpenTechnicalMeeting && (
              <button
                type="button"
                onClick={onOpenTechnicalMeeting}
                className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-[#E9F7F0] border border-[#E2E8E5] text-xs font-semibold text-emerald-800 flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Users className="w-3.5 h-3.5 text-emerald-700" />
                Reunião Técnica
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowMemoryDrawer((prev) => !prev)}
              aria-expanded={showMemoryDrawer}
              className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-[#EDF2EF] border border-[#E2E8E5] text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <BookOpen className="w-3.5 h-3.5 text-emerald-700" />
              Memória ({totalMemoryCount})
              {pendingRecCount > 0 && (
                <span className="text-[10px] font-bold text-amber-700">
                  · {pendingRecCount} pendente{pendingRecCount > 1 ? 's' : ''}
                </span>
              )}
              {showMemoryDrawer ? (
                <ChevronUp className="w-3.5 h-3.5 text-slate-500" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
              )}
            </button>
          </div>
        </div>

        <div className="text-xs text-slate-600 leading-relaxed flex flex-wrap gap-x-5 gap-y-1">
          <span>
            <strong className="font-semibold text-slate-800">Filosofia:</strong>{' '}
            {identity.workPhilosophy}
          </span>
        </div>

        {/* Collapsible Memory & Recommendations Drawer */}
        {showMemoryDrawer && (
          <div className="mt-2 pt-3 border-t border-[#E2E8E5] grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="space-y-2">
              <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                <Compass className="w-3.5 h-3.5 text-emerald-700" />
                Recomendações Registradas ({staffRecommendations.length})
              </div>
              {staffRecommendations.length === 0 ? (
                <p className="text-slate-500">
                  Nenhuma recomendação formal registrada com {member.name} ainda.
                </p>
              ) : (
                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {staffRecommendations.map((rec) => (
                    <div
                      key={rec.id}
                      className="p-2.5 rounded-lg bg-white border border-[#E2E8E5] space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 truncate">
                          {rec.topic}
                        </span>
                        <span
                          className={`text-[10px] font-bold uppercase tracking-wider shrink-0 ${
                            rec.status === 'aceita'
                              ? 'text-emerald-700'
                              : rec.status === 'rejeitada'
                                ? 'text-slate-500'
                                : 'text-amber-700'
                          }`}
                        >
                          {rec.status === 'aceita'
                            ? 'Acolhida'
                            : rec.status === 'rejeitada'
                              ? 'Descartada'
                              : `T${rec.season}R${rec.round} · Pendente`}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 leading-relaxed">{rec.summary}</p>
                      {rec.status === 'pendente' && (
                        <div className="flex items-center gap-2 pt-0.5">
                          <button
                            type="button"
                            onClick={() => handleDecideRecommendation(rec.id, 'aceita')}
                            className="px-2 py-1 rounded bg-[#E9F7F0] hover:bg-emerald-100 text-emerald-800 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <Check className="w-3 h-3" />
                            Acolher
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDecideRecommendation(rec.id, 'rejeitada')}
                            className="px-2 py-1 rounded bg-[#F4F7F5] hover:bg-slate-200 text-slate-700 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                            Descartar
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="font-semibold text-slate-800">
                Memória Profissional ({conversation.memories.length})
              </div>
              {conversation.compactedArchiveSummary && (
                <div className="p-2 rounded-lg bg-[#F4F7F5] text-[11px] text-slate-600">
                  <strong className="text-slate-700">Histórico anterior:</strong>{' '}
                  {conversation.compactedArchiveSummary}
                </div>
              )}
              {conversation.memories.length === 0 ? (
                <p className="text-slate-500">
                  Conversas relevantes, divergências e decisões aceitas/rejeitadas ficam registradas aqui.
                </p>
              ) : (
                <ul className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                  {[...conversation.memories].reverse().map((mem) => (
                    <li
                      key={mem.id}
                      className="p-2 rounded-lg bg-white border border-[#E2E8E5] text-[11px] text-slate-700"
                    >
                      <span className="font-mono text-[10px] text-slate-500 mr-1.5">
                        T{mem.season}R{mem.round} · {MEMORY_CATEGORY_LABELS[mem.category] || mem.category}
                      </span>
                      <span>{mem.summary}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Transcript Area */}
      <div
        ref={feedRef}
        className="p-5 space-y-3.5 min-h-[260px] max-h-[420px] overflow-y-auto bg-white"
      >
        {conversation.recentTranscript.length === 0 ? (
          <div className="rounded-xl border border-[#E2E8E5] bg-[#F8FAF9] p-4 space-y-3">
            <div className="space-y-1">
              <div className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                Leitura atual · {member.roleLabel}
              </div>
              <p className="text-sm text-slate-800 leading-relaxed">
                {identity.squadAndProjectOpinion}
              </p>
              <p className="text-xs text-slate-500">
                Relação profissional: {identity.relationWithManager}. A análise é consultiva — nenhuma tática, escalação ou treino é alterado sem sua decisão.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
              {quickTopics.map((qt) => (
                <button
                  key={qt.id}
                  type="button"
                  disabled={isSending}
                  onClick={() => void handleSend(qt.prompt)}
                  className="text-left p-2.5 rounded-lg bg-white hover:bg-[#E9F7F0] border border-[#E2E8E5] hover:border-emerald-300 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <div className="text-xs font-semibold text-slate-900">{qt.label}</div>
                  <div className="text-[11px] text-slate-500 line-clamp-2 mt-0.5">{qt.prompt}</div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          conversation.recentTranscript.map((msg) => {
            const isManager = msg.sender === 'manager';
            const toneMeta = msg.tone ? TONE_LABELS[msg.tone] : null;
            const stanceMeta = msg.stance ? STANCE_LABELS[msg.stance] : null;
            const linkedRec = msg.recommendationId ? recById.get(msg.recommendationId) : undefined;

            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isManager ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[90%] rounded-xl px-4 py-3 text-sm leading-relaxed space-y-2 ${
                    isManager
                      ? 'bg-[#0F764A] text-white'
                      : 'bg-[#F8FAF9] border border-[#E2E8E5] text-slate-800'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 text-[11px]">
                    <span className={`font-semibold ${isManager ? 'text-emerald-100' : 'text-slate-900'}`}>
                      {msg.senderName}
                    </span>
                    <span className={`font-mono ${isManager ? 'text-emerald-200' : 'text-slate-500'}`}>
                      T{msg.season} R{msg.round}
                      {toneMeta ? (
                        <span className={`ml-2 font-sans font-semibold ${toneMeta.className}`}>
                          · {toneMeta.label}
                        </span>
                      ) : null}
                      {stanceMeta && msg.stance !== 'alinhado' ? (
                        <span className={`ml-1.5 font-sans font-semibold ${stanceMeta.className}`}>
                          · {stanceMeta.label}
                        </span>
                      ) : null}
                    </span>
                  </div>

                  <div className="whitespace-pre-line">{msg.text}</div>

                  {!isManager && msg.divergencePoint && (
                    <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">
                      <span className="font-semibold">Ponto de divergência técnica:</span>{' '}
                      {msg.divergencePoint}
                    </div>
                  )}

                  {!isManager && linkedRec && (
                    <div className="rounded-lg bg-white border border-[#E2E8E5] px-3 py-2.5 text-xs space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">
                          Recomendação: {linkedRec.topic}
                        </span>
                        <span
                          className={`text-[10px] font-bold uppercase tracking-wider ${
                            linkedRec.status === 'aceita'
                              ? 'text-emerald-700'
                              : linkedRec.status === 'rejeitada'
                                ? 'text-slate-500'
                                : 'text-amber-700'
                          }`}
                        >
                          {linkedRec.status === 'aceita'
                            ? 'Acolhida'
                            : linkedRec.status === 'rejeitada'
                              ? 'Descartada'
                              : 'Pendente'}
                        </span>
                      </div>
                      <p className="text-slate-600">{linkedRec.summary}</p>
                      {linkedRec.status === 'pendente' && (
                        <div className="flex items-center gap-2 pt-0.5">
                          <button
                            type="button"
                            onClick={() => handleDecideRecommendation(linkedRec.id, 'aceita')}
                            className="px-2.5 py-1 rounded bg-[#0F764A] hover:bg-[#0B5E3A] text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <Check className="w-3 h-3" />
                            Acolher recomendação
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDecideRecommendation(linkedRec.id, 'rejeitada')}
                            className="px-2.5 py-1 rounded bg-[#EDF2EF] hover:bg-[#E2E8E5] text-slate-700 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                            Manter minha linha
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {!isManager && msg.appliedEffects && msg.appliedEffects.length > 0 && (
                    <div className="flex flex-col gap-1 pt-1 border-t border-[#E2E8E5] text-[11px] text-emerald-800">
                      {msg.appliedEffects.map((eff, idx) => (
                        <span key={idx} className="flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                          {eff}
                        </span>
                      ))}
                    </div>
                  )}

                  {!isManager && msg.blockedAuthorityNote && (
                    <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-[11px] text-rose-800 flex items-start gap-1.5">
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{msg.blockedAuthorityNote}</span>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}

        {isSending && (
          <div className="flex items-center gap-2 text-xs text-slate-500 px-2 py-1">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-700" />
            <span>{member.name} está analisando os dados do clube...</span>
          </div>
        )}
      </div>

      {/* Honest Error Banner (no fake responses) */}
      {errorBanner && (
        <div className="mx-5 mb-3 rounded-lg bg-rose-50 border border-rose-200 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-800">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorBanner.message}</span>
          </div>
          {errorBanner.retryable && (
            <button
              type="button"
              onClick={() => void handleSend(errorBanner.lastAttemptText)}
              className="px-2.5 py-1 rounded bg-white border border-rose-200 hover:bg-rose-100 text-rose-800 font-semibold flex items-center gap-1 cursor-pointer shrink-0"
            >
              <RefreshCw className="w-3 h-3" />
              Tentar novamente
            </button>
          )}
        </div>
      )}

      {/* Compact Quick Topics + Input Bar */}
      <div className="px-5 py-3.5 border-t border-[#E2E8E5] bg-[#F8FAF9] space-y-2.5">
        {conversation.recentTranscript.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {quickTopics.map((qt) => (
              <button
                key={qt.id}
                type="button"
                disabled={isSending}
                onClick={() => void handleSend(qt.prompt)}
                className="px-2.5 py-1 rounded-md bg-white hover:bg-[#E9F7F0] border border-[#E2E8E5] text-[11px] font-medium text-slate-700 hover:text-emerald-800 transition-colors cursor-pointer disabled:opacity-50"
              >
                {qt.label}
              </button>
            ))}
          </div>
        )}

        <div className="flex items-end gap-2">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={2}
            maxLength={600}
            disabled={isSending}
            placeholder={`Converse com ${member.name} (${member.roleLabel}) sobre tática, elenco, treinos ou próximo jogo...`}
            aria-label={`Mensagem para ${member.name}`}
            className="flex-1 resize-none rounded-lg bg-white border border-[#E2E8E5] focus:border-emerald-600 focus:outline-none px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400"
          />
          <button
            type="button"
            disabled={isSending || draft.trim().length < 2}
            onClick={() => void handleSend()}
            className="px-4 py-2.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] disabled:opacity-45 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
          >
            {isSending ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Send className="w-3.5 h-3.5" />
            )}
            Enviar
          </button>
        </div>
      </div>
    </div>
  );
};
