import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createNewGameState } from '../engine/seasonEngine';
import {
  buildAgentPersonalityProfile,
  buildCoachPersonalityProfile,
  buildDirectorPersonalityProfile,
  buildJournalistPersonalityProfile,
  buildOwnerPersonalityProfile,
  buildPlayerPersonalityProfile,
  buildStaffPersonalityProfile,
} from './characterPersonality';
import {
  CharacterMemoryStore,
  collectCharacterMemorySnapshot,
  formatMemoryForPrompt,
} from './characterMemory';
import { buildAICharacterContext, serializeContextForPrompt } from './aiContextBuilder';
import { AI_RESPONSE_SCHEMAS, validateStructuredResponse } from './aiResponseValidator';
import {
  FORBIDDEN_ENGINE_MUTATIONS,
  evaluateAIActionProposals,
  evaluateSingleAIActionProposal,
} from './aiActionGateway';
import { AIUsageManager, estimateTokenCount } from './aiUsageManager';
import {
  DEFAULT_GEMINI_MODEL,
  GeminiProvider,
  SUPPORTED_GEMINI_MODELS,
  resolveGeminiModel,
} from '../../server/geminiProvider.ts';

function makeGameState() {
  return createNewGameState('flamengo', undefined, { worldSeed: 202601 });
}

describe('Phase 1 AI Infrastructure — CharacterPersonality', () => {
  it('maps real Diretoria entities into normalized personality profiles without inventing data', () => {
    const state = makeGameState();
    const club = state.clubs[state.userClubId];
    const player = state.players[club.tactics.starterIds[0]];
    const agent = Object.values(state.negotiations!.agents)[0];
    const staffMember = state.owner.staff[0];

    const playerProfile = buildPlayerPersonalityProfile(player);
    assert.equal(playerProfile.role, 'player');
    assert.equal(playerProfile.entityId, player.id);
    assert.equal(playerProfile.displayName, player.name);
    assert.equal(playerProfile.sourceArchetype, player.personality.archetype);
    assert.ok(playerProfile.motivations.includes(player.ambition));

    const coachProfile = buildCoachPersonalityProfile(state.owner.coach);
    assert.equal(coachProfile.role, 'coach');
    assert.equal(coachProfile.displayName, state.owner.coach.name);
    assert.equal(coachProfile.traits.estiloTatico, state.owner.coach.style);

    const directorProfile = buildDirectorPersonalityProfile(state.owner.sportingDirector);
    assert.equal(directorProfile.role, 'sporting_director');
    assert.equal(directorProfile.displayName, state.owner.sportingDirector.name);

    const staffProfile = buildStaffPersonalityProfile(staffMember);
    assert.equal(staffProfile.role, 'staff');
    assert.equal(staffProfile.traits.cargo, staffMember.role);

    const agentProfile = buildAgentPersonalityProfile(agent);
    assert.equal(agentProfile.role, 'agent');
    assert.equal(agentProfile.traits.agencia, agent.agencyName);

    const journalistProfile = buildJournalistPersonalityProfile('Portal Mercado FC');
    assert.equal(journalistProfile.role, 'journalist');
    assert.equal(journalistProfile.traits.veiculo, 'Portal Mercado FC');

    const ownerProfile = buildOwnerPersonalityProfile(state.owner);
    assert.equal(ownerProfile.role, 'owner');
    assert.equal(ownerProfile.displayName, state.owner.name);
  });
});

describe('Phase 1 AI Infrastructure — CharacterMemory', () => {
  it('collects real bounded memories/relationships and supports serializable CharacterMemoryStore', () => {
    const state = makeGameState();
    const club = state.clubs[state.userClubId];
    const player = state.players[club.tactics.starterIds[0]];

    const store = new CharacterMemoryStore(4);
    for (let i = 1; i <= 6; i++) {
      store.add({
        id: `custom_mem_${i}`,
        characterRole: 'player',
        characterId: player.id,
        season: 1,
        round: i,
        category: 'conversa',
        summary: `Conversa contextual #${i} sobre papel no elenco`,
        sentiment: 'positivo',
        importance: 7,
        source: 'ai_memory',
      });
    }
    // Capacity strictly bounded to 4 and deduplicated
    assert.equal(store.list({ role: 'player', entityId: player.id }, 10).length, 4);

    // Serialize & hydrate round-trip
    const serialized = store.serialize();
    const hydrated = CharacterMemoryStore.hydrate(serialized, 4);
    assert.equal(hydrated.list({ role: 'player', entityId: player.id }, 10).length, 4);

    const snapshot = collectCharacterMemorySnapshot(
      state,
      { role: 'player', entityId: player.id },
      { maxRecords: 6, memoryStore: hydrated },
    );
    assert.equal(snapshot.characterId, player.id);
    assert.ok(snapshot.records.length >= 4 && snapshot.records.length <= 6);
    assert.ok(snapshot.keyRelationships.some((r) => r.relationType === 'Treinador'));

    const lines = formatMemoryForPrompt(snapshot, 3);
    assert.ok(lines.length >= 1 && lines.length <= 6);
  });
});

describe('Phase 1 AI Infrastructure — AIContextBuilder', () => {
  it('builds minimal task-scoped contexts from real GameState and respects prompt size budget', () => {
    const state = makeGameState();
    const beforeSnapshot = JSON.stringify({
      season: state.season,
      round: state.currentRound,
      balance: state.clubs[state.userClubId].balance,
    });
    const club = state.clubs[state.userClubId];
    const player = state.players[club.tactics.starterIds[0]];

    // Dialogue context does NOT include unnecessary tactical/market blocks
    const dialogueCtx = buildAICharacterContext(
      state,
      { role: 'player', entityId: player.id },
      'character_dialogue',
    )!;
    assert.ok(dialogueCtx);
    assert.equal(dialogueCtx.character.name, player.name);
    assert.equal(dialogueCtx.tacticalContext, undefined);
    assert.equal(dialogueCtx.marketContext, undefined);

    // Tactical context for coach DOES include tacticalContext
    const coachCtx = buildAICharacterContext(
      state,
      { role: 'coach', entityId: 'coach' },
      'tactical_analysis',
    )!;
    assert.ok(coachCtx.tacticalContext);
    assert.equal(coachCtx.tacticalContext!.formation, club.tactics.formation);

    // Market advisory DOES include marketContext
    const directorCtx = buildAICharacterContext(
      state,
      { role: 'sporting_director', entityId: 'sporting_director' },
      'market_advisory',
    )!;
    assert.ok(directorCtx.marketContext);
    assert.equal(directorCtx.marketContext!.transferWindowOpen, true);

    // Non-existent entity returns null (never invents fictional character)
    assert.equal(
      buildAICharacterContext(state, { role: 'player', entityId: 'does_not_exist' }, 'character_dialogue'),
      null,
    );

    // Prompt serialization respects maxChars cap
    const compactPrompt = serializeContextForPrompt(dialogueCtx, 500);
    assert.ok(compactPrompt.length <= 500);
    assert.ok(compactPrompt.includes(player.name));

    // Read-only invariant
    assert.equal(
      JSON.stringify({
        season: state.season,
        round: state.currentRound,
        balance: state.clubs[state.userClubId].balance,
      }),
      beforeSnapshot,
    );
  });
});

describe('Phase 1 AI Infrastructure — AIResponseValidator', () => {
  it('validates compliant JSON responses and rejects malformed or schema-violating outputs', () => {
    const validRaw = JSON.stringify({
      reply: 'Presidente, agradeço a confiança e vou trabalhar forte pelos minutos em campo.',
      tone: 'profissional',
      summaryForMemory: 'Alinhamento positivo sobre oportunidades no elenco.',
      proposedActions: [
        {
          type: 'propose_contextual_memory',
          rationale: 'Registrar compromisso profissional da conversa.',
        },
      ],
    });
    const okRes = validateStructuredResponse(validRaw, AI_RESPONSE_SCHEMAS.character_dialogue);
    assert.equal(okRes.ok, true);
    assert.equal(okRes.issues.length, 0);

    // Fenced JSON is cleanly unwrapped
    const fencedRes = validateStructuredResponse(
      `\`\`\`json\n{"status":"ok","engineBoundaryAcknowledged":true,"summary":"Conectado."}\n\`\`\``,
      AI_RESPONSE_SCHEMAS.health_probe,
    );
    assert.equal(fencedRes.ok, true);

    // Invalid JSON rejected
    assert.equal(
      validateStructuredResponse('not json at all', AI_RESPONSE_SCHEMAS.health_probe).ok,
      false,
    );

    // Missing required field & forbidden additional property rejected
    const badSchemaRes = validateStructuredResponse(
      JSON.stringify({ status: 'ok', extraHack: true }),
      AI_RESPONSE_SCHEMAS.health_probe,
    );
    assert.equal(badSchemaRes.ok, false);
    assert.ok(badSchemaRes.issues.length >= 2);
  });
});

describe('Phase 1 AI Infrastructure — AIActionGateway (Engine Integrity)', () => {
  it('blocks every forbidden direct engine mutation and validates advisory proposals read-only', () => {
    const state = makeGameState();
    const userClub = state.clubs[state.userClubId];
    const balanceBefore = userClub.balance;

    // Every forbidden direct mutation must be rejected with blockedAsForbiddenMutation=true
    for (const forbidden of FORBIDDEN_ENGINE_MUTATIONS) {
      const res = evaluateSingleAIActionProposal(state, {
        type: forbidden,
        rationale: 'Tentativa direta de alterar o motor do jogo.',
      });
      assert.equal(res.approved, false, `${forbidden} MUST be blocked`);
      assert.equal(res.blockedAsForbiddenMutation, true);
    }

    // Pattern-matched sneaky mutation attempts must also be blocked
    const sneaky = evaluateSingleAIActionProposal(state, {
      type: 'force_transfer_immediately',
      rationale: 'Forçar transferência ignorando regras.',
    });
    assert.equal(sneaky.approved, false);
    assert.equal(sneaky.blockedAsForbiddenMutation, true);

    // Valid advisory proposals pass validation without mutating state
    const externalPlayer = Object.values(state.players).find(
      (p) => p.clubId !== null && p.clubId !== state.userClubId,
    )!;
    const batch = evaluateAIActionProposals(state, [
      {
        type: 'propose_tactical_adjustment',
        rationale: 'Compactar linhas diante de adversário veloz.',
        payload: { formation: '4-4-2', mentality: 'equilibrada' },
      },
      {
        type: 'flag_scouting_target',
        targetEntityId: externalPlayer.id,
        rationale: 'Perfil aderente à carência do setor.',
      },
      {
        type: 'propose_tactical_adjustment',
        rationale: 'Formação inexistente.',
        payload: { formation: '9-0-1' },
      },
    ]);

    assert.equal(batch.mutatedGameState, false);
    assert.equal(batch.approvedProposals.length, 2);
    assert.equal(batch.rejectedProposals.length, 1);
    assert.equal(state.clubs[state.userClubId].balance, balanceBefore);
  });
});

describe('Phase 1 AI Infrastructure — AIUsageManager', () => {
  it('enforces per-minute rate limits, daily quotas, token budgets, payload cap, and duplicate cooldown', () => {
    const baseTime = Date.UTC(2026, 5, 10, 12, 0, 0);
    const manager = new AIUsageManager(
      {
        maxRequestsPerMinute: 2,
        maxRequestsPerDay: 3,
        maxTokensPerDay: 1000,
        maxPromptChars: 400,
        duplicateCooldownMs: 5000,
      },
      baseTime,
    );

    assert.ok(estimateTokenCount('Diretoria') >= 2);

    // Payload cap
    const huge = manager.checkCanConsume({ promptChars: 500, nowMs: baseTime });
    assert.equal(huge.allowed, false);
    assert.equal(huge.errorCode, 'PAYLOAD_TOO_LARGE');

    // First valid call + duplicate cooldown check
    assert.equal(manager.checkCanConsume({ promptChars: 100, fingerprint: 'fp1', nowMs: baseTime }).allowed, true);
    manager.recordUsage({ inputTokens: 100, outputTokens: 100, fingerprint: 'fp1', nowMs: baseTime });

    const dup = manager.checkCanConsume({ promptChars: 100, fingerprint: 'fp1', nowMs: baseTime + 1000 });
    assert.equal(dup.allowed, false);
    assert.equal(dup.errorCode, 'RATE_LIMITED');

    // Second call within same minute allowed with different fingerprint
    assert.equal(
      manager.checkCanConsume({ promptChars: 100, fingerprint: 'fp2', nowMs: baseTime + 2000 }).allowed,
      true,
    );
    manager.recordUsage({ inputTokens: 150, outputTokens: 150, fingerprint: 'fp2', nowMs: baseTime + 2000 });

    // Third call within same minute hits per-minute rate limit
    const rateLimited = manager.checkCanConsume({
      promptChars: 100,
      fingerprint: 'fp3',
      nowMs: baseTime + 3000,
    });
    assert.equal(rateLimited.allowed, false);
    assert.equal(rateLimited.errorCode, 'RATE_LIMITED');

    // After 61s, minute window clears; consume remaining daily token budget -> hits TOKEN_BUDGET_EXCEEDED
    manager.recordUsage({ inputTokens: 250, outputTokens: 240, fingerprint: 'fp3', nowMs: baseTime + 61_000 });
    const dailyExceeded = manager.checkCanConsume({
      promptChars: 80,
      fingerprint: 'fp4',
      nowMs: baseTime + 125_000,
    });
    assert.equal(dailyExceeded.allowed, false);
    assert.equal(dailyExceeded.errorCode, 'DAILY_QUOTA_EXCEEDED');

    // Next UTC day resets daily counters cleanly
    const nextDay = baseTime + 24 * 60 * 60 * 1000;
    assert.equal(manager.checkCanConsume({ promptChars: 80, fingerprint: 'fp4', nowMs: nextDay }).allowed, true);
    assert.equal(manager.getSnapshot(nextDay).requestsToday, 0);
  });
});

describe('Phase 1 AI Infrastructure — GeminiProvider (Model Resolution, Retries, Timeout & Strict Errors)', () => {
  it('resolves supported models and blocks deprecated models', () => {
    const defaultRes = resolveGeminiModel('');
    assert.equal(defaultRes.ok, true);
    if (defaultRes.ok) {
      assert.equal(defaultRes.model, 'gemini-3.5-flash-lite');
    }
    assert.equal(DEFAULT_GEMINI_MODEL, 'gemini-3.5-flash-lite');
    assert.equal(resolveGeminiModel('gemini-3.5-flash-lite').ok, true);
    assert.equal(resolveGeminiModel('gemini-4-hydrogen').ok, true);
    assert.equal(resolveGeminiModel('gemini-4-neon').ok, true);
    assert.ok(SUPPORTED_GEMINI_MODELS.includes(DEFAULT_GEMINI_MODEL));

    // Deprecated models MUST be rejected
    assert.equal(resolveGeminiModel('gemini-1.5-flash').ok, false);
    assert.equal(resolveGeminiModel('gemini-2.0-flash').ok, false);
    assert.equal(resolveGeminiModel('gemini-pro').ok, false);
  });

  it('returns MISSING_API_KEY error instead of fake/simulated responses when unconfigured', async () => {
    const provider = new GeminiProvider({ apiKey: '' });
    assert.equal(provider.isConfigured(), false);
    const res = await provider.generateStructured({
      prompt: 'Teste',
      schema: AI_RESPONSE_SCHEMAS.health_probe,
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.code, 'MISSING_API_KEY');
      assert.equal(res.error.statusCode, 503);
    }
  });

  it('retries transient errors with controlled attempts and validates structured JSON output', async () => {
    let calls = 0;
    const provider = new GeminiProvider(
      { maxRetries: 2, retryBaseDelayMs: 5, timeoutMs: 2000 },
      async () => {
        calls += 1;
        if (calls === 1) {
          const err = new Error('503 Service Unavailable') as Error & { status?: number };
          err.status = 503;
          throw err;
        }
        return {
          interactionId: 'int_test_123',
          outputText: JSON.stringify({
            status: 'ok',
            engineBoundaryAcknowledged: true,
            summary: 'Infraestrutura operacional.',
          }),
        };
      },
    );

    const res = await provider.generateStructured<{
      status: string;
      engineBoundaryAcknowledged: boolean;
      summary: string;
    }>({
      prompt: 'Health check',
      schema: AI_RESPONSE_SCHEMAS.health_probe,
    });

    assert.equal(res.ok, true);
    assert.equal(calls, 2);
    if (res.ok) {
      assert.equal(res.data.status, 'ok');
      assert.equal(res.data.engineBoundaryAcknowledged, true);
      assert.equal(res.usage.attempts, 2);
    }
  });

  it('does NOT retry non-retryable 403 permission errors and aborts hung requests on timeout', async () => {
    let authCalls = 0;
    const authFailProvider = new GeminiProvider(
      { maxRetries: 2, retryBaseDelayMs: 5, timeoutMs: 1000 },
      async () => {
        authCalls += 1;
        const err = new Error('PERMISSION_DENIED') as Error & { status?: number };
        err.status = 403;
        throw err;
      },
    );
    const authRes = await authFailProvider.generateStructured({
      prompt: 'Auth test',
      schema: AI_RESPONSE_SCHEMAS.health_probe,
    });
    assert.equal(authRes.ok, false);
    assert.equal(authCalls, 1);
    if (!authRes.ok) {
      assert.equal(authRes.error.code, 'PERMISSION_DENIED');
      assert.equal(authRes.error.statusCode, 403);
    }

    const slowProvider = new GeminiProvider(
      { maxRetries: 0, timeoutMs: 40 },
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 250));
        return { outputText: '{}' };
      },
    );
    const timeoutRes = await slowProvider.generateStructured({
      prompt: 'Timeout test',
      schema: AI_RESPONSE_SCHEMAS.health_probe,
    });
    assert.equal(timeoutRes.ok, false);
    if (!timeoutRes.ok) {
      assert.equal(timeoutRes.error.code, 'TIMEOUT');
      assert.equal(timeoutRes.error.statusCode, 504);
    }
  });

  it('fails fast with HTTP 429 RATE_LIMITED without retrying when daily Free Tier quota is exhausted', async () => {
    let quotaCalls = 0;
    const quotaProvider = new GeminiProvider(
      { maxRetries: 2, retryBaseDelayMs: 5, timeoutMs: 2000 },
      async () => {
        quotaCalls += 1;
        const err = new Error(
          '429 Rate limit exceeded for model gemini-4-hydrogen (limit: 20 requests per day on Free Tier).',
        ) as Error & { status?: number };
        err.status = 429;
        throw err;
      },
    );

    const quotaRes = await quotaProvider.generateStructured({
      prompt: 'Quota test',
      schema: AI_RESPONSE_SCHEMAS.health_probe,
    });
    assert.equal(quotaRes.ok, false);
    assert.equal(quotaCalls, 1);
    if (!quotaRes.ok) {
      assert.equal(quotaRes.error.code, 'RATE_LIMITED');
      assert.equal(quotaRes.error.statusCode, 429);
      assert.equal(quotaRes.error.retryable, false);
      assert.equal(quotaRes.error.attempts, 1);
    }

    // Transient per-minute 429 retries cleanly under GeminiProvider control and still surfaces HTTP 429 (never 504 timeout)
    let burstCalls = 0;
    const burstProvider = new GeminiProvider(
      { maxRetries: 1, retryBaseDelayMs: 5, timeoutMs: 2000 },
      async () => {
        burstCalls += 1;
        const err = new Error('429 RESOURCE_EXHAUSTED: Too many requests per minute') as Error & {
          status?: number;
        };
        err.status = 429;
        throw err;
      },
    );
    const burstRes = await burstProvider.generateStructured({
      prompt: 'Burst 429 test',
      schema: AI_RESPONSE_SCHEMAS.health_probe,
    });
    assert.equal(burstRes.ok, false);
    assert.equal(burstCalls, 2);
    if (!burstRes.ok) {
      assert.equal(burstRes.error.code, 'RATE_LIMITED');
      assert.equal(burstRes.error.statusCode, 429);
      assert.equal(burstRes.error.attempts, 2);
    }
  });
});
