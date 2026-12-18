import type { GameState, PlayerAgent } from '../types/game';
import { buildAICharacterContext, serializeContextForPrompt } from './aiContextBuilder';
import { evaluateAIActionProposals } from './aiActionGateway';
import { requestStructuredAI } from './aiClient';
import { buildAgentPersonalityProfile } from './characterPersonality';
import { collectCharacterMemorySnapshot, formatMemoryForPrompt } from './characterMemory';
import type {
  AIActionEvaluation,
  AIActionProposal,
  AIGenerateRequestPayload,
  AIProviderError,
  AIProviderResult,
  GeminiModelId,
} from './types';

export interface AgentConversationMessage {
  id: string;
  sender: 'ceo' | 'agent';
  text: string;
  round: number;
  season: number;
  tone?: string;
}

export interface AgentConversationRecord {
  agentId: string;
  agentName: string;
  messages: AgentConversationMessage[];
  compactSummary: string;
  lastUpdatedRound: number;
  lastUpdatedSeason: number;
}

export interface AgentAIState {
  version: 1;
  conversationsByAgentId: Record<string, AgentConversationRecord>;
}

export type AgentAIClient = (
  payload: AIGenerateRequestPayload,
) => Promise<AIProviderResult<{
  reply: string;
  tone: string;
  memorySummary?: string;
  actionProposals?: AIActionProposal[];
}>>;

export function createAgentAIState(): AgentAIState {
  return {
    version: 1,
    conversationsByAgentId: {},
  };
}

export function migrateAgentAIState(raw: unknown): AgentAIState {
  if (!raw || typeof raw !== 'object') {
    return createAgentAIState();
  }
  const obj = raw as Partial<AgentAIState>;
  const conversationsByAgentId =
    obj.conversationsByAgentId && typeof obj.conversationsByAgentId === 'object'
      ? obj.conversationsByAgentId
      : {};
  return {
    version: 1,
    conversationsByAgentId,
  };
}

export function buildAgentSystemInstruction(agent: PlayerAgent, state: GameState): string {
  const personality = buildAgentPersonalityProfile(agent);
  const relScore = state.negotiations?.agentRelations?.[agent.id]?.score ?? 55;
  const relLabel =
    relScore >= 75
      ? 'aliança sólida e confiança alta'
      : relScore >= 55
        ? 'relação profissional equilibrada'
        : relScore >= 35
          ? 'relação desgastada e cautelosa'
          : 'tensão aberta e desconfiança';

  return [
    `Você é ${agent.name}, empresário e agente de futebol da agência ${agent.agencyName || 'independente'} no simulador DIRETORIA.`,
    `Perfil: ${personality.archetypeLabel}. Estilo de comunicação: ${personality.communicationStyle}`,
    `Prioridades e interesses: ${personality.motivations.join('; ')}.`,
    `Gatilhos e limites: ${personality.sensitivities.join('; ')}.`,
    `Postura negocial: ${String(personality.traits.posturaConflito || '')} (${String(personality.traits.perfilComissao || '')}; ${String(personality.traits.paciencia || '')}).`,
    `Relação atual com o CEO do clube: ${relLabel}.`,
    `Regras invioláveis:`,
    `1. Responda sempre em Português do Brasil (pt-BR), com naturalidade de bastidores do futebol e fidelidade ao seu perfil individual.`,
    `2. AUTONOMIA E CONFLITO: Você NÃO existe para agradar o CEO. Defenda os interesses financeiros, comissões e projeto esportivo do seu representado, mesmo em atrito com o clube. Pode recusar propostas inadequadas, fazer contrapropostas duras, cobrar promessas não cumpridas, ameaçar buscar outros clubes ou encerrar a conversa sem acordo quando fizer sentido.`,
    `3. Não mude de posição após uma única fala cordial do CEO; só ceda diante de argumentos ou condições concretas coerentes com seus interesses.`,
    `4. Nunca invente resultados de partidas, salários ou cláusulas que não estejam no contexto.`,
    `5. Você NÃO altera contratos, finanças, atributos ou placares diretamente; propostas formais devem ser sugeridas via actionProposals para validação do motor.`,
  ].join('\n');
}

export async function sendAgentConversationTurn(params: {
  state: GameState;
  agentId: string;
  userMessage: string;
  relatedPlayerId?: string;
  model?: GeminiModelId;
  client?: AgentAIClient;
}): Promise<
  | {
      ok: true;
      agentAI: AgentAIState;
      reply: string;
      tone: string;
      gatewayResult: ReturnType<typeof evaluateAIActionProposals>;
    }
  | {
      ok: false;
      agentAI: AgentAIState;
      error: AIProviderError;
    }
> {
  const { state, agentId, userMessage, relatedPlayerId, model } = params;
  const agent = state.negotiations?.agents?.[agentId];
  const currentAgentAI = migrateAgentAIState((state as GameState & { agentAI?: unknown }).agentAI);

  if (!agent) {
    return {
      ok: false,
      agentAI: currentAgentAI,
      error: {
        code: 'INVALID_REQUEST',
        message: `Empresário '${agentId}' não encontrado no estado atual do jogo.`,
        statusCode: 400,
        retryable: false,
        attempts: 0,
      },
    };
  }

  const trimmedMsg = userMessage.trim();
  if (!trimmedMsg) {
    return {
      ok: false,
      agentAI: currentAgentAI,
      error: {
        code: 'INVALID_REQUEST',
        message: 'A mensagem para o empresário não pode estar vazia.',
        statusCode: 400,
        retryable: false,
        attempts: 0,
      },
    };
  }

  const existingRecord: AgentConversationRecord = currentAgentAI.conversationsByAgentId[agentId] ?? {
    agentId,
    agentName: agent.name,
    messages: [],
    compactSummary: '',
    lastUpdatedRound: state.currentRound,
    lastUpdatedSeason: state.season,
  };

  const memorySnapshot = collectCharacterMemorySnapshot(state, {
    role: 'agent',
    entityId: agentId,
  });
  const memoryText = formatMemoryForPrompt(memorySnapshot, 6);

  const context =
    buildAICharacterContext(
      state,
      { role: 'agent', entityId: agentId },
      'character_dialogue',
    ) ?? undefined;

  const recentTurns = existingRecord.messages
    .slice(-6)
    .map((m) => `${m.sender === 'ceo' ? 'CEO' : agent.name}: ${m.text}`)
    .join('\n');

  const promptParts = [
    context ? serializeContextForPrompt(context) : '',
    memoryText ? `[MEMÓRIA SELETIVA]\n${memoryText}` : '',
    existingRecord.compactSummary ? `[RESUMO ANTERIOR]\n${existingRecord.compactSummary}` : '',
    recentTurns ? `[ÚLTIMOS TURNOS]\n${recentTurns}` : '',
    `[MENSAGEM DO CEO]\n${trimmedMsg}`,
  ].filter(Boolean);

  const client: AgentAIClient =
    params.client ??
    ((payload) =>
      requestStructuredAI<{
        reply: string;
        tone: string;
        memorySummary?: string;
        actionProposals?: AIActionProposal[];
      }>(payload));

  const result = await client({
    taskKind: 'character_dialogue',
    schemaKey: 'character_dialogue',
    prompt: promptParts.join('\n\n'),
    systemInstruction: buildAgentSystemInstruction(agent, state),
    context,
    model,
    thinkingLevel: 'low',
    sessionId: `agent_${state.userClubId}_${agentId}_s${state.season}`,
  });

  if (!result.ok) {
    return {
      ok: false,
      agentAI: currentAgentAI,
      error: result.error,
    };
  }

  const gatewayResult = evaluateAIActionProposals(state, result.data.actionProposals ?? []);

  const ceoMsg: AgentConversationMessage = {
    id: `msg_ceo_${Date.now()}`,
    sender: 'ceo',
    text: trimmedMsg,
    round: state.currentRound,
    season: state.season,
  };
  const agentMsg: AgentConversationMessage = {
    id: `msg_agent_${Date.now() + 1}`,
    sender: 'agent',
    text: result.data.reply,
    round: state.currentRound,
    season: state.season,
    tone: result.data.tone,
  };

  const updatedMessages = [...existingRecord.messages, ceoMsg, agentMsg].slice(-12);
  const updatedRecord: AgentConversationRecord = {
    ...existingRecord,
    messages: updatedMessages,
    compactSummary: result.data.memorySummary || existingRecord.compactSummary,
    lastUpdatedRound: state.currentRound,
    lastUpdatedSeason: state.season,
  };

  const nextAgentAI: AgentAIState = {
    version: 1,
    conversationsByAgentId: {
      ...currentAgentAI.conversationsByAgentId,
      [agentId]: updatedRecord,
    },
  };

  return {
    ok: true,
    agentAI: nextAgentAI,
    reply: result.data.reply,
    tone: result.data.tone,
    gatewayResult,
  };
}
