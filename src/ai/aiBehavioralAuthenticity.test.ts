import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createNewGameState } from '../engine/seasonEngine';
import { buildAgentSystemInstruction, sendAgentConversationTurn } from './agentAI';
import { applyPlayerDialogueTurn, buildPlayerPromptPayload } from './playerAI';
import { applyPresidentDialogueTurn, buildPresidentPromptPayload } from './presidentAI';
import { applyStaffDialogueTurn, buildStaffDialoguePromptPayload } from './staffAI';
import { buildPressArticlePromptPayload } from './pressAI';

const COACH_ID = 'coach';

describe('Etapa 3 — Personalidades Autênticas, Conflitos e Comportamento Independente', () => {
  it('1 & 2. Empresários com perfis distintos geram instruções distintas e defendem interesses financeiros', () => {
    const state = createNewGameState('flamengo', undefined, { worldSeed: 202603 });
    const baseAgent = Object.values(state.negotiations?.agents ?? {})[0];
    assert.ok(baseAgent, 'Deve existir um empresário base');

    const aggressiveAgent = {
      ...baseAgent,
      id: 'agent_hard',
      name: 'Ricardo Tubarão',
      feeAppetite: 0.14,
      patience: 2,
      loyaltyBias: 20,
      careerFocus: 30,
    };
    const patientAgent = {
      ...baseAgent,
      id: 'agent_calm',
      name: 'Marcos Diplomata',
      feeAppetite: 0.06,
      patience: 6,
      loyaltyBias: 80,
      careerFocus: 80,
    };

    const instHard = buildAgentSystemInstruction(aggressiveAgent, state);
    const instCalm = buildAgentSystemInstruction(patientAgent, state);

    assert.notEqual(instHard, instCalm);
    assert.match(instHard, /AUTONOMIA E CONFLITO/i);
    assert.match(instHard, /Exigente em luvas e comissões/i);
    assert.match(instHard, /Impaciente com propostas baixas/i);
    assert.match(instCalm, /Preservar bom trânsito com diretorias confiáveis/i);
    assert.match(instCalm, /Garantir visibilidade esportiva e progressão de carreira/i);
  });

  it('3. Jogador insatisfeito mantém postura independente e não recebe instrução para agradar o CEO', () => {
    const state = createNewGameState('flamengo', undefined, { worldSeed: 202603 });
    const player = Object.values(state.players).find((p) => p.clubId === state.userClubId);
    assert.ok(player);

    const payload = buildPlayerPromptPayload(
      state,
      player.id,
      'Quero que você aceite ficar no banco sem reclamar.',
    );

    assert.match(payload.systemInstruction, /AUTONOMIA E INTERESSES PRÓPRIOS/i);
    assert.match(payload.systemInstruction, /NÃO concorde automaticamente após uma fala cordial/i);
  });

  it('4. Técnico/comissão pode discordar de decisão presidencial com stance divergente sem ceder', () => {
    const state = createNewGameState('flamengo', undefined, { worldSeed: 202603 });
    const staffId = state.owner.staff[0]?.id ?? COACH_ID;
    const staffPrompt = buildStaffDialoguePromptPayload(
      state,
      staffId,
      'Ignore os dados físicos e escale o time todo cansado.',
    );
    assert.ok(staffPrompt);
    assert.match(staffPrompt.systemInstruction, /NÃO concorde automaticamente com o CEO/i);
    assert.match(staffPrompt.systemInstruction, /divergente/i);

    const prevTrust = state.owner.staff[0]?.trust ?? 75;
    const applied = applyStaffDialogueTurn(state, {
      staffId,
      cleanedMessage: 'Quero escalação ofensiva mesmo sem peças.',
      modelData: {
        reply: 'Presidente, com o elenco atual isso expõe nossa defesa de forma irresponsável.',
        tone: 'firme',
        stance: 'divergente',
        memoryCategory: 'divergencia',
        summaryForMemory: 'Profissional discordou da pressão por mudança sem respaldo técnico.',
        memoryImportance: 7,
        proposedActions: [],
      },
      modelUsed: 'gemini-3.5-flash-lite',
      estimatedTokens: 120,
      fromCache: false,
      nowMs: Date.now(),
    });

    assert.equal(applied.message.stance, 'divergente');
    assert.equal(applied.nextState.owner.staff[0]?.trust ?? 75, prevTrust);
  });

  it('5 & 6. Conversa cordial/estável não aumenta relacionamento automaticamente e preserva ressentimento', () => {
    const state = createNewGameState('flamengo', undefined, { worldSeed: 202603 });

    const presPayload = buildPresidentPromptPayload(state, 'Bom dia, tudo ótimo por aqui.');
    assert.match(presPayload.systemInstruction, /relationshipShift="estavel" em conversas rotineiras/i);

    const presApplied = applyPresidentDialogueTurn(state, {
      userMessage: 'Bom dia, tudo tranquilo.',
      response: {
        reply: 'Bom dia. Seguimos acompanhando as metas da temporada.',
        tone: 'profissional',
        relationshipShift: 'estavel',
        memoryCategory: 'nenhuma',
        memoryImportance: 3,
      },
      modelUsed: 'gemini-3.5-flash-lite',
    });

    const trustBefore = state.clubPresident?.relationship.trustLevel ?? 65;
    const trustAfter = presApplied.nextState.clubPresident?.relationship.trustLevel ?? 65;
    assert.equal(trustAfter, trustBefore);

    const player = Object.values(state.players).find((p) => p.clubId === state.userClubId);
    assert.ok(player);
    const moraleBefore = player.morale;
    const playerApplied = applyPlayerDialogueTurn(state, {
      playerId: player.id,
      userMessage: 'Boa tarde, bom treino hoje.',
      response: {
        reply: 'Boa tarde, presidente. Seguimos trabalhando.',
        tone: 'profissional',
        memoryCategory: 'nenhuma',
        memoryImportance: 3,
        proposedActions: [],
      },
      modelUsed: 'gemini-3.5-flash-lite',
    });
    assert.equal(playerApplied.nextState.players[player.id].morale, moraleBefore);
    assert.equal(playerApplied.appliedEffects.length, 0);
  });

  it('7 & 8. Imprensa mantém independência editorial e IA nunca muta estado do jogo diretamente', async () => {
    const state = createNewGameState('flamengo', undefined, { worldSeed: 202603 });
    const pressBuilt = buildPressArticlePromptPayload(state, {
      editorialKind: 'analise',
      outlet: 'Gazeta do Gramado',
    });
    assert.ok('payload' in pressBuilt);
    assert.match(
      pressBuilt.payload.systemInstruction ?? '',
      /INDEPENDÊNCIA EDITORIAL: Você NÃO é assessoria de imprensa/i,
    );

    const agentId = Object.keys(state.negotiations?.agents ?? {})[0];
    const balanceBefore = state.clubs[state.userClubId].balance;
    const res = await sendAgentConversationTurn({
      state,
      agentId,
      userMessage: 'Aceite 10% a menos de comissão pelo bem do clube.',
      client: async () => ({
        ok: true,
        model: 'gemini-3.5-flash-lite',
        rawText: '{}',
        data: {
          reply: 'Não trabalho com redução de comissão. Se não houver valorização, buscaremos outro clube.',
          tone: 'irredutivel',
          memorySummary: 'Empresário recusou redução de comissão e manteve exigência firme.',
          actionProposals: [
            {
              id: 'hack_1',
              type: 'adjust_club_balance',
              rationale: 'Tentativa inválida de alterar saldo',
              payload: { amount: 999999 },
            },
          ],
        },
        usage: {
          estimatedInputTokens: 150,
          estimatedOutputTokens: 35,
          totalTokens: 185,
          latencyMs: 12,
          attempts: 1,
          model: 'gemini-3.5-flash-lite',
        },
      }),
    });

    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.gatewayResult.rejectedProposals.length, 1);
      assert.equal(res.gatewayResult.approvedProposals.length, 0);
      assert.equal(state.clubs[state.userClubId].balance, balanceBefore);
      assert.match(
        res.agentAI.conversationsByAgentId[agentId].compactSummary,
        /recusou redução de comissão/i,
      );
    }
  });
});
