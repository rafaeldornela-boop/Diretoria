import React, { useState } from 'react';
import { AlertTriangle, MessageSquare, Send } from 'lucide-react';
import type { GameState, PlayerAgent } from '../types/game';
import { migrateAgentAIState, sendAgentConversationTurn } from '../ai/agentAI';
import type { DispatchAIOperationFn } from '../ai/aiStateTransaction';
import { captureAIRequestGuard } from '../ai/aiStateGuard';

interface AgentConversationPanelProps {
  state: GameState;
  agent: PlayerAgent;
  relatedPlayerId?: string;
  onDispatchAIOperation: DispatchAIOperationFn;
  onFallbackChainedDialogue: () => void;
}

export const AgentConversationPanel: React.FC<AgentConversationPanelProps> = ({
  state,
  agent,
  relatedPlayerId,
  onDispatchAIOperation,
  onFallbackChainedDialogue,
}) => {
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const agentAI = migrateAgentAIState(state.agentAI);
  const record = agentAI.conversationsByAgentId[agent.id];
  const messages = record?.messages ?? [];

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || sending) return;

    setSending(true);
    setErrorMsg(null);
    try {
      const result = await sendAgentConversationTurn({
        state,
        agentId: agent.id,
        userMessage: trimmed,
        relatedPlayerId,
      });

      if (!result.ok) {
        setErrorMsg(result.error.message || 'Não foi possível conectar com a IA neste momento.');
        return;
      }

      onDispatchAIOperation({
        type: 'agent_dialogue_turn',
        guard: captureAIRequestGuard(state, 'player', { playerId: relatedPlayerId }),
        agentAI: result.agentAI,
      });
      setInput('');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Erro inesperado ao conversar com o empresário.',
      );
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
        <div>
          <div className="text-sm font-bold text-slate-900">
            Conversa direta com {agent.name}
          </div>
          <div className="text-xs text-slate-500">
            {agent.agencyName || 'Agência independente'} · Memória e contexto preservados
          </div>
        </div>
        <button
          type="button"
          onClick={onFallbackChainedDialogue}
          className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium cursor-pointer"
        >
          Diálogo tradicional em turnos
        </button>
      </div>

      {messages.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 text-xs text-slate-600 flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-slate-400 shrink-0" />
          <span>
            Inicie uma conversa livre com {agent.name} sobre clientes, renovações, mercado ou
            condições de negociação.
          </span>
        </div>
      ) : (
        <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`rounded-lg p-2.5 text-xs leading-relaxed ${
                msg.sender === 'ceo'
                  ? 'ml-8 bg-[#0F764A] text-white'
                  : 'mr-8 bg-slate-100 text-slate-800 border border-slate-200'
              }`}
            >
              <div className="font-semibold mb-0.5 opacity-80">
                {msg.sender === 'ceo' ? 'Você (CEO)' : agent.name}
                {msg.tone ? ` · ${msg.tone}` : ''}
              </div>
              <div>{msg.text}</div>
            </div>
          ))}
        </div>
      )}

      {errorMsg && (
        <div className="flex items-start justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900">
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={onFallbackChainedDialogue}
            className="underline font-semibold whitespace-nowrap cursor-pointer"
          >
            Usar diálogo tradicional
          </button>
        </div>
      )}

      <form onSubmit={(e) => void handleSend(e)} className="flex gap-2">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={`Escreva para ${agent.name}...`}
          disabled={sending}
          className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F764A]"
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F764A] hover:bg-[#0B5E3A] disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
        >
          <Send className="h-3.5 w-3.5" />
          {sending ? 'Enviando...' : 'Enviar'}
        </button>
      </form>
    </div>
  );
};
