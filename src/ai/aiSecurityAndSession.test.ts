import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GeminiProvider } from '../../server/geminiProvider.ts';
import {
  AISessionManager,
  sanitizePromptInput,
  sanitizeSessionId,
} from '../../server/aiSessionManager.ts';
import { AIUsageManager, type AIUsagePersistenceAdapter } from './aiUsageManager.ts';
import { evaluateSingleAIActionProposal } from './aiActionGateway.ts';
import { getSchemaByKey } from './aiResponseValidator.ts';

describe('Etapa 1 — Estabilização, Segurança, Sessões e Persistência de IA', () => {
  it('1. Chave ausente retorna API_KEY_MISSING sem simular resposta', async () => {
    const provider = new GeminiProvider({ apiKey: '' });
    assert.equal(provider.isConfigured(), false);
    const res = await provider.generateStructured({
      prompt: 'Teste de chave ausente',
      schema: getSchemaByKey('health_probe'),
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.code, 'MISSING_API_KEY');
      assert.equal(res.error.statusCode, 503);
    }
  });

  it('2. Chave inválida retorna INVALID_API_KEY sem retentativas', async () => {
    let calls = 0;
    const provider = new GeminiProvider({ apiKey: 'invalid-key', maxRetries: 2 }, async () => {
      calls += 1;
      const err = new Error('API_KEY_INVALID') as Error & { status?: number };
      err.status = 401;
      throw err;
    });
    const res = await provider.generateStructured({
      prompt: 'Teste de chave inválida',
      schema: getSchemaByKey('health_probe'),
    });
    assert.equal(res.ok, false);
    assert.equal(calls, 1);
    if (!res.ok) {
      assert.equal(res.error.code, 'INVALID_API_KEY');
      assert.equal(res.error.retryable, false);
    }
  });

  it('3. API indisponível retorna UPSTREAM_ERROR sem quebrar o chamador', async () => {
    const provider = new GeminiProvider(
      { apiKey: 'test-key', maxRetries: 1, retryBaseDelayMs: 5 },
      async () => {
        const err = new Error('503 Service Unavailable') as Error & { status?: number };
        err.status = 503;
        throw err;
      },
    );
    const res = await provider.generateStructured({
      prompt: 'Teste indisponibilidade',
      schema: getSchemaByKey('health_probe'),
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.code, 'UPSTREAM_ERROR');
      assert.equal(res.error.statusCode, 503);
    }
  });

  it('4. Resposta malformada é rejeitada pelo validador de schema', async () => {
    const provider = new GeminiProvider({ apiKey: 'test-key', maxRetries: 0 }, async () => ({
      outputText: '{malformed-json',
    }));
    const res = await provider.generateStructured({
      prompt: 'Teste JSON malformado',
      schema: getSchemaByKey('health_probe'),
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.code, 'INVALID_RESPONSE');
    }
  });

  it('5. Timeout aborta requisição travada e retorna TIMEOUT', async () => {
    const provider = new GeminiProvider(
      { apiKey: 'test-key', timeoutMs: 30, maxRetries: 0 },
      async () =>
        new Promise((resolve) => {
          setTimeout(() => resolve({ outputText: '{"status":"ok"}' }), 200);
        }),
    );
    const res = await provider.generateStructured({
      prompt: 'Teste timeout',
      schema: getSchemaByKey('health_probe'),
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.code, 'TIMEOUT');
      assert.equal(res.error.statusCode, 504);
    }
  });

  it('6. Excesso de requisições e concorrência são bloqueados pelo AIUsageManager', () => {
    const now = 1_700_000_000_000;
    const manager = new AIUsageManager(
      {
        maxRequestsPerMinute: 10,
        maxRequestsPerSessionPerMinute: 2,
        maxConcurrentRequests: 1,
        duplicateCooldownMs: 0,
      },
      now,
    );

    assert.equal(manager.acquireConcurrencySlot(), true);
    const concurrentBlocked = manager.checkCanConsume({ promptChars: 100, nowMs: now });
    assert.equal(concurrentBlocked.allowed, false);
    assert.equal(concurrentBlocked.errorCode, 'RATE_LIMITED');
    manager.releaseConcurrencySlot();

    manager.recordUsage({ inputTokens: 50, outputTokens: 20, sessionId: 'sess_1', nowMs: now });
    manager.recordUsage({ inputTokens: 50, outputTokens: 20, sessionId: 'sess_1', nowMs: now + 10 });
    const sessionBlocked = manager.checkCanConsume({
      promptChars: 100,
      sessionId: 'sess_1',
      nowMs: now + 20,
    });
    assert.equal(sessionBlocked.allowed, false);
    assert.equal(sessionBlocked.errorCode, 'RATE_LIMITED');
  });

  it('7 & 8. Sessões diferentes e contextos de personagens diferentes são isolados', () => {
    assert.equal(sanitizeSessionId('press_int_flamengo_1'), 'press_int_flamengo_1');
    assert.equal(sanitizeSessionId('invalid session!@#'), undefined);
    assert.equal(sanitizePromptInput('Olá\x00\x07 mundo', 50), 'Olá mundo');

    const sessions = new AISessionManager();
    const s1 = sessions.touchSession({
      sessionId: 'player_flamengo_10',
      characterRole: 'player',
      characterId: '10',
      taskKind: 'player_dialogue',
    });
    const s2 = sessions.touchSession({
      sessionId: 'president_flamengo',
      characterRole: 'owner',
      characterId: 'owner',
      taskKind: 'president_dialogue',
    });

    assert.equal(s1.characterId, '10');
    assert.equal(s2.characterId, 'owner');
    assert.equal(sessions.getActiveCount(), 2);
  });

  it('9. Tentativas de executar ações não autorizadas no motor são bloqueadas pelo AIActionGateway', () => {
    const decision = evaluateSingleAIActionProposal(
      {} as never,
      {
        type: 'set_match_score',
        reason: 'Alterar placar',
      } as never,
    );
    assert.equal(decision.approved, false);
    assert.match(decision.reason, /inválid|proibid|bloquead|não autorizad/i);
  });

  it('10. Falhas de persistência não interrompem o AIUsageManager', () => {
    const brokenPersistence: AIUsagePersistenceAdapter = {
      load() {
        throw new Error('Disk read error');
      },
      save() {
        throw new Error('Disk full');
      },
    };
    const manager = new AIUsageManager(undefined, Date.now(), brokenPersistence);
    manager.recordUsage({ inputTokens: 100, outputTokens: 50, model: 'gemini-3.5-flash-lite' });
    manager.recordFailure({
      code: 'UPSTREAM_ERROR',
      statusCode: 503,
      retryable: true,
      taskKind: 'character_dialogue',
    });
    const snap = manager.getSnapshot();
    assert.equal(snap.requestsToday, 1);
    assert.equal(snap.failedRequestsToday, 1);
  });
});
