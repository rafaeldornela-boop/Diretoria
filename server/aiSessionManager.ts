import fs from 'node:fs';
import path from 'node:path';
import type { AICharacterRole, AITaskKind } from '../src/ai/types.ts';
import type { AIUsagePersistedState, AIUsagePersistenceAdapter } from '../src/ai/aiUsageManager.ts';

const SESSION_ID_REGEX = /^[a-zA-Z0-9_:-]{1,128}$/;

export function sanitizeSessionId(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || !SESSION_ID_REGEX.test(trimmed)) return undefined;
  return trimmed;
}

export function sanitizePromptInput(raw: string, maxChars: number): string {
  // Strip dangerous ASCII control characters while preserving newlines and tabs
  // eslint-disable-next-line no-control-regex
  const cleaned = raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim();
  return cleaned.length <= maxChars ? cleaned : cleaned.slice(0, maxChars);
}

export interface AISessionRecord {
  sessionId: string;
  characterRole?: AICharacterRole;
  characterId?: string;
  lastTaskKind?: AITaskKind;
  turnCount: number;
  createdAtMs: number;
  lastSeenMs: number;
}

/**
 * Bounded in-memory session registry for associating AI requests with
 * character/player sessions without storing raw conversation transcripts externally.
 */
export class AISessionManager {
  private readonly sessions = new Map<string, AISessionRecord>();
  private readonly maxSessions: number;
  private readonly ttlMs: number;

  constructor(options?: { maxSessions?: number; ttlMs?: number }) {
    this.maxSessions = options?.maxSessions ?? 500;
    this.ttlMs = options?.ttlMs ?? 2 * 60 * 60 * 1000; // 2 hours
  }

  private pruneExpired(nowMs: number): void {
    const expireBefore = nowMs - this.ttlMs;
    for (const [id, rec] of this.sessions.entries()) {
      if (rec.lastSeenMs < expireBefore) {
        this.sessions.delete(id);
      }
    }
    if (this.sessions.size > this.maxSessions) {
      const sorted = [...this.sessions.entries()].sort((a, b) => a[1].lastSeenMs - b[1].lastSeenMs);
      const toDelete = sorted.length - this.maxSessions;
      for (let i = 0; i < toDelete; i++) {
        this.sessions.delete(sorted[i][0]);
      }
    }
  }

  touchSession(params: {
    sessionId: string;
    characterRole?: AICharacterRole;
    characterId?: string;
    taskKind?: AITaskKind;
    nowMs?: number;
  }): AISessionRecord {
    const nowMs = params.nowMs ?? Date.now();
    this.pruneExpired(nowMs);

    const existing = this.sessions.get(params.sessionId);
    if (existing) {
      existing.lastSeenMs = nowMs;
      existing.turnCount += 1;
      if (params.characterRole) existing.characterRole = params.characterRole;
      if (params.characterId) existing.characterId = params.characterId;
      if (params.taskKind) existing.lastTaskKind = params.taskKind;
      return { ...existing };
    }

    const created: AISessionRecord = {
      sessionId: params.sessionId,
      characterRole: params.characterRole,
      characterId: params.characterId,
      lastTaskKind: params.taskKind,
      turnCount: 1,
      createdAtMs: nowMs,
      lastSeenMs: nowMs,
    };
    this.sessions.set(params.sessionId, created);
    return { ...created };
  }

  getSession(sessionId: string, nowMs = Date.now()): AISessionRecord | undefined {
    this.pruneExpired(nowMs);
    const rec = this.sessions.get(sessionId);
    return rec ? { ...rec } : undefined;
  }

  getActiveCount(nowMs = Date.now()): number {
    this.pruneExpired(nowMs);
    return this.sessions.size;
  }
}

/**
 * Lightweight file-backed persistence adapter for AIUsageManager so daily
 * quotas survive server restarts without requiring external databases.
 */
export class FileAIUsagePersistence implements AIUsagePersistenceAdapter {
  private readonly filePath: string;

  constructor(filePath?: string) {
    this.filePath = filePath ?? path.resolve(process.cwd(), '.diretoria-ai-usage.json');
  }

  load(): AIUsagePersistedState | null {
    try {
      if (!fs.existsSync(this.filePath)) return null;
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as AIUsagePersistedState;
      if (!parsed || typeof parsed !== 'object' || typeof parsed.dayKey !== 'string') {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  save(state: AIUsagePersistedState): void {
    try {
      fs.writeFileSync(this.filePath, JSON.stringify(state, null, 2), 'utf8');
    } catch {
      // Ignore write errors in read-only environments
    }
  }
}
