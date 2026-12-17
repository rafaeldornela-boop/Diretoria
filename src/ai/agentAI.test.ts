import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createNewGameState } from '../engine/seasonEngine';
import {
  createAgentAIState,
  migrateAgentAIState,
  sendAgentConversationTurn,
} from './agentAI';

describe('Etapa 2 — AgentAI (Empresários, Personalidade, Memória e Integridade)', () => {
  it('1. Gera conversa contextual com empresário usando personalidade, memória e sessionId', async () => {
    const state = createNewGameState('flamengo', undefined, { worldSeed: 202602 });
    const agentIds = Object.keys(state.negotiations?.agents ?? {});
    assert.ok(agentIds.length > 0, 'Deve existir ao menos um empresário no estado inicial');
    const agentId = agentIds[0];

    let capturedSessionId: string | undefined;
    let capturedPrompt = '';

    const res = await sendAgentConversationTurn({
      state,
      agentId,
      userMessage: 'Como está a situação do seu cliente no elenco?',
      client: async (payload) => {
        capturedSessionId = payload.sessionId;
        capturedPrompt = payload.prompt;
        return {
          ok: true,
          model: 'gemini-3.5-flash-lite',
          rawText: '{}',
          data: {
            reply: 'Presidente, meu cliente quer mais minutos em campo antes de discutirmos renovação.',
            tone: 'firme',
            memorySummary: 'Empresário pediu mais minutos para o cliente antes de renovar.',
            actionProposals: [],
          },
          usage: {
            estimatedInputTokens: 120,
            estimatedOutputTokens: 30,
            totalTokens: 150,
            latencyMs: 10,
            attempts: 1,
            model: 'gemini-3.5-flash-lite',
          },
        };
      },
    });

    assert.equal(res.ok, true);
    assert.equal(capturedSessionId, `agent_${state.userClubId}_${agentId}_s${state.season}`);
    assert.ok(capturedPrompt.includes('Como está a situação do seu cliente no elenco?'));
    if (res.ok) {
      assert.equal(res.agentAI.conversationsByAgentId[agentId].messages.length, 2);
      assert.equal(
        res.agentAI.conversationsByAgentId[agentId].compactSummary,
        'Empresário pediu mais minutos para o cliente antes de renovar.',
      );
    }
  });

  it('2. Memória do empresário sobrevive a serialização de save e migração de saves legados', async () => {
    const legacy = migrateAgentAIState(undefined);
    assert.deepEqual(legacy, createAgentAIState());

    const state = createNewGameState('flamengo', undefined, { worldSeed: 202602 });
    const agentId = Object.keys(state.negotiations?.agents ?? {})[0];

    const turn = await sendAgentConversationTurn({
      state,
      agentId,
      userMessage: 'Prometo avaliar uma valorização salarial na próxima janela.',
      client: async () => ({
        ok: true,
        model: 'gemini-3.5-flash-lite',
        rawText: '{}',
        data: {
          reply: 'Anotado, presidente. Vamos cobrar essa palavra na abertura da janela.',
          tone: 'pragmatico',
          memorySummary: 'CEO prometeu avaliar valorização salarial na próxima janela.',
        },
        usage: {
          estimatedInputTokens: 100,
          estimatedOutputTokens: 25,
          totalTokens: 125,
          latencyMs: 10,
          attempts: 1,
          model: 'gemini-3.5-flash-lite',
        },
      }),
    });

    assert.equal(turn.ok, true);
    if (turn.ok) {
      const serialized = JSON.stringify(turn.agentAI);
      const restored = migrateAgentAIState(JSON.parse(serialized));
      assert.equal(
        restored.conversationsByAgentId[agentId].compactSummary,
        'CEO prometeu avaliar valorização salarial na próxima janela.',
      );
      assert.equal(restored.conversationsByAgentId[agentId].messages.length, 2);
    }
  });

  it('3. Propaga erro honesto quando a API falha, sem simular resposta falsa', async () => {
    const state = createNewGameState('flamengo', undefined, { worldSeed: 202602 });
    const agentId = Object.keys(state.negotiations?.agents ?? {})[0];

    const res = await sendAgentConversationTurn({
      state,
      agentId,
      userMessage: 'Podemos fechar um acordo hoje?',
      client: async () => ({
        ok: false,
        error: {
          code: 'UPSTREAM_ERROR',
          message: 'Serviço Gemini indisponível.',
          statusCode: 503,
          retryable: true,
          attempts: 1,
        },
      }),
    });

    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.code, 'UPSTREAM_ERROR');
    }
  });
});
