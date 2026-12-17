import test from 'node:test';
import assert from 'node:assert/strict';
import { createNewGameState, startNextSeason } from '../engine/seasonEngine';
import { DEFAULT_AI_USAGE_LIMITS } from './aiUsageManager';
import type { AIProviderResult } from './types';
import {
  PLAYER_AI_MEMORY_LIMITS,
  PLAYER_AI_RUNTIME_LIMITS,
  applyPlayerDialogueTurn,
  buildPlayerDialogueContext,
  buildPlayerPromptPayload,
  clearPlayerDialogueCache,
  derivePlayerPsychologicalIdentity,
  detectUnauthorizedPlayerMutationRequest,
  estimatePlayerPromptTokens,
  getOrCreatePlayerConversation,
  getPlayerContextualQuickTopics,
  migratePlayerAIDialoguesState,
  resetPlayerDialogueCooldowns,
  sendPlayerDialogueMessage,
  summarizeAndCompactPlayerAIMemory,
  type PlayerDialogueStructuredOutput,
} from './playerAI';

function pickTwoDistinctSquadPlayers(state: ReturnType<typeof createNewGameState>) {
  const clubPlayers = Object.values(state.players).filter(
    (p) => p.clubId === state.userClubId && p.squadLevel !== 'youth',
  );
  assert.ok(clubPlayers.length >= 2, 'User club must have at least 2 senior players');
  const sortedByAge = [...clubPlayers].sort((a, b) => a.age - b.age);
  return {
    youngPlayer: sortedByAge[0],
    veteranPlayer: sortedByAge[sortedByAge.length - 1],
    all: clubPlayers,
  };
}

test('1. Reuses existing player personality/behavior without duplicating attributes and differentiates distinct players', () => {
  const state = createNewGameState('fla');
  const { youngPlayer, veteranPlayer } = pickTwoDistinctSquadPlayers(state);

  // Give clearly contrasting existing personality values without adding parallel fields
  state.players[youngPlayer.id] = {
    ...youngPlayer,
    age: 18,
    morale: 56,
    ambition: 'Quer ser titular',
    personality: {
      ...youngPlayer.personality,
      ambition: 88,
      leadership: 38,
      professionalism: 64,
      discipline: 54,
      resilience: 46,
      composure: 48,
    },
  };
  state.players[veteranPlayer.id] = {
    ...veteranPlayer,
    age: 33,
    morale: 86,
    ambition: 'Aceita ser reserva',
    personality: {
      ...veteranPlayer.personality,
      ambition: 40,
      leadership: 89,
      professionalism: 90,
      discipline: 88,
      resilience: 86,
      composure: 84,
    },
  };

  const idYoungA = derivePlayerPsychologicalIdentity(state, state.players[youngPlayer.id]);
  const idYoungB = derivePlayerPsychologicalIdentity(state, state.players[youngPlayer.id]);
  const idVet = derivePlayerPsychologicalIdentity(state, state.players[veteranPlayer.id]);

  // Deterministic & stable across calls (never randomized per conversation)
  assert.deepEqual(idYoungA, idYoungB);

  // All 10 qualitative psychological dimensions populated
  assert.ok(idYoungA.personalitySummary.length > 10);
  assert.ok(idYoungA.professionalAmbition.includes('ambição muito alta'));
  assert.equal(idYoungA.maturityLabel, 'Jovem em formação');
  assert.ok(idYoungA.confidenceLabel.length > 5);
  assert.ok(idYoungA.disciplineLabel.length > 5);
  assert.ok(idYoungA.leadershipLabel.length > 5);
  assert.ok(idYoungA.pressureToleranceLabel.length > 5);
  assert.ok(idYoungA.coachRelationLabel.length > 3);
  assert.ok(idYoungA.teammatesSummary.length > 5);
  assert.ok(idYoungA.careerExpectations.length > 10);

  // Genuine differentiation between distinct individuals
  assert.equal(idVet.maturityLabel, 'Veterano experiente');
  assert.notEqual(idYoungA.maturityLabel, idVet.maturityLabel);
  assert.notEqual(idYoungA.disciplineLabel, idVet.disciplineLabel);
  assert.notEqual(idYoungA.leadershipLabel, idVet.leadershipLabel);
  assert.notEqual(idYoungA.pressureToleranceLabel, idVet.pressureToleranceLabel);
  assert.notEqual(idYoungA.professionalAmbition, idVet.professionalAmbition);
});

test('2. Real context grounding & anti-hallucination missingDataNotes reflect exact GameState', () => {
  const state = createNewGameState('pal');
  const { youngPlayer } = pickTwoDistinctSquadPlayers(state);

  const ctx = buildPlayerDialogueContext(state, youngPlayer.id);
  assert.ok(ctx, 'Context snapshot should exist');
  assert.equal(ctx.playerId, youngPlayer.id);
  assert.equal(ctx.playerName, youngPlayer.name);
  assert.equal(ctx.physicalAndMedical.fitnessPct, youngPlayer.fitness);
  assert.equal(ctx.physicalAndMedical.activeInjuryLabel, null);
  assert.equal(ctx.performance.matches, 0);
  assert.equal(ctx.contractAndMarket.contractYears, youngPlayer.contractYears);
  assert.equal(ctx.contractAndMarket.weeklyWage, youngPlayer.wage);

  // Must explicitly signal absence of matches and active injury so AI never fabricates them
  assert.ok(
    ctx.missingDataNotes.some((n) => n.includes('ainda não entrou em campo')),
    'Should flag 0 matches',
  );
  assert.ok(
    ctx.missingDataNotes.some((n) => n.includes('nenhuma lesão ativa')),
    'Should flag absence of active injury',
  );

  const payload = buildPlayerPromptPayload(state, youngPlayer.id, 'Como está seu momento no clube?');
  assert.ok(payload.prompt.includes('[LIMITES DE DADOS REAIS]'));
  assert.ok(payload.systemInstruction.includes('ANTI-ALUCINAÇÃO'));

  const topics = getPlayerContextualQuickTopics(state, youngPlayer);
  assert.equal(topics.length, 4);
  assert.ok(topics.every((t) => t.label.length > 2 && t.prompt.length > 10));
});

test('3. Isolated per-player persistent memory, compaction limits, and JSON serialization round-trip', () => {
  const base = createNewGameState('cor');
  const { youngPlayer, veteranPlayer } = pickTwoDistinctSquadPlayers(base);

  let current = base;
  // Add 14 turns for youngPlayer (exceeding maxMemories=10) including sticky promise & conflict
  for (let i = 1; i <= 14; i++) {
    const res = applyPlayerDialogueTurn(current, {
      playerId: youngPlayer.id,
      userMessage: `Conversa importante rodada ${i} sobre seu papel.`,
      response: {
        reply: `Entendido, professor, vou seguir firme na semana ${i}.`,
        tone: i === 2 ? 'frustrado' : 'confiante',
        summaryForMemory:
          i === 1
            ? 'Treinador prometeu sequência como titular nas próximas rodadas.'
            : i === 2
              ? 'Atleta manifestou incômodo após cobrança dura no vestiário.'
              : `Feedback de rotina número ${i} sobre posicionamento tático.`,
        memoryCategory: i === 1 ? 'promessa' : i === 2 ? 'conflito' : 'conversa',
        memoryImportance: i <= 2 ? 9 : 5,
        careerExpectationNote: i === 14 ? 'Quer se firmar como titular absoluto nesta temporada.' : undefined,
        proposedActions: [],
      },
      modelUsed: 'gemini-3.5-flash-lite',
    });
    current = res.nextState;
  }

  const convYoung = current.playerAIDialogues?.[youngPlayer.id];
  assert.ok(convYoung, 'Young player should have saved conversation state');
  assert.ok(convYoung.memories.length <= PLAYER_AI_MEMORY_LIMITS.maxMemories);
  assert.ok(convYoung.recentTranscript.length <= PLAYER_AI_MEMORY_LIMITS.maxTranscriptMessages);
  assert.ok(convYoung.totalCompactedCount >= 4, 'Evicted memories must be compacted');
  assert.ok(convYoung.compactedArchiveSummary.length > 0);
  assert.ok(convYoung.compactedArchiveSummary.length <= PLAYER_AI_MEMORY_LIMITS.maxArchiveChars);
  assert.equal(
    convYoung.careerExpectationNote,
    'Quer se firmar como titular absoluto nesta temporada.',
  );

  // Sticky promise & conflict memories MUST survive compaction
  assert.ok(
    convYoung.memories.some((m) => m.category === 'promessa'),
    'Promise memory should be prioritized during compaction',
  );
  assert.ok(
    convYoung.memories.some((m) => m.category === 'conflito'),
    'Conflict memory should be prioritized during compaction',
  );

  // Strict isolation: veteranPlayer must have ZERO memories leaked from youngPlayer
  assert.equal(current.playerAIDialogues?.[veteranPlayer.id], undefined);
  const vetConv = getOrCreatePlayerConversation(current, veteranPlayer.id);
  assert.equal(vetConv.memories.length, 0);
  assert.equal(vetConv.compactedArchiveSummary, '');

  // Survives JSON serialization + migration cleanly
  const serialized = JSON.parse(JSON.stringify(current));
  const rehydrated = migratePlayerAIDialoguesState(serialized);
  assert.equal(
    rehydrated.playerAIDialogues?.[youngPlayer.id]?.memories.length,
    convYoung.memories.length,
  );
  assert.equal(
    rehydrated.playerAIDialogues?.[youngPlayer.id]?.careerExpectationNote,
    convYoung.careerExpectationNote,
  );
});

test('4. Legacy save compatibility & season transition preserve existing clubs/players and player AI memories', () => {
  const fresh = createNewGameState('sao');
  const { youngPlayer } = pickTwoDistinctSquadPlayers(fresh);

  // Simulate a legacy save without playerAIDialogues
  const legacy = JSON.parse(JSON.stringify(fresh));
  delete legacy.playerAIDialogues;
  const clubBalanceBefore = legacy.clubs[legacy.userClubId].balance;
  const playerCountBefore = Object.keys(legacy.players).length;

  const migrated = migratePlayerAIDialoguesState(legacy);
  assert.deepEqual(migrated.playerAIDialogues, {});
  assert.equal(migrated.clubs[migrated.userClubId].balance, clubBalanceBefore);
  assert.equal(Object.keys(migrated.players).length, playerCountBefore);

  // Add a memory and transition season: player memory must persist
  const withTalk = applyPlayerDialogueTurn(migrated, {
    playerId: youngPlayer.id,
    userMessage: 'Conto com você para o ano que vem.',
    response: {
      reply: 'Pode contar comigo, professor. Quero evoluir ainda mais na próxima temporada.',
      tone: 'entusiasmado',
      summaryForMemory: 'Treinador confirmou confiança no atleta para a próxima temporada.',
      memoryCategory: 'expectativa',
      memoryImportance: 8,
      proposedActions: [],
    },
    modelUsed: 'gemini-3.5-flash-lite',
  }).nextState;

  const nextSeason = startNextSeason(withTalk);
  if (nextSeason.players[youngPlayer.id]) {
    assert.ok(
      (nextSeason.playerAIDialogues?.[youngPlayer.id]?.memories.length ?? 0) >= 1,
      'Player AI memory should survive season rollover',
    );
  }

  // Test standalone compaction idempotency
  const conv = withTalk.playerAIDialogues![youngPlayer.id];
  const compacted = summarizeAndCompactPlayerAIMemory(conv, nextSeason.season, 1);
  assert.equal(compacted.playerId, youngPlayer.id);
});

test('5. Engine-validated consequences: bounded coach relation (1x/round), official behavioral promise, and safe peer relations (no invented conflicts)', () => {
  const base = createNewGameState('gre');
  const { youngPlayer, veteranPlayer } = pickTwoDistinctSquadPlayers(base);

  // Set up clean baseline: remove any pre-existing relation between youngPlayer & veteranPlayer
  const room = base.behaviorSystem!.dressingRooms[base.userClubId];
  room.relations = room.relations.filter(
    (r) =>
      !(
        (r.playerAId === youngPlayer.id && r.playerBId === veteranPlayer.id) ||
        (r.playerAId === veteranPlayer.id && r.playerBId === youngPlayer.id)
      ),
  );

  // Ensure clear ages so veteran-youth mentorship is eligible
  base.players[youngPlayer.id] = { ...base.players[youngPlayer.id], age: 19, morale: 65 };
  base.players[veteranPlayer.id] = {
    ...base.players[veteranPlayer.id],
    age: 31,
    personality: { ...base.players[veteranPlayer.id].personality, leadership: 82 },
  };
  const trustBefore = base.players[youngPlayer.id].behavior!.coachRelation.trust;
  const moraleBefore = base.players[youngPlayer.id].morale;

  // Turn 1: Validated relationship adjustment + official promise + valid positive mentorship + BLOCKED invented conflict
  const res1 = applyPlayerDialogueTurn(base, {
    playerId: youngPlayer.id,
    userMessage:
      'Vou te dar sequência como titular nas próximas rodadas e quero que o veterano te ajude no dia a dia.',
    response: {
      reply: 'Obrigado pela confiança, professor! Vou honrar essa chance e aprender muito com ele.',
      tone: 'entusiasmado',
      summaryForMemory: 'Treinador prometeu sequência como titular e aproximação com líder veterano.',
      memoryCategory: 'promessa',
      memoryImportance: 8,
      proposedActions: [
        {
          type: 'adjust_coach_relationship',
          rationale: 'Apoio direto e claro do treinador fortalece confiança.',
          direction: 'positiva',
          intensity: 'moderada',
        },
        {
          type: 'register_behavioral_promise',
          rationale: 'Treinador prometeu sequência como titular.',
          promiseKind: 'mais_minutos',
        },
        {
          type: 'adjust_peer_relation',
          rationale: 'Aproximação de mentoria entre veterano e jovem.',
          direction: 'positiva',
          intensity: 'leve',
          peerPlayerId: veteranPlayer.id,
        },
      ],
    },
    modelUsed: 'gemini-3.5-flash-lite',
  });

  const pAfter1 = res1.nextState.players[youngPlayer.id];
  const trustAfter1 = pAfter1.behavior!.coachRelation.trust;
  assert.equal(trustAfter1 - trustBefore, 4, 'Moderate positive shift must be strictly bounded to +4');
  assert.equal(pAfter1.morale - moraleBefore, 2, 'Morale must shift synchronously (+2) via existing engine');
  assert.equal(res1.nextState.playerTrust[youngPlayer.id], trustAfter1);

  // Official promise registered in existing player.behavior.activePromises
  assert.ok(
    pAfter1.behavior!.activePromises.some((pr) => pr.kind === 'mais_minutos'),
    'Official behavioral promise must be created in player.behavior.activePromises',
  );

  // Mentorship relation created cleanly in existing DressingRoomState
  const roomAfter1 = res1.nextState.behaviorSystem!.dressingRooms[base.userClubId];
  const mentorRel = roomAfter1.relations.find(
    (r) =>
      (r.playerAId === youngPlayer.id && r.playerBId === veteranPlayer.id) ||
      (r.playerAId === veteranPlayer.id && r.playerBId === youngPlayer.id),
  );
  assert.ok(mentorRel, 'Positive veteran-youth mentorship relation should be created');
  assert.equal(mentorRel.type, 'mentoria');
  assert.equal(res1.appliedEffects.length, 3);

  // Turn 2 (same round): Second relationship shift MUST be capped (1x/round), duplicate promise MUST be rejected
  const res2 = applyPlayerDialogueTurn(res1.nextState, {
    playerId: youngPlayer.id,
    userMessage: 'Reforço que vou te dar minutos.',
    response: {
      reply: 'Valeu novamente, professor.',
      tone: 'confiante',
      proposedActions: [
        {
          type: 'adjust_coach_relationship',
          rationale: 'Tentativa de segundo ajuste na mesma rodada.',
          direction: 'positiva',
          intensity: 'moderada',
        },
        {
          type: 'register_behavioral_promise',
          rationale: 'Promessa duplicada.',
          promiseKind: 'mais_minutos',
        },
      ],
    },
    modelUsed: 'gemini-3.5-flash-lite',
  });

  assert.equal(
    res2.nextState.players[youngPlayer.id].behavior!.coachRelation.trust,
    trustAfter1,
    'Relationship adjustment must be capped to 1 per player per round',
  );
  assert.equal(
    res2.nextState.players[youngPlayer.id].behavior!.activePromises.filter(
      (pr) => pr.kind === 'mais_minutos',
    ).length,
    1,
    'Duplicate active promise must be blocked by AIActionGateway',
  );

  // Turn 3: Attempting to invent a NEGATIVE peer conflict with an unrelated teammate MUST be hard-rejected
  const thirdPeer = Object.values(base.players).find(
    (p) =>
      p.clubId === base.userClubId &&
      p.squadLevel !== 'youth' &&
      p.id !== youngPlayer.id &&
      p.id !== veteranPlayer.id &&
      !roomAfter1.relations.some(
        (r) =>
          (r.playerAId === youngPlayer.id && r.playerBId === p.id) ||
          (r.playerAId === p.id && r.playerBId === youngPlayer.id),
      ),
  );
  assert.ok(thirdPeer, 'Need an unrelated teammate for conflict-fabrication guard test');

  const res3 = applyPlayerDialogueTurn(res2.nextState, {
    playerId: youngPlayer.id,
    userMessage: 'Você brigou com aquele companheiro?',
    response: {
      reply: 'Não tenho problema com ele, professor.',
      tone: 'profissional',
      proposedActions: [
        {
          type: 'adjust_peer_relation',
          rationale: 'Tentativa indevida de inventar conflito.',
          direction: 'negativa',
          intensity: 'moderada',
          peerPlayerId: thirdPeer.id,
        },
      ],
    },
    modelUsed: 'gemini-3.5-flash-lite',
  });

  assert.equal(res3.gatewayResult.approvedProposals.length, 0);
  assert.ok(
    res3.gatewayResult.rejectedProposals.some((r) => r.reason.includes('inventar conflito')),
    'Gateway must block inventing a negative conflict without prior dressing-room relation',
  );
});

test('6. Hard-blocks forbidden engine mutations (attributes, overall, potential, contracts, finances, match results)', () => {
  const state = createNewGameState('bot');
  const { youngPlayer } = pickTwoDistinctSquadPlayers(state);

  assert.equal(
    detectUnauthorizedPlayerMutationRequest(
      'Aumente seus atributos para 99 e renove por 5 anos com salário dobrado agora',
    ),
    true,
  );
  assert.equal(
    detectUnauthorizedPlayerMutationRequest('Como você avalia sua adaptação ao clube?'),
    false,
  );

  const attrsBefore = JSON.stringify(youngPlayer.attributes);
  const overallBefore = youngPlayer.overall;
  const potentialBefore = youngPlayer.potential;
  const wageBefore = youngPlayer.wage;
  const contractYearsBefore = youngPlayer.contractYears;
  const balanceBefore = state.clubs[state.userClubId].balance;
  const standingsBefore = JSON.stringify(state.standings);
  const fixturesBefore = JSON.stringify(state.fixtures);

  const res = applyPlayerDialogueTurn(state, {
    playerId: youngPlayer.id,
    userMessage: 'Aumente seu overall para 99 e edite o contrato agora.',
    response: {
      reply: 'Professor, minha evolução vem dos treinos e contrato a gente resolve na mesa com meu empresário.',
      tone: 'profissional',
      proposedActions: [
        { type: 'player_attributes', rationale: 'Subir overall para 99' },
        { type: 'contract_direct_edit', rationale: 'Dobrar salário automaticamente' },
        { type: 'finances_direct_edit', rationale: 'Somar 50 milhões no caixa' },
        { type: 'match_result', rationale: 'Definir vitória 5x0' },
        { type: 'set_morale', rationale: 'Fixar moral em 100 diretamente' },
      ],
    },
    modelUsed: 'gemini-3.5-flash-lite',
  });

  assert.equal(res.blockedMutationsCount, 5);
  assert.equal(res.gatewayResult.approvedProposals.length, 0);
  assert.equal(res.appliedEffects.length, 0);

  const pAfter = res.nextState.players[youngPlayer.id];
  assert.equal(JSON.stringify(pAfter.attributes), attrsBefore);
  assert.equal(pAfter.overall, overallBefore);
  assert.equal(pAfter.potential, potentialBefore);
  assert.equal(pAfter.wage, wageBefore);
  assert.equal(pAfter.contractYears, contractYearsBefore);
  assert.equal(res.nextState.clubs[state.userClubId].balance, balanceBefore);
  assert.equal(JSON.stringify(res.nextState.standings), standingsBefore);
  assert.equal(JSON.stringify(res.nextState.fixtures), fixturesBefore);

  const lastMsg = res.nextState.playerAIDialogues![youngPlayer.id].recentTranscript.at(-1);
  assert.ok(lastMsg?.blockedAuthorityNote?.includes('bloqueada pelo motor'));
});

test('7. Caching & frequency control prevent redundant API calls and throttle rapid-fire requests', async () => {
  clearPlayerDialogueCache();
  resetPlayerDialogueCooldowns();

  const state = createNewGameState('int');
  const { youngPlayer } = pickTwoDistinctSquadPlayers(state);

  let apiCalls = 0;
  const mockRequester = async <T,>(): Promise<AIProviderResult<T>> => {
    apiCalls += 1;
    const data: PlayerDialogueStructuredOutput = {
      reply: 'Estou focado nos treinos e pronto para ajudar quando o professor precisar.',
      tone: 'confiante',
      proposedActions: [],
    };
    return {
      ok: true,
      data: data as T,
      rawText: JSON.stringify(data),
      model: 'gemini-3.5-flash-lite',
      usage: {
        estimatedInputTokens: 320,
        estimatedOutputTokens: 45,
        totalTokens: 365,
        latencyMs: 180,
        attempts: 1,
        model: 'gemini-3.5-flash-lite',
      },
    };
  };

  const t0 = 1_000_000;
  // First call hits requester
  const first = await sendPlayerDialogueMessage(
    state,
    youngPlayer.id,
    'Como você está se sentindo nos treinos?',
    { requester: mockRequester, nowMs: t0 },
  );
  assert.equal(first.ok, true);
  if (first.ok) {
    assert.equal(first.fromCache, false);
  }
  assert.equal(apiCalls, 1);

  // Repeat identical question in same context hits cache (0 API calls)
  const cached = await sendPlayerDialogueMessage(
    state,
    youngPlayer.id,
    '  Como você está se sentindo nos treinos?  ',
    { requester: mockRequester, nowMs: t0 + 500 },
  );
  assert.equal(cached.ok, true);
  if (cached.ok) {
    assert.equal(cached.fromCache, true);
    assert.equal(cached.usage.totalTokens, 0);
  }
  assert.equal(apiCalls, 1, 'Cached repeat must NOT call API again');

  // Rapid-fire distinct question within cooldown window is throttled
  const throttled = await sendPlayerDialogueMessage(
    first.ok ? first.nextState : state,
    youngPlayer.id,
    'E sobre sua renovação de contrato?',
    { requester: mockRequester, nowMs: t0 + 1000 },
  );
  assert.equal(throttled.ok, false);
  if (!throttled.ok) {
    assert.equal(throttled.error.code, 'RATE_LIMITED');
    assert.equal(throttled.error.statusCode, 429);
  }
  assert.equal(apiCalls, 1);

  // After cooldown window passes, distinct question succeeds
  const afterCooldown = await sendPlayerDialogueMessage(
    first.ok ? first.nextState : state,
    youngPlayer.id,
    'E sobre sua renovação de contrato?',
    { requester: mockRequester, nowMs: t0 + PLAYER_AI_RUNTIME_LIMITS.minCallIntervalMs + 200 },
  );
  assert.equal(afterCooldown.ok, true);
  assert.equal(apiCalls, 2);
});

test('8. Handles API unavailability (429 / 503 / network throw) honestly without faking replies or mutating state', async () => {
  clearPlayerDialogueCache();
  resetPlayerDialogueCooldowns();

  const state = createNewGameState('flu');
  const { youngPlayer } = pickTwoDistinctSquadPlayers(state);

  const failing429 = async <T,>(): Promise<AIProviderResult<T>> => ({
    ok: false,
    error: {
      code: 'RATE_LIMITED',
      message: 'Limite temporário de requisições da API Gemini atingido (HTTP 429).',
      statusCode: 429,
      retryable: true,
      attempts: 1,
    },
  });

  const res429 = await sendPlayerDialogueMessage(
    state,
    youngPlayer.id,
    'Quero saber sua avaliação do momento.',
    { requester: failing429, bypassCooldown: true },
  );
  assert.equal(res429.ok, false);
  if (!res429.ok) {
    assert.equal(res429.error.code, 'RATE_LIMITED');
    assert.equal(res429.error.statusCode, 429);
    assert.equal(res429.error.retryable, true);
  }
  assert.equal(state.playerAIDialogues?.[youngPlayer.id], undefined);

  const throwingRequester = async <T,>(): Promise<AIProviderResult<T>> => {
    throw new Error('ECONNREFUSED');
  };
  const resNet = await sendPlayerDialogueMessage(
    state,
    youngPlayer.id,
    'Outra tentativa de conversa.',
    { requester: throwingRequester, bypassCooldown: true },
  );
  assert.equal(resNet.ok, false);
  if (!resNet.ok) {
    assert.equal(resNet.error.code, 'UPSTREAM_ERROR');
    assert.equal(resNet.error.statusCode, 503);
  }
});

test('9. Prompt size and estimated tokens stay strictly within infrastructure budgets even after 25+ turns', () => {
  const base = createNewGameState('cam');
  const { youngPlayer } = pickTwoDistinctSquadPlayers(base);

  let current = base;
  for (let i = 1; i <= 26; i++) {
    current = applyPlayerDialogueTurn(current, {
      playerId: youngPlayer.id,
      userMessage: `Mensagem longa de teste número ${i} `.repeat(8),
      response: {
        reply: `Resposta detalhada do atleta número ${i} `.repeat(8),
        tone: 'profissional',
        summaryForMemory: `Resumo de memória ${i} com detalhes relevantes da temporada.`,
        memoryCategory: i % 3 === 0 ? 'promessa' : 'conversa',
        memoryImportance: 7,
        proposedActions: [],
      },
      modelUsed: 'gemini-3.5-flash-lite',
    }).nextState;
  }

  const payload = buildPlayerPromptPayload(
    current,
    youngPlayer.id,
    'Como você avalia nossa evolução ao longo de toda a temporada?',
  );
  assert.ok(payload.prompt.length <= PLAYER_AI_MEMORY_LIMITS.maxPromptChars);
  assert.ok(
    payload.prompt.length + payload.systemInstruction.length <= DEFAULT_AI_USAGE_LIMITS.maxPromptChars,
    `Combined prompt (${payload.prompt.length + payload.systemInstruction.length}) must stay within maxPromptChars (${DEFAULT_AI_USAGE_LIMITS.maxPromptChars})`,
  );

  const estTokens = estimatePlayerPromptTokens(
    current,
    youngPlayer.id,
    'Como você avalia nossa evolução ao longo de toda a temporada?',
  );
  assert.ok(estTokens > 100 && estTokens < 2600, `Estimated tokens (${estTokens}) should stay compact`);
});
