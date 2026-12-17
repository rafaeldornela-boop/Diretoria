import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Info,
  Loader2,
  RefreshCw,
  Send,
  ShieldAlert,
  Users,
} from 'lucide-react';
import type { Club, GameState, Player, PlayerAIDialogueTone } from '../types/game';
import {
  derivePlayerPsychologicalIdentity,
  getOrCreatePlayerConversation,
  getPlayerContextualQuickTopics,
  sendPlayerDialogueMessage,
} from '../ai/playerAI';
import { getPlayerBehavioralOverview } from '../engine/playerBehaviorEngine';
import type { DispatchAIOperationFn } from '../ai/aiStateTransaction';
import { CharacterPortrait } from './CharacterPortrait';

interface PlayerConversationPanelProps {
  state: GameState;
  player: Player;
  club: Club | null;
  onDispatchAIOperation: DispatchAIOperationFn;
  getCareerSessionId?: () => number;
  compactHeader?: boolean;
}

const TONE_LABELS: Record<PlayerAIDialogueTone, { label: string; className: string }> = {
  confiante: { label: 'Confiante', className: 'text-emerald-700' },
  profissional: { label: 'Profissional', className: 'text-slate-600' },
  entusiasmado: { label: 'Entusiasmado', className: 'text-emerald-700' },
  inseguro: { label: 'Inseguro', className: 'text-amber-700' },
  incomodado: { label: 'Incomodado', className: 'text-amber-700' },
  frustrado: { label: 'Frustrado', className: 'text-rose-700' },
  conciliador: { label: 'Conciliador', className: 'text-sky-700' },
  ambicioso: { label: 'Ambicioso', className: 'text-sky-700' },
};

const MEMORY_CATEGORY_LABELS: Record<string, string> = {
  conversa: 'Conversa',
  elogio: 'Elogio',
  critica: 'Crítica',
  promessa: 'Promessa',
  conflito: 'Conflito',
  expectativa: 'Expectativa',
  relacao: 'Relação',
};

export const PlayerConversationPanel: React.FC<PlayerConversationPanelProps> = ({
  state,
  player,
  club,
  onDispatchAIOperation,
  getCareerSessionId,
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

  const conversation = useMemo(
    () => getOrCreatePlayerConversation(state, player.id),
    [state, player.id],
  );
  const behavioralOverview = useMemo(
    () => getPlayerBehavioralOverview(state, player),
    [state, player],
  );
  const psychology = useMemo(
    () => derivePlayerPsychologicalIdentity(state, player),
    [state, player],
  );
  const quickTopics = useMemo(
    () => getPlayerContextualQuickTopics(state, player),
    [state, player],
  );

  // Clear draft error when switching players
  useEffect(() => {
    setErrorBanner(null);
    setDraft('');
  }, [player.id]);

  // Auto-scroll transcript to latest message
  useEffect(() => {
    if (feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
  }, [player.id, conversation.recentTranscript.length, isSending]);

  const totalMemoryCount =
    conversation.memories.length +
    behavioralOverview.activePromises.length +
    behavioralOverview.relevantRelations.length;

  const handleSend = async (rawText?: string) => {
    const text = (rawText ?? draft).trim();
    if (!text || isSending) return;

    setIsSending(true);
    setErrorBanner(null);

    const res = await sendPlayerDialogueMessage(latestStateRef.current, player.id, text, {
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
      type: 'player_dialogue_turn',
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

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  return (
    <div className="flex flex-col bg-white border border-[#E2E8E5] rounded-xl overflow-hidden">
      {/* Player Identity & Qualitative Context Strip (no raw numeric wall) */}
      <div className="px-4 py-3 bg-[#F8FAF9] border-b border-[#E2E8E5] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {!compactHeader && (
              <CharacterPortrait
                id={player.id}
                name={player.name}
                role="player"
                primaryColor={club?.primaryColor || '#0F764A'}
                secondaryColor={club?.secondaryColor || '#F8FAFC'}
                size={40}
                age={player.age}
              />
            )}
            <div className="min-w-0">
              <div className="text-sm font-display font-bold text-slate-900 truncate">
                Conversa com {player.name}
              </div>
              <div className="text-xs text-slate-600 truncate">
                {psychology.maturityLabel} · {behavioralOverview.coachStatusLabel} ·{' '}
                {behavioralOverview.situationTag}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowMemoryDrawer((prev) => !prev)}
            aria-expanded={showMemoryDrawer}
            className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white hover:bg-[#EDF2EF] border border-[#E2E8E5] text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
          >
            <BookOpen className="w-3.5 h-3.5 text-[#0F764A]" />
            <span>Memória & Vínculos ({totalMemoryCount})</span>
            {showMemoryDrawer ? (
              <ChevronUp className="w-3.5 h-3.5 text-slate-500" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
            )}
          </button>
        </div>

        {/* Collapsible Individual Memory, Promises & Teammate Relations Drawer */}
        {showMemoryDrawer && (
          <div className="pt-2.5 border-t border-[#E2E8E5] grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            {/* Left: Memories & Promises */}
            <div className="bg-white border border-[#E2E8E5] rounded-lg p-3 space-y-2.5">
              <div>
                <div className="text-[11px] font-bold text-slate-800">
                  Memória Individual de {player.name.split(' ')[0]}
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                  {psychology.careerExpectations}
                </p>
              </div>

              {behavioralOverview.activePromises.length > 0 && (
                <div className="bg-amber-50/80 border border-amber-200 rounded-md px-2.5 py-2 space-y-1">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-amber-800">
                    Compromissos Ativos
                  </div>
                  {behavioralOverview.activePromises.map((pr) => (
                    <div
                      key={pr.id}
                      className="text-[11px] text-amber-900 flex items-start justify-between gap-2"
                    >
                      <span className="leading-snug">{pr.description}</span>
                      <span className="font-mono text-[10px] text-amber-700 shrink-0 tabular-nums">
                        T{pr.deadlineSeason} S{pr.deadlineRound}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {conversation.memories.length > 0 ? (
                <div className="divide-y divide-[#EDF2EF] max-h-36 overflow-y-auto">
                  {conversation.memories.slice(0, 6).map((mem) => (
                    <div key={mem.id} className="py-1.5 first:pt-0 last:pb-0 space-y-0.5">
                      <div className="flex items-center justify-between gap-2 text-[10px]">
                        <span className="font-semibold text-[#0F764A]">
                          {MEMORY_CATEGORY_LABELS[mem.category] || mem.category}
                        </span>
                        <span className="font-mono text-slate-500 tabular-nums">
                          T{mem.season} · S{mem.round}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-700 leading-snug">{mem.summary}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-slate-500">
                  Nenhuma conversa marcante arquivada ainda com este jogador.
                </p>
              )}

              {conversation.compactedArchiveSummary && (
                <div className="pt-2 border-t border-[#EDF2EF] text-[11px] text-slate-500 leading-snug">
                  <span className="font-semibold text-slate-700">Histórico consolidado: </span>
                  {conversation.compactedArchiveSummary}
                </div>
              )}
            </div>

            {/* Right: Teammates & Dressing Room Relations */}
            <div className="bg-white border border-[#E2E8E5] rounded-lg p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-800">
                <Users className="w-3.5 h-3.5 text-[#0F764A]" />
                <span>Relações no Vestiário & Perfil</span>
              </div>
              <p className="text-[11px] text-slate-600 leading-snug">
                {psychology.leadershipLabel}. {psychology.pressureToleranceLabel}.
              </p>

              {behavioralOverview.relevantRelations.length > 0 ? (
                <div className="space-y-1.5 max-h-36 overflow-y-auto">
                  {behavioralOverview.relevantRelations.slice(0, 5).map((rel) => (
                    <div
                      key={rel.id}
                      className="rounded-md bg-[#F8FAF9] border border-[#E2E8E5] px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">
                          {rel.otherPlayerName}
                        </span>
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
                      <p className="text-slate-500 leading-snug mt-0.5">{rel.note}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-slate-500">
                  Sem vínculos especiais ou atritos registrados no vestiário no momento.
                </p>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Transcript Feed */}
      <div
        ref={feedRef}
        className="p-3.5 sm:p-4 space-y-3 bg-[#F4F7F5]/65 min-h-[150px] sm:min-h-[210px] max-h-[240px] sm:max-h-[320px] overflow-y-auto"
      >
        {conversation.recentTranscript.map((msg) => {
          const isManager = msg.sender === 'manager';
          const toneMeta = msg.tone ? TONE_LABELS[msg.tone] : null;
          return (
            <div
              key={msg.id}
              className={`flex flex-col ${isManager ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[92%] sm:max-w-[85%] rounded-xl px-4 py-3 text-xs leading-relaxed border ${
                  isManager
                    ? 'bg-[#E9F7F0] border-emerald-200 text-slate-900'
                    : 'bg-white border-[#E2E8E5] text-slate-800'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3 text-[11px] mb-1.5">
                  <span
                    className={`font-bold ${isManager ? 'text-[#0F764A]' : 'text-slate-900'}`}
                  >
                    {isManager ? `${msg.senderName} (Treinador)` : msg.senderName}
                  </span>
                  <div className="flex items-center gap-2 text-[10px]">
                    {toneMeta && (
                      <span className={`font-semibold ${toneMeta.className}`}>
                        {toneMeta.label}
                      </span>
                    )}
                    <span className="font-mono text-slate-500 tabular-nums">
                      T{msg.season} · S{msg.round}
                    </span>
                  </div>
                </div>

                <div className="whitespace-pre-line">{msg.text}</div>

                {msg.appliedEffects && msg.appliedEffects.length > 0 && (
                  <div className="mt-2.5 pt-2 border-t border-[#E2E8E5] space-y-1">
                    {msg.appliedEffects.map((eff, i) => (
                      <div
                        key={i}
                        className="text-[11px] font-semibold text-emerald-700 flex items-start gap-1.5"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{eff}</span>
                      </div>
                    ))}
                  </div>
                )}

                {msg.advisoryNotes && msg.advisoryNotes.length > 0 && (
                  <div className="mt-2 pt-2 border-t border-[#E2E8E5] space-y-1">
                    {msg.advisoryNotes.map((note, i) => (
                      <div
                        key={i}
                        className="text-[11px] text-slate-600 flex items-start gap-1.5"
                      >
                        <Info className="w-3.5 h-3.5 text-sky-700 shrink-0 mt-0.5" />
                        <span>{note}</span>
                      </div>
                    ))}
                  </div>
                )}

                {msg.blockedAuthorityNote && (
                  <div className="mt-2 pt-2 border-t border-amber-200 text-[11px] text-amber-800 flex items-start gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                    <span>{msg.blockedAuthorityNote}</span>
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {isSending && (
          <div className="flex items-start">
            <div className="rounded-xl px-4 py-3 bg-white border border-[#E2E8E5] text-xs text-slate-600 inline-flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0F764A]" />
              <span>{player.name} está ouvindo e preparando a resposta...</span>
            </div>
          </div>
        )}
      </div>

      {/* Honest Error Banner (never simulates fake replies) */}
      {errorBanner && (
        <div className="mx-4 mt-3 px-3.5 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-start gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
            <span>{errorBanner.message}</span>
          </div>
          {errorBanner.retryable && (
            <button
              type="button"
              onClick={() => void handleSend(errorBanner.lastAttemptText)}
              disabled={isSending}
              className="px-2.5 py-1 rounded-md bg-white hover:bg-rose-100 border border-rose-200 text-[11px] font-semibold text-rose-800 inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              <RefreshCw className="w-3 h-3" />
              Tentar novamente
            </button>
          )}
        </div>
      )}

      {/* Contextual Starters & Free-form Composer */}
      <div className="p-4 bg-white border-t border-[#E2E8E5] space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {quickTopics.map((topic) => (
            <button
              key={topic.id}
              type="button"
              disabled={isSending}
              onClick={() => setDraft(topic.prompt)}
              className="min-h-[34px] px-2.5 py-1 rounded-md bg-[#F4F7F5] hover:bg-[#E9F7F0] border border-[#E2E8E5] hover:border-[#B8E6CF] text-[11px] font-medium text-slate-700 hover:text-[#0F764A] transition-colors cursor-pointer disabled:opacity-50"
            >
              {topic.label}
            </button>
          ))}
        </div>

        <div className="space-y-2">
          <label htmlFor={`player-dialogue-input-${player.id}`} className="sr-only">
            Mensagem para {player.name}
          </label>
          <textarea
            id={`player-dialogue-input-${player.id}`}
            rows={2}
            maxLength={700}
            value={draft}
            disabled={isSending}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={`Converse com ${player.name} sobre desempenho, minutos, adaptação, contrato ou vestiário...`}
            className="w-full rounded-xl bg-[#F8FAF9] border border-[#CBD5D0] focus:border-[#0F764A] focus:bg-white focus:outline-none px-3.5 py-2.5 text-xs sm:text-sm text-slate-900 placeholder:text-slate-500 resize-none leading-relaxed"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500 font-mono tabular-nums">
              {draft.length}/700 · Consequências reais passam pelas regras do clube.
            </span>

            <button
              type="button"
              disabled={isSending || draft.trim().length < 2}
              onClick={() => void handleSend()}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              {isSending ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>Enviar ao Atleta</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
