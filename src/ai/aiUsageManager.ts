import type { AIProviderErrorCode, AIUsageLimits, AIUsageSnapshot } from './types';

export const DEFAULT_AI_USAGE_LIMITS: AIUsageLimits = {
  maxRequestsPerMinute: 15,
  maxRequestsPerDay: 200,
  maxTokensPerDay: 150_000,
  maxPromptChars: 12_000,
  duplicateCooldownMs: 3_000,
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

/**
 * Controls AI consumption, per-minute rate limits, daily request & token quotas,
 * payload size limits, and duplicate rapid-fire call prevention.
 */
export class AIUsageManager {
  private readonly limits: AIUsageLimits;
  private dayKey: string;
  private requestsToday = 0;
  private tokensToday = 0;
  private minuteTimestamps: number[] = [];
  private recentFingerprints = new Map<string, number>();

  constructor(limits?: Partial<AIUsageLimits>, nowMs = Date.now()) {
    this.limits = { ...DEFAULT_AI_USAGE_LIMITS, ...limits };
    this.dayKey = getUtcDayKey(nowMs);
  }

  private rollWindowIfNeeded(nowMs: number): void {
    const currentDay = getUtcDayKey(nowMs);
    if (currentDay !== this.dayKey) {
      this.dayKey = currentDay;
      this.requestsToday = 0;
      this.tokensToday = 0;
    }

    const oneMinuteAgo = nowMs - 60_000;
    this.minuteTimestamps = this.minuteTimestamps.filter((ts) => ts > oneMinuteAgo);

    if (this.limits.duplicateCooldownMs > 0) {
      const expireBefore = nowMs - this.limits.duplicateCooldownMs;
      for (const [fp, ts] of this.recentFingerprints.entries()) {
        if (ts <= expireBefore) {
          this.recentFingerprints.delete(fp);
        }
      }
    }
  }

  checkCanConsume(params: {
    promptChars: number;
    fingerprint?: string;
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
    nowMs?: number;
  }): void {
    const nowMs = params.nowMs ?? Date.now();
    this.rollWindowIfNeeded(nowMs);
    this.minuteTimestamps.push(nowMs);
    this.requestsToday += 1;
    this.tokensToday += Math.max(0, Math.round(params.inputTokens + params.outputTokens));
    if (params.fingerprint && this.limits.duplicateCooldownMs > 0) {
      this.recentFingerprints.set(params.fingerprint, nowMs);
    }
  }

  getSnapshot(nowMs = Date.now()): AIUsageSnapshot {
    this.rollWindowIfNeeded(nowMs);
    return {
      dayKey: this.dayKey,
      requestsLastMinute: this.minuteTimestamps.length,
      requestsToday: this.requestsToday,
      tokensToday: this.tokensToday,
      limits: { ...this.limits },
      remainingRequestsToday: Math.max(0, this.limits.maxRequestsPerDay - this.requestsToday),
      remainingTokensToday: Math.max(0, this.limits.maxTokensPerDay - this.tokensToday),
    };
  }
}
