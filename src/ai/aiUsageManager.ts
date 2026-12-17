import type {
  AIProviderErrorCode,
  AITaskKind,
  AIUsageFailureRecord,
  AIUsageLimits,
  AIUsageSnapshot,
  GeminiModelId,
} from './types';

export const DEFAULT_AI_USAGE_LIMITS: AIUsageLimits = {
  maxRequestsPerMinute: 15,
  maxRequestsPerDay: 200,
  maxTokensPerDay: 150_000,
  maxPromptChars: 12_000,
  duplicateCooldownMs: 3_000,
  maxConcurrentRequests: 4,
  maxRequestsPerSessionPerMinute: 10,
};

/**
 * Conservative token estimator (~4 chars per token in Portuguese/JSON).
 */
export function estimateTokenCount(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

function getUtcDayKey(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export interface AIUsageCheckResult {
  allowed: boolean;
  errorCode?: AIProviderErrorCode;
  message?: string;
  retryAfterMs?: number;
  estimatedInputTokens: number;
}

export interface AIUsagePersistedState {
  dayKey: string;
  requestsToday: number;
  tokensToday: number;
  inputTokensToday: number;
  outputTokensToday: number;
  failedRequestsToday: number;
  retriesToday: number;
  byModel: Record<string, { requests: number; inputTokens: number; outputTokens: number }>;
  byTaskKind: Record<string, { requests: number; inputTokens: number; outputTokens: number }>;
}

export interface AIUsagePersistenceAdapter {
  load(): AIUsagePersistedState | null;
  save(state: AIUsagePersistedState): void;
}

/**
 * Controls AI consumption, per-minute & per-session rate limits, daily request & token quotas,
 * payload size limits, concurrency caps, failure tracking, and duplicate rapid-fire call prevention.
 */
export class AIUsageManager {
  private readonly limits: AIUsageLimits;
  private readonly persistence?: AIUsagePersistenceAdapter;
  private dayKey: string;
  private requestsToday = 0;
  private tokensToday = 0;
  private inputTokensToday = 0;
  private outputTokensToday = 0;
  private failedRequestsToday = 0;
  private retriesToday = 0;
  private activeRequests = 0;
  private minuteTimestamps: number[] = [];
  private sessionMinuteTimestamps = new Map<string, number[]>();
  private recentFingerprints = new Map<string, number>();
  private byModel: Record<string, { requests: number; inputTokens: number; outputTokens: number }> = {};
  private byTaskKind: Record<string, { requests: number; inputTokens: number; outputTokens: number }> = {};
  private recentFailures: AIUsageFailureRecord[] = [];

  constructor(
    limits?: Partial<AIUsageLimits>,
    nowMs = Date.now(),
    persistence?: AIUsagePersistenceAdapter,
  ) {
    this.limits = { ...DEFAULT_AI_USAGE_LIMITS, ...limits };
    this.dayKey = getUtcDayKey(nowMs);
    this.persistence = persistence;

    if (this.persistence) {
      try {
        const loaded = this.persistence.load();
        if (loaded && loaded.dayKey === this.dayKey) {
          this.requestsToday = loaded.requestsToday ?? 0;
          this.tokensToday = loaded.tokensToday ?? 0;
          this.inputTokensToday = loaded.inputTokensToday ?? 0;
          this.outputTokensToday = loaded.outputTokensToday ?? 0;
          this.failedRequestsToday = loaded.failedRequestsToday ?? 0;
          this.retriesToday = loaded.retriesToday ?? 0;
          this.byModel = loaded.byModel ?? {};
          this.byTaskKind = loaded.byTaskKind ?? {};
        }
      } catch {
        // Persistence load failure must never crash AI usage tracking
      }
    }
  }

  private persistSafely(): void {
    if (!this.persistence) return;
    try {
      this.persistence.save({
        dayKey: this.dayKey,
        requestsToday: this.requestsToday,
        tokensToday: this.tokensToday,
        inputTokensToday: this.inputTokensToday,
        outputTokensToday: this.outputTokensToday,
        failedRequestsToday: this.failedRequestsToday,
        retriesToday: this.retriesToday,
        byModel: this.byModel,
        byTaskKind: this.byTaskKind,
      });
    } catch {
      // Persistence write failure must never interrupt gameplay
    }
  }

  private rollWindowIfNeeded(nowMs: number): void {
    const currentDay = getUtcDayKey(nowMs);
    if (currentDay !== this.dayKey) {
      this.dayKey = currentDay;
      this.requestsToday = 0;
      this.tokensToday = 0;
      this.inputTokensToday = 0;
      this.outputTokensToday = 0;
      this.failedRequestsToday = 0;
      this.retriesToday = 0;
      this.byModel = {};
      this.byTaskKind = {};
      this.recentFailures = [];
    }

    const oneMinuteAgo = nowMs - 60_000;
    this.minuteTimestamps = this.minuteTimestamps.filter((ts) => ts > oneMinuteAgo);

    for (const [sid, timestamps] of this.sessionMinuteTimestamps.entries()) {
      const filtered = timestamps.filter((ts) => ts > oneMinuteAgo);
      if (filtered.length === 0) {
        this.sessionMinuteTimestamps.delete(sid);
      } else {
        this.sessionMinuteTimestamps.set(sid, filtered);
      }
    }

    if (this.limits.duplicateCooldownMs > 0) {
      const expireBefore = nowMs - this.limits.duplicateCooldownMs;
      for (const [fp, ts] of this.recentFingerprints.entries()) {
        if (ts <= expireBefore) {
          this.recentFingerprints.delete(fp);
        }
      }
    }
  }

  acquireConcurrencySlot(): boolean {
    const maxConcurrent = this.limits.maxConcurrentRequests ?? 4;
    if (this.activeRequests >= maxConcurrent) {
      return false;
    }
    this.activeRequests += 1;
    return true;
  }

  releaseConcurrencySlot(): void {
    this.activeRequests = Math.max(0, this.activeRequests - 1);
  }

  checkCanConsume(params: {
    promptChars: number;
    fingerprint?: string;
    sessionId?: string;
    nowMs?: number;
  }): AIUsageCheckResult {
    const nowMs = params.nowMs ?? Date.now();
    this.rollWindowIfNeeded(nowMs);

    const estimatedInputTokens = Math.max(1, Math.ceil(params.promptChars / 4));

    if (params.promptChars > this.limits.maxPromptChars) {
      return {
        allowed: false,
        errorCode: 'PAYLOAD_TOO_LARGE',
        message: `Contexto/prompt excede o limite configurado (${this.limits.maxPromptChars} caracteres).`,
        estimatedInputTokens,
      };
    }

    if (params.fingerprint && this.limits.duplicateCooldownMs > 0) {
      const prevTs = this.recentFingerprints.get(params.fingerprint);
      if (prevTs !== undefined && nowMs - prevTs < this.limits.duplicateCooldownMs) {
        return {
          allowed: false,
          errorCode: 'RATE_LIMITED',
          message: 'Chamada duplicada detectada em intervalo muito curto. Aguarde alguns segundos.',
          retryAfterMs: this.limits.duplicateCooldownMs - (nowMs - prevTs),
          estimatedInputTokens,
        };
      }
    }

    const maxConcurrent = this.limits.maxConcurrentRequests ?? 4;
    if (this.activeRequests >= maxConcurrent) {
      return {
        allowed: false,
        errorCode: 'RATE_LIMITED',
        message: `Limite de concorrência (${maxConcurrent} requisições simultâneas) atingido. Aguarde.`,
        retryAfterMs: 1500,
        estimatedInputTokens,
      };
    }

    if (params.sessionId && this.limits.maxRequestsPerSessionPerMinute) {
      const sessionTs = this.sessionMinuteTimestamps.get(params.sessionId) ?? [];
      if (sessionTs.length >= this.limits.maxRequestsPerSessionPerMinute) {
        const oldest = sessionTs[0] ?? nowMs;
        const retryAfterMs = Math.max(1000, 60_000 - (nowMs - oldest));
        return {
          allowed: false,
          errorCode: 'RATE_LIMITED',
          message: `Limite por sessão (${this.limits.maxRequestsPerSessionPerMinute} chamadas/min) atingido.`,
          retryAfterMs,
          estimatedInputTokens,
        };
      }
    }

    if (this.minuteTimestamps.length >= this.limits.maxRequestsPerMinute) {
      const oldest = this.minuteTimestamps[0] ?? nowMs;
      const retryAfterMs = Math.max(1000, 60_000 - (nowMs - oldest));
      return {
        allowed: false,
        errorCode: 'RATE_LIMITED',
        message: `Limite de ${this.limits.maxRequestsPerMinute} chamadas por minuto atingido.`,
        retryAfterMs,
        estimatedInputTokens,
      };
    }

    if (this.requestsToday >= this.limits.maxRequestsPerDay) {
      return {
        allowed: false,
        errorCode: 'DAILY_QUOTA_EXCEEDED',
        message: `Cota diária de ${this.limits.maxRequestsPerDay} chamadas de IA atingida.`,
        estimatedInputTokens,
      };
    }

    if (this.tokensToday + estimatedInputTokens > this.limits.maxTokensPerDay) {
      return {
        allowed: false,
        errorCode: 'TOKEN_BUDGET_EXCEEDED',
        message: `Orçamento diário de tokens (${this.limits.maxTokensPerDay}) atingido.`,
        estimatedInputTokens,
      };
    }

    return { allowed: true, estimatedInputTokens };
  }

  recordUsage(params: {
    inputTokens: number;
    outputTokens: number;
    fingerprint?: string;
    sessionId?: string;
    model?: GeminiModelId;
    taskKind?: AITaskKind;
    attempts?: number;
    nowMs?: number;
  }): void {
    const nowMs = params.nowMs ?? Date.now();
    this.rollWindowIfNeeded(nowMs);
    this.minuteTimestamps.push(nowMs);

    if (params.sessionId) {
      const list = this.sessionMinuteTimestamps.get(params.sessionId) ?? [];
      list.push(nowMs);
      this.sessionMinuteTimestamps.set(params.sessionId, list);
    }

    const inTok = Math.max(0, Math.round(params.inputTokens));
    const outTok = Math.max(0, Math.round(params.outputTokens));

    this.requestsToday += 1;
    this.inputTokensToday += inTok;
    this.outputTokensToday += outTok;
    this.tokensToday += inTok + outTok;

    if (params.attempts && params.attempts > 1) {
      this.retriesToday += params.attempts - 1;
    }

    if (params.model) {
      const entry = this.byModel[params.model] ?? { requests: 0, inputTokens: 0, outputTokens: 0 };
      entry.requests += 1;
      entry.inputTokens += inTok;
      entry.outputTokens += outTok;
      this.byModel[params.model] = entry;
    }

    if (params.taskKind) {
      const entry = this.byTaskKind[params.taskKind] ?? { requests: 0, inputTokens: 0, outputTokens: 0 };
      entry.requests += 1;
      entry.inputTokens += inTok;
      entry.outputTokens += outTok;
      this.byTaskKind[params.taskKind] = entry;
    }

    if (params.fingerprint && this.limits.duplicateCooldownMs > 0) {
      this.recentFingerprints.set(params.fingerprint, nowMs);
    }

    this.persistSafely();
  }

  recordFailure(params: {
    code: AIProviderErrorCode;
    statusCode: number;
    retryable: boolean;
    taskKind?: AITaskKind;
    model?: GeminiModelId;
    attempts?: number;
    nowMs?: number;
  }): void {
    const nowMs = params.nowMs ?? Date.now();
    this.rollWindowIfNeeded(nowMs);
    this.failedRequestsToday += 1;
    if (params.attempts && params.attempts > 1) {
      this.retriesToday += params.attempts - 1;
    }
    this.recentFailures.unshift({
      timestamp: new Date(nowMs).toISOString(),
      code: params.code,
      statusCode: params.statusCode,
      taskKind: params.taskKind,
      model: params.model,
      retryable: params.retryable,
    });
    if (this.recentFailures.length > 20) {
      this.recentFailures.length = 20;
    }
    this.persistSafely();
  }

  getSnapshot(nowMs = Date.now()): AIUsageSnapshot {
    this.rollWindowIfNeeded(nowMs);
    return {
      dayKey: this.dayKey,
      requestsLastMinute: this.minuteTimestamps.length,
      requestsToday: this.requestsToday,
      tokensToday: this.tokensToday,
      inputTokensToday: this.inputTokensToday,
      outputTokensToday: this.outputTokensToday,
      failedRequestsToday: this.failedRequestsToday,
      retriesToday: this.retriesToday,
      activeRequests: this.activeRequests,
      activeSessionsCount: this.sessionMinuteTimestamps.size,
      byModel: { ...this.byModel },
      byTaskKind: { ...this.byTaskKind },
      recentFailures: [...this.recentFailures],
      limits: { ...this.limits },
      remainingRequestsToday: Math.max(0, this.limits.maxRequestsPerDay - this.requestsToday),
      remainingTokensToday: Math.max(0, this.limits.maxTokensPerDay - this.tokensToday),
    };
  }
}
