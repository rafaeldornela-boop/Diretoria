import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createNewGameState } from './seasonEngine';
import { migrateParsedSave } from './saveMigration';
import {
  SAVE_IDB_NAME,
  SAVE_IDB_STORE,
  SAVE_STORAGE_KEY,
  openSaveDatabase,
  persistSaveState,
  readLegacyLocalSave,
  readSaveFromIndexedDB,
  writeSaveToIndexedDB,
} from './savePersistence';
import { createInitialClubStaff } from './hometownEngine';
import { ensureStaffMarketState } from './staffMarketEngine';
import {
  ensureCoachCompetencies,
  ensureCoachPersonalityTraits,
} from './coachDecisionInfrastructure';
import { migrateInjurySystemState } from './injuryEngine';
import { createInitialConversations } from './presidentConversationEngine';
import { createInitialNewsFeed } from './newsEngine';
import { migrateGameStateIdentity } from './playerIdentityEngine';
import { migrateScoutingState } from './scoutingEngine';
import { migrateYouthAcademyState } from './youthAcademyEngine';
import { migrateCaptureNetworkState } from './regionalCaptureEngine';
import { migrateYouthDevelopmentState } from './youthDevelopmentEngine';
import { migrateFootballEcosystemState } from './footballEcosystemEngine';
import { migrateNegotiationState } from './negotiationEngine';
import { migrateLoanSystemState } from './loanEngine';
import { migrateBehavioralSystemState } from './playerBehaviorEngine';
import { migrateAutonomousMarketState } from './autonomousMarketEngine';
import { migrateClubPresidentState } from '../ai/presidentAI';
import { migratePlayerAIDialoguesState } from '../ai/playerAI';
import { migrateStaffAIState } from '../ai/staffAI';
import { migratePressAIState } from '../ai/pressAI';
import { migrateGovernanceState } from './governanceEngine';
import { ensureFinancialGovernanceFields } from './financialGovernanceEngine';
import type { ClubEmployeeRole, GameState } from '../types/game';

const fixtureCache = new Map<number, GameState>();

function createFreshFixture(worldSeed = 1234): GameState {
  let base = fixtureCache.get(worldSeed);
  if (!base) {
    base = createNewGameState('flamengo', undefined, { worldSeed });
    fixtureCache.set(worldSeed, base);
  }
  return structuredClone(base);
}

function briefValue(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value === 'string') {
    return JSON.stringify(value.length > 80 ? `${value.slice(0, 80)}...` : value);
  }
  if (typeof value === 'number') {
    return Object.is(value, -0) ? '-0' : String(value);
  }
  if (typeof value === 'boolean' || typeof value === 'bigint' || typeof value === 'symbol') {
    return String(value);
  }
  if (Array.isArray(value)) return `Array(${value.length})`;
  if (value instanceof Date) return `Date(${value.toISOString()})`;
  if (value instanceof RegExp) return value.toString();
  if (typeof value === 'object') return `Object(${Object.keys(value).length} keys)`;
  return typeof value;
}

/**
 * Recursive structural comparator equivalent to assert.deepStrictEqual on
 * plain GameState trees, without dumping multi-megabyte objects on mismatch.
 * Collects at most `limit` (default 20) divergent paths.
 */
function collectStructuralDiffs(
  actual: unknown,
  expected: unknown,
  path = '$',
  out: string[] = [],
  limit = 20,
  seen: WeakMap<object, WeakSet<object>> = new WeakMap(),
): string[] {
  if (out.length >= limit) return out;
  if (Object.is(actual, expected)) return out;

  if (
    typeof actual !== typeof expected ||
    actual === null ||
    expected === null ||
    typeof actual !== 'object' ||
    typeof expected !== 'object'
  ) {
    out.push(`${path}: actual=${briefValue(actual)} expected=${briefValue(expected)}`);
    return out;
  }

  let seenExpected = seen.get(actual);
  if (seenExpected?.has(expected)) return out;
  if (!seenExpected) {
    seenExpected = new WeakSet();
    seen.set(actual, seenExpected);
  }
  seenExpected.add(expected);

  if (actual instanceof Date || expected instanceof Date) {
    if (!(actual instanceof Date && expected instanceof Date) || !Object.is(actual.getTime(), expected.getTime())) {
      out.push(`${path}: actual=${briefValue(actual)} expected=${briefValue(expected)}`);
    }
    return out;
  }

  if (actual instanceof RegExp || expected instanceof RegExp) {
    if (!(actual instanceof RegExp && expected instanceof RegExp) || actual.toString() !== expected.toString()) {
      out.push(`${path}: actual=${briefValue(actual)} expected=${briefValue(expected)}`);
    }
    return out;
  }

  const actualIsArr = Array.isArray(actual);
  const expectedIsArr = Array.isArray(expected);
  if (actualIsArr !== expectedIsArr) {
    out.push(`${path}: actual=${briefValue(actual)} expected=${briefValue(expected)}`);
    return out;
  }

  if (actualIsArr && expectedIsArr) {
    if (actual.length !== expected.length) {
      out.push(`${path}.length: actual=${actual.length} expected=${expected.length}`);
    }
    const len = Math.min(actual.length, expected.length);
    for (let i = 0; i < len && out.length < limit; i++) {
      collectStructuralDiffs(actual[i], expected[i], `${path}[${i}]`, out, limit, seen);
    }
    return out;
  }

  const actualRec = actual as Record<string, unknown>;
  const expectedRec = expected as Record<string, unknown>;
  const allKeys = new Set([...Object.keys(actualRec), ...Object.keys(expectedRec)]);
  for (const key of allKeys) {
    if (out.length >= limit) break;
    const inActual = Object.prototype.hasOwnProperty.call(actualRec, key);
    const inExpected = Object.prototype.hasOwnProperty.call(expectedRec, key);
    if (!inActual) {
      out.push(`${path}.${key}: MISSING in actual (expected=${briefValue(expectedRec[key])})`);
    } else if (!inExpected) {
      out.push(`${path}.${key}: EXTRA in actual (actual=${briefValue(actualRec[key])})`);
    } else {
      collectStructuralDiffs(actualRec[key], expectedRec[key], `${path}.${key}`, out, limit, seen);
    }
  }
  return out;
}

function assertDeepEqualPaths(actual: unknown, expected: unknown, label: string, limit = 20): void {
  const diffs = collectStructuralDiffs(actual, expected, '$', [], limit);
  if (diffs.length > 0) {
    const suffix = diffs.length >= limit ? `\n  ... (truncated at ${limit} paths)` : '';
    assert.fail(`${label} — found ${diffs.length} structural difference(s):\n  ${diffs.join('\n  ')}${suffix}`);
  }
}

const KNOWN_PRESS_AI_OPTIONAL_KEYS = [
  'lastRepercussionSeason',
  'lastRepercussionRound',
  'articlesGeneratedThisRound',
  'lastEditorialCycleSeason',
  'lastEditorialCycleRound',
] as const;

function stripLegacyFields(state: GameState): GameState {
  const clone = structuredClone(state) as unknown as Record<string, unknown>;
  const owner = clone.owner as Record<string, unknown>;
  delete owner.staff;
  delete owner.vacantStaffRoles;
  const coach = owner.coach as Record<string, unknown> | undefined;
  if (coach) {
    delete coach.trust;
    delete coach.competencies;
    delete coach.personalityTraits;
  }
  delete clone.playerTrust;
  delete clone.conversations;
  delete clone.newsFeed;
  delete clone.scoutingMissions;
  delete clone.ecosystem;
  delete clone.negotiations;
  delete clone.behaviorSystem;
  delete clone.autonomousMarket;
  delete clone.clubPresident;
  delete clone.playerAIDialogues;
  delete clone.staffAI;
  delete clone.pressAI;
  delete clone.governance;
  delete clone.staffMarket;
  return clone as unknown as GameState;
}

function stripFinancialGovernanceFields(state: GameState): GameState {
  const clone = structuredClone(state);
  if (clone.governance) {
    delete clone.governance.financialPolicy;
    delete clone.governance.projects;
    delete clone.governance.objectives;
    delete clone.governance.infrastructureBudgetSpentSeason;
    delete clone.governance.youthBudgetSpentSeason;
    delete clone.governance.lastFinancialEvalSeason;
    delete clone.governance.seasonPlanCompletedSeason;
  }
  return clone;
}

/**
 * Reference copy of the original inline App.tsx migrateParsedSave logic prior
 * to Etapa 5 extraction, used strictly for equivalence assertions.
 */
function referenceOriginalMigrateParsedSave(parsed: GameState): GameState {
  const club = parsed.clubs[parsed.userClubId];
  const isLowerTier = club?.leagueId === 'br_d' || club?.leagueId === 'br_c';
  if (
    (!Array.isArray(parsed.owner.staff) || parsed.owner.staff.length === 0) &&
    (!Array.isArray(parsed.owner.vacantStaffRoles) || parsed.owner.vacantStaffRoles.length === 0)
  ) {
    parsed.owner.staff = createInitialClubStaff(
      isLowerTier,
      `${parsed.userClubId}_${parsed.worldSeed ?? 2026}`,
      [parsed.owner.name, parsed.owner.coach?.name].filter(Boolean),
      club?.reputation,
    );
  }
  if (parsed.owner.coach) {
    if (parsed.owner.coach.trust === undefined) {
      parsed.owner.coach.trust = 76;
    }
    parsed.owner.coach = ensureCoachPersonalityTraits(
      ensureCoachCompetencies(parsed.owner.coach),
    );
  }
  if (!parsed.playerTrust) {
    parsed.playerTrust = {};
  }
  if (!parsed.conversations) {
    parsed.conversations = createInitialConversations(parsed);
  }
  if (!Array.isArray(parsed.newsFeed) || parsed.newsFeed.length === 0) {
    parsed.newsFeed = createInitialNewsFeed(parsed);
  }
  const migrated = ensureStaffMarketState(
    ensureFinancialGovernanceFields(
      migrateGovernanceState(
        migratePressAIState(
          migrateStaffAIState(
            migratePlayerAIDialoguesState(
              migrateClubPresidentState(
                migrateAutonomousMarketState(
                  migrateBehavioralSystemState(
                    migrateLoanSystemState(
                      migrateNegotiationState(
                        migrateScoutingState(
                          migrateFootballEcosystemState(
                            migrateYouthDevelopmentState(
                              migrateCaptureNetworkState(
                                migrateYouthAcademyState(
                                  migrateInjurySystemState(migrateGameStateIdentity(parsed)),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );
  if (
    migrated.currentRound > 1 &&
    migrated.governance &&
    migrated.governance.seasonPlanCompletedSeason === undefined
  ) {
    return {
      ...migrated,
      governance: {
        ...migrated.governance,
        seasonPlanCompletedSeason: migrated.season,
      },
    };
  }
  return migrated;
}

interface MockStorageEnv {
  localStore: Map<string, string>;
  idbStore: Map<string, unknown>;
  openCalls: Array<{ name: string; version: number | undefined }>;
  storeNames: string[];
  getDbOpenSuccessCount: () => number;
  getDbCloseCount: () => number;
  getTxCompleteCount: () => number;
  getTxErrorCount: () => number;
  setFailIdbOpen: (fail: boolean) => void;
  setFailIdbWrite: (fail: boolean) => void;
  setFailIdbRead: (fail: boolean) => void;
  setFailLocalSet: (fail: boolean) => void;
  restore: () => void;
}

function installMockStorage(options: { includeIndexedDB?: boolean } = {}): MockStorageEnv {
  const includeIndexedDB = options.includeIndexedDB ?? true;
  const origLocalDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const origIdbDesc = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');

  const localStore = new Map<string, string>();
  const idbStore = new Map<string, unknown>();
  const openCalls: Array<{ name: string; version: number | undefined }> = [];
  const storeNames: string[] = [];

  let dbOpenSuccessCount = 0;
  let dbCloseCount = 0;
  let txCompleteCount = 0;
  let txErrorCount = 0;

  let failIdbOpen = false;
  let failIdbWrite = false;
  let failIdbRead = false;
  let failLocalSet = false;

  const mockLocalStorage = {
    getItem: (key: string) => (localStore.has(key) ? localStore.get(key)! : null),
    setItem: (key: string, value: string) => {
      if (failLocalSet) throw new Error('QuotaExceededError');
      localStore.set(key, String(value));
    },
    removeItem: (key: string) => {
      localStore.delete(key);
    },
    clear: () => {
      localStore.clear();
    },
  };

  Object.defineProperty(globalThis, 'localStorage', {
    value: mockLocalStorage,
    configurable: true,
    writable: true,
  });

  if (includeIndexedDB) {
    const mockIndexedDB = {
      open: (name: string, version?: number) => {
        openCalls.push({ name, version });
        const req: {
          result: unknown;
          onupgradeneeded: (() => void) | null;
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
        } = {
          result: null,
          onupgradeneeded: null,
          onsuccess: null,
          onerror: null,
        };
        queueMicrotask(() => {
          if (failIdbOpen) {
            req.onerror?.();
            return;
          }
          dbOpenSuccessCount += 1;
          const db = {
            objectStoreNames: {
              contains: (storeName: string) => storeNames.includes(storeName),
            },
            createObjectStore: (storeName: string) => {
              if (!storeNames.includes(storeName)) storeNames.push(storeName);
              return {};
            },
            close: () => {
              dbCloseCount += 1;
            },
            transaction: (_storeName: string, mode: 'readonly' | 'readwrite') => {
              const tx: {
                objectStore: () => unknown;
                oncomplete: (() => void) | null;
                onerror: (() => void) | null;
              } = {
                oncomplete: null,
                onerror: null,
                objectStore: () => ({
                  get: (key: string) => {
                    const getReq: {
                      result: unknown;
                      onsuccess: (() => void) | null;
                      onerror: (() => void) | null;
                    } = {
                      result: undefined,
                      onsuccess: null,
                      onerror: null,
                    };
                    queueMicrotask(() => {
                      if (failIdbRead) {
                        getReq.onerror?.();
                        txErrorCount += 1;
                        tx.onerror?.();
                        return;
                      }
                      getReq.result = idbStore.has(key) ? structuredClone(idbStore.get(key)) : undefined;
                      getReq.onsuccess?.();
                      txCompleteCount += 1;
                      tx.oncomplete?.();
                    });
                    return getReq;
                  },
                  put: (value: unknown, key: string) => {
                    const putReq: {
                      onerror: (() => void) | null;
                    } = {
                      onerror: null,
                    };
                    queueMicrotask(() => {
                      if (mode !== 'readwrite' || failIdbWrite) {
                        putReq.onerror?.();
                        txErrorCount += 1;
                        tx.onerror?.();
                        return;
                      }
                      idbStore.set(key, structuredClone(value));
                      txCompleteCount += 1;
                      tx.oncomplete?.();
                    });
                    return putReq;
                  },
                }),
              };
              return tx;
            },
          };
          req.result = db;
          if (storeNames.length === 0) {
            req.onupgradeneeded?.();
          }
          req.onsuccess?.();
        });
        return req;
      },
    };

    Object.defineProperty(globalThis, 'indexedDB', {
      value: mockIndexedDB,
      configurable: true,
      writable: true,
    });
  } else {
    Object.defineProperty(globalThis, 'indexedDB', {
      value: undefined,
      configurable: true,
      writable: true,
    });
  }

  return {
    localStore,
    idbStore,
    openCalls,
    storeNames,
    getDbOpenSuccessCount: () => dbOpenSuccessCount,
    getDbCloseCount: () => dbCloseCount,
    getTxCompleteCount: () => txCompleteCount,
    getTxErrorCount: () => txErrorCount,
    setFailIdbOpen: (v) => {
      failIdbOpen = v;
    },
    setFailIdbWrite: (v) => {
      failIdbWrite = v;
    },
    setFailIdbRead: (v) => {
      failIdbRead = v;
    },
    setFailLocalSet: (v) => {
      failLocalSet = v;
    },
    restore: () => {
      if (origLocalDesc) {
        Object.defineProperty(globalThis, 'localStorage', origLocalDesc);
      } else {
        delete (globalThis as Record<string, unknown>).localStorage;
      }
      if (origIdbDesc) {
        Object.defineProperty(globalThis, 'indexedDB', origIdbDesc);
      } else {
        delete (globalThis as Record<string, unknown>).indexedDB;
      }
    },
  };
}

describe('Etapa 5 — Extração de Persistência e Migrações', () => {
  it('1. Save legado sem campos recentes é reconstruído corretamente', () => {
    const legacy = stripLegacyFields(createFreshFixture(1234));
    assert.equal(legacy.owner.staff, undefined);
    assert.equal(legacy.owner.coach?.trust, undefined);
    assert.equal(legacy.playerTrust, undefined);
    assert.equal(legacy.conversations, undefined);
    assert.equal(legacy.newsFeed, undefined);
    assert.equal(legacy.governance, undefined);
    assert.equal(legacy.ecosystem, undefined);
    assert.equal(legacy.negotiations, undefined);
    assert.equal(legacy.behaviorSystem, undefined);
    assert.equal(legacy.autonomousMarket, undefined);
    assert.equal(legacy.clubPresident, undefined);
    assert.equal(legacy.playerAIDialogues, undefined);
    assert.equal(legacy.staffAI, undefined);
    assert.equal(legacy.pressAI, undefined);
    assert.equal(legacy.staffMarket, undefined);

    const migrated = migrateParsedSave(legacy);
    assert.ok(migrated !== null);
    assert.ok(Array.isArray(migrated.owner.staff) && migrated.owner.staff.length > 0);
    assert.equal(migrated.owner.coach?.trust, 76);
    assert.ok(migrated.owner.coach?.competencies !== undefined);
    assert.ok(migrated.owner.coach?.personalityTraits !== undefined);
    assert.deepEqual(migrated.playerTrust, {});
    assert.ok(migrated.conversations !== undefined);
    assert.ok(Array.isArray(migrated.newsFeed) && migrated.newsFeed.length > 0);
    assert.ok(migrated.governance !== undefined);
    assert.ok(migrated.governance.financialPolicy !== undefined);
    assert.ok(Array.isArray(migrated.governance.objectives));
    assert.ok(migrated.ecosystem !== undefined);
    assert.ok(migrated.negotiations !== undefined);
    assert.ok(migrated.behaviorSystem !== undefined);
    assert.ok(migrated.autonomousMarket !== undefined);
    assert.ok(migrated.clubPresident !== undefined);
    assert.ok(migrated.playerAIDialogues !== undefined);
    assert.ok(migrated.staffAI !== undefined);
    assert.ok(migrated.pressAI !== undefined);
    assert.ok(migrated.staffMarket !== undefined);

    // Save com GovernanceState presente, mas sem os campos financeiros recentes
    const withoutFinancialGov = stripFinancialGovernanceFields(createFreshFixture(1234));
    assert.ok(withoutFinancialGov.governance !== undefined);
    assert.equal(withoutFinancialGov.governance.financialPolicy, undefined);
    assert.equal(withoutFinancialGov.governance.objectives, undefined);
    assert.equal(withoutFinancialGov.governance.projects, undefined);

    const migratedGov = migrateParsedSave(withoutFinancialGov);
    assert.ok(migratedGov !== null);
    assert.ok(migratedGov.governance !== undefined);
    assert.ok(migratedGov.governance.financialPolicy !== undefined);
    assert.ok(Array.isArray(migratedGov.governance.objectives));
    assert.ok(Array.isArray(migratedGov.governance.projects));
  });

  it('2. Save parcialmente preenchido respeita vacantStaffRoles e preenche seasonPlanCompletedSeason em rodada > 1', () => {
    const partial = createFreshFixture(1234);
    const vacantRole: ClubEmployeeRole = 'Diretor de Futebol';
    partial.owner.staff = [];
    partial.owner.vacantStaffRoles = [vacantRole];
    if (partial.owner.coach) {
      partial.owner.coach.trust = 61;
    }
    partial.currentRound = 4;
    partial.season = 2028;
    if (partial.governance) {
      delete partial.governance.seasonPlanCompletedSeason;
    }

    const migrated = migrateParsedSave(partial);
    assert.ok(migrated !== null);
    // createInitialClubStaff is skipped because vacantStaffRoles is non-empty.
    // migrateGovernanceState (src/engine/governanceEngine.ts:141-171) respects vacant
    // 'Diretor de Futebol' while still initializing non-vacant 'Diretor de Base'.
    assert.equal(migrated.owner.staff.length, 1);
    assert.equal(migrated.owner.staff[0].id, 'staff_youth_director');
    assert.equal(migrated.owner.staff[0].role, 'Diretor de Base');
    assert.equal(
      migrated.owner.staff.some((s) => s.role === 'Diretor de Futebol'),
      false,
    );
    assert.deepEqual(migrated.owner.vacantStaffRoles, [vacantRole]);
    assert.equal(migrated.owner.coach?.trust, 61);
    assert.equal(migrated.governance?.seasonPlanCompletedSeason, 2028);
  });

  it('3. Saves inválidos ou estruturalmente incompletos retornam null sem lançar exceção', () => {
    assert.equal(migrateParsedSave(null), null);
    assert.equal(migrateParsedSave(undefined), null);

    const base = createFreshFixture(1234);
    const missingClubs = { ...structuredClone(base), clubs: undefined } as unknown as GameState;
    const missingPlayers = { ...structuredClone(base), players: undefined } as unknown as GameState;
    const missingClubId = { ...structuredClone(base), userClubId: '' } as unknown as GameState;
    const missingTown = { ...structuredClone(base), town: undefined } as unknown as GameState;
    const missingOwner = { ...structuredClone(base), owner: undefined } as unknown as GameState;
    const invalidCups = { ...structuredClone(base), cups: {} } as unknown as GameState;

    assert.equal(migrateParsedSave(missingClubs), null);
    assert.equal(migrateParsedSave(missingPlayers), null);
    assert.equal(migrateParsedSave(missingClubId), null);
    assert.equal(migrateParsedSave(missingTown), null);
    assert.equal(migrateParsedSave(missingOwner), null);
    assert.equal(migrateParsedSave(invalidCups), null);

    const env = installMockStorage();
    try {
      env.localStore.set(SAVE_STORAGE_KEY, '{invalid json');
      assert.equal(readLegacyLocalSave(), null);
      env.localStore.set(SAVE_STORAGE_KEY, JSON.stringify({ clubs: {} }));
      assert.equal(readLegacyLocalSave(), null);
    } finally {
      env.restore();
    }
  });

  it('4. Migração estabiliza após normalização inicial das 5 chaves undefined de pressAI (0 diferenças da 2ª para a 3ª passagem)', () => {
    const legacy = stripLegacyFields(createFreshFixture(1234));
    const firstPass = migrateParsedSave(legacy);
    assert.ok(firstPass !== null);

    const snapshotBeforeSecond = structuredClone(firstPass);
    const secondPass = migrateParsedSave(structuredClone(firstPass));
    assert.ok(secondPass !== null);

    // Pre-existing behavior in migratePressAIState (src/ai/pressAI.ts:591-593, 610-611):
    // pass 1 creates pressAI without 5 optional keys; pass 2 copies them from existing.*,
    // adding own keys explicitly set to undefined. Verify NO OTHER difference exists.
    const diffs12 = collectStructuralDiffs(secondPass, snapshotBeforeSecond, '$', [], 20);
    const expectedPressAiDiffs = KNOWN_PRESS_AI_OPTIONAL_KEYS.map(
      (key) => `$.pressAI.${key}: EXTRA in actual (actual=undefined)`,
    );
    assert.deepEqual(
      [...diffs12].sort(),
      [...expectedPressAiDiffs].sort(),
      `Unexpected differences between 1st and 2nd pass: ${diffs12.join('; ')}`,
    );

    // Semantic JSON serialization is already 100% identical between 1st and 2nd pass.
    assert.equal(JSON.stringify(secondPass), JSON.stringify(snapshotBeforeSecond));

    // From the 2nd pass onward, migration is strictly identical including own undefined keys.
    const snapshotBeforeThird = structuredClone(secondPass);
    const thirdPass = migrateParsedSave(structuredClone(secondPass));
    assert.ok(thirdPass !== null);
    assertDeepEqualPaths(thirdPass, snapshotBeforeThird, 'thirdPass vs secondPass');
  });

  it('5. Dados financeiros e de governança são preservados e obj_fin_s1.currentValue sincroniza com club.balance', () => {
    const save = createFreshFixture(1234);
    const club = save.clubs[save.userClubId];
    club.balance = 42_500_000;
    club.transferBudget = 18_000_000;
    club.wageBudget = 1_250_000;
    save.owner.personalWealth = 99_123_456;
    assert.ok(save.governance !== undefined);
    save.governance.seasonPlanCompletedSeason = save.season;

    assert.ok(save.governance.financialPolicy !== undefined);
    assert.ok(Array.isArray(save.governance.objectives));
    assert.ok(Array.isArray(save.governance.projects));
    const expectedFinancialPolicy = structuredClone(save.governance.financialPolicy);
    const expectedObjectives = structuredClone(save.governance.objectives);
    const expectedProjects = structuredClone(save.governance.projects);

    const migrated = migrateParsedSave(save);
    assert.ok(migrated !== null);
    const migratedClub = migrated.clubs[migrated.userClubId];
    assert.equal(migratedClub.balance, 42_500_000);
    assert.equal(migratedClub.transferBudget, 18_000_000);
    assert.equal(migratedClub.wageBudget, 1_250_000);
    assert.equal(migrated.owner.personalWealth, 99_123_456);
    assert.equal(migrated.governance?.seasonPlanCompletedSeason, save.season);
    assertDeepEqualPaths(migrated.governance?.financialPolicy, expectedFinancialPolicy, 'governance.financialPolicy');
    assertDeepEqualPaths(migrated.governance?.projects, expectedProjects, 'governance.projects');

    const actualObjectives = migrated.governance?.objectives;
    assert.ok(Array.isArray(actualObjectives));
    assert.equal(actualObjectives.length, expectedObjectives.length);
    for (let i = 0; i < expectedObjectives.length; i++) {
      const expectedObj = expectedObjectives[i];
      const actualObj: (typeof expectedObjectives)[number] = actualObjectives[i];
      if (expectedObj.metricKey === 'club_balance') {
        assert.equal(actualObj.id, expectedObj.id);
        assert.equal(actualObj.currentValue, 42_500_000);
        assertDeepEqualPaths(
          { ...actualObj, currentValue: expectedObj.currentValue },
          expectedObj,
          `governance.objectives[${i}] (except synced currentValue)`,
        );
      } else {
        assertDeepEqualPaths(actualObj, expectedObj, `governance.objectives[${i}]`);
      }
    }
  });

  it('6. Dados de identidade, elenco e perfil pessoal são preservados', () => {
    const save = createFreshFixture(1234);
    save.owner.name = 'Presidente Auditor';
    const userPlayerIds = Object.keys(save.players).filter(
      (id) => save.players[id].clubId === save.userClubId,
    );
    assert.ok(userPlayerIds.length > 0);
    const sampleId = userPlayerIds[0];
    const sampleBefore = structuredClone(save.players[sampleId]);

    const migrated = migrateParsedSave(save);
    assert.ok(migrated !== null);
    assert.equal(migrated.owner.name, 'Presidente Auditor');
    assert.deepEqual(Object.keys(migrated.players), Object.keys(save.players));
    const sampleAfter = migrated.players[sampleId];
    assert.equal(sampleAfter.id, sampleBefore.id);
    assert.equal(sampleAfter.name, sampleBefore.name);
    assert.equal(sampleAfter.position, sampleBefore.position);
    assertDeepEqualPaths(sampleAfter.attributes, sampleBefore.attributes, 'samplePlayer.attributes');
    assertDeepEqualPaths(sampleAfter.personality, sampleBefore.personality, 'samplePlayer.personality');
    assertDeepEqualPaths(
      sampleAfter.positionFamiliarity,
      sampleBefore.positionFamiliarity,
      'samplePlayer.positionFamiliarity',
    );
  });

  it('7. Save recente já migrado permanece totalmente compatível (apenas normalizações conhecidas de lesão, licença e pressAI)', () => {
    const fresh = createFreshFixture(1234);
    const migrated = migrateParsedSave(structuredClone(fresh));
    assert.ok(migrated !== null);
    assert.equal(migrated.userClubId, fresh.userClubId);
    assert.equal(migrated.season, fresh.season);
    assert.equal(migrated.currentRound, fresh.currentRound);
    assert.equal(migrated.worldSeed, fresh.worldSeed);
    assertDeepEqualPaths(migrated.cups, fresh.cups, 'cups');

    // Verify full structural equality after accounting explicitly for the 3 known
    // pre-existing engine normalizations on a freshly created GameState:
    //  - migrateInjurySystemState (src/engine/injuryEngine.ts:362-367, 467-468): activeInjury=null, injuryHistory=[]
    //  - migrateBehavioralSystemState (src/engine/playerBehaviorCore.ts:216, 231): personalLife.activeLeave=null
    //  - migratePressAIState (src/ai/pressAI.ts:591-593, 610-611): 5 optional keys explicitly set to undefined
    const expectedNormalized = structuredClone(fresh);
    let injuryActiveNormalizedCount = 0;
    let injuryHistoryNormalizedCount = 0;
    let activeLeaveNormalizedCount = 0;
    for (const player of Object.values(expectedNormalized.players)) {
      if (player.activeInjury === undefined) {
        player.activeInjury = null;
        injuryActiveNormalizedCount += 1;
      }
      if (!Array.isArray(player.injuryHistory)) {
        player.injuryHistory = [];
        injuryHistoryNormalizedCount += 1;
      }
      if (player.behavior?.personalLife && player.behavior.personalLife.activeLeave === undefined) {
        player.behavior.personalLife.activeLeave = null;
        activeLeaveNormalizedCount += 1;
      }
    }
    assert.ok(injuryActiveNormalizedCount > 0);
    assert.ok(injuryHistoryNormalizedCount > 0);
    assert.ok(activeLeaveNormalizedCount > 0);

    if (expectedNormalized.pressAI) {
      for (const key of KNOWN_PRESS_AI_OPTIONAL_KEYS) {
        if (!Object.prototype.hasOwnProperty.call(expectedNormalized.pressAI, key)) {
          (expectedNormalized.pressAI as unknown as Record<string, unknown>)[key] = undefined;
        }
      }
    }

    assertDeepEqualPaths(migrated, expectedNormalized, 'migrated(fresh) vs expectedNormalized(fresh)');

    // Second pass over an already-migrated fresh save produces ZERO differences.
    const migratedTwice = migrateParsedSave(structuredClone(migrated));
    assert.ok(migratedTwice !== null);
    assertDeepEqualPaths(migratedTwice, migrated, 'migrated(migrated(fresh)) vs migrated(fresh)');
  });

  it('8. Formato serializado e chaves de persistência permanecem preservados', async () => {
    assert.equal(SAVE_STORAGE_KEY, 'tatica_pro_3d_save_v2');
    assert.equal(SAVE_IDB_NAME, 'diretoria_saves_db');
    assert.equal(SAVE_IDB_STORE, 'saves');

    // Canonical post-migration save must round-trip byte-identically through JSON + migrateParsedSave.
    const canonical = migrateParsedSave(createFreshFixture(1234));
    assert.ok(canonical !== null);
    const canonicalJson = JSON.stringify(canonical);
    const migratedFromJson = migrateParsedSave(JSON.parse(canonicalJson) as GameState);
    assert.ok(migratedFromJson !== null);
    assert.equal(JSON.stringify(migratedFromJson), canonicalJson);
    assertDeepEqualPaths(
      JSON.parse(JSON.stringify(migratedFromJson)),
      JSON.parse(canonicalJson),
      'JSON round-trip of canonical migrated save',
    );

    const env = installMockStorage();
    try {
      const ok = await writeSaveToIndexedDB(canonical);
      assert.equal(ok, true);
      assert.deepEqual(env.openCalls[0], { name: 'diretoria_saves_db', version: 1 });
      assert.deepEqual(env.storeNames, ['saves']);
      assert.ok(env.idbStore.has('tatica_pro_3d_save_v2'));
      const fromIdb = await readSaveFromIndexedDB();
      assert.ok(fromIdb !== null);
      assertDeepEqualPaths(fromIdb, canonical, 'IndexedDB round-trip of canonical save');
      assert.equal(env.getDbOpenSuccessCount(), 2);
      assert.equal(env.getDbCloseCount(), 2);
      assert.equal(env.getTxCompleteCount(), 2);
      assert.equal(env.getTxErrorCount(), 0);
    } finally {
      env.restore();
    }
  });

  it('9. Pipeline de migração não consome Math.random() em save com newsFeed presente', () => {
    const save = createFreshFixture(1234);
    assert.ok(Array.isArray(save.newsFeed) && save.newsFeed.length > 0);
    const legacyWithNews = stripLegacyFields(save);
    legacyWithNews.newsFeed = structuredClone(save.newsFeed);

    const origRandom = Math.random;
    let randomCalls = 0;
    Math.random = () => {
      randomCalls += 1;
      return 0.5;
    };
    try {
      const migrated = migrateParsedSave(legacyWithNews);
      assert.ok(migrated !== null);
      assert.equal(randomCalls, 0);
    } finally {
      Math.random = origRandom;
    }
  });

  it('10. Pipeline extraído é equivalente à referência original, isola fixtures por seed e preserva prioridade/fallback/fechamento de conexões', async () => {
    const seedFixture = migrateParsedSave(createFreshFixture(1234));
    assert.ok(seedFixture !== null);

    const withNews = stripLegacyFields(createFreshFixture(1234));
    withNews.newsFeed = structuredClone(seedFixture.newsFeed);
    withNews.currentRound = 3;

    const extractedResult = migrateParsedSave(structuredClone(withNews));
    const referenceResult = referenceOriginalMigrateParsedSave(structuredClone(withNews));
    assert.ok(extractedResult !== null);
    assertDeepEqualPaths(extractedResult, referenceResult, 'extracted vs reference migration pipeline');

    // Distinct seeds verify fixture isolation and zero shared mutable state.
    const stale = createFreshFixture(9999);
    const fallbackBase = createFreshFixture(2222);
    assert.notEqual(stale.worldSeed, seedFixture.worldSeed);
    assert.notEqual(fallbackBase.worldSeed, seedFixture.worldSeed);
    assert.notEqual(fallbackBase.worldSeed, stale.worldSeed);

    stale.owner.name = 'Stale Local';
    const fallbackState = migrateParsedSave(fallbackBase);
    assert.ok(fallbackState !== null);
    fallbackState.owner.name = 'Fallback Local';
    assert.notEqual(seedFixture.owner.name, 'Stale Local');
    assert.notEqual(seedFixture.owner.name, 'Fallback Local');

    // IndexedDB success removes legacy localStorage entry and closes DB/tx
    const envSuccess = installMockStorage({ includeIndexedDB: true });
    try {
      envSuccess.localStore.set(SAVE_STORAGE_KEY, JSON.stringify(stale));
      await persistSaveState(seedFixture);
      assert.equal(envSuccess.idbStore.has(SAVE_STORAGE_KEY), true);
      assert.equal(envSuccess.localStore.has(SAVE_STORAGE_KEY), false);

      // IndexedDB read takes precedence over stale localStorage entry
      envSuccess.localStore.set(SAVE_STORAGE_KEY, JSON.stringify(stale));
      const idbSave = await readSaveFromIndexedDB();
      const recovered = idbSave || readLegacyLocalSave();
      assert.equal(recovered?.owner.name, seedFixture.owner.name);
      assert.equal(recovered?.worldSeed, 1234);

      // IndexedDB write failure falls back to localStorage and closes DB/tx
      envSuccess.setFailIdbWrite(true);
      await persistSaveState(fallbackState);
      const fromLocalFallback = readLegacyLocalSave();
      assert.equal(fromLocalFallback?.owner.name, 'Fallback Local');
      assert.equal(fromLocalFallback?.worldSeed, 2222);

      // IndexedDB read failure returns null cleanly without throwing and closes DB/tx
      envSuccess.setFailIdbRead(true);
      assert.equal(await readSaveFromIndexedDB(), null);

      assert.equal(envSuccess.getDbOpenSuccessCount(), 4);
      assert.equal(envSuccess.getDbCloseCount(), 4);
      assert.equal(envSuccess.getTxCompleteCount(), 2);
      assert.equal(envSuccess.getTxErrorCount(), 2);

      // IndexedDB open failure returns null/false cleanly without opening DB handle
      envSuccess.setFailIdbOpen(true);
      assert.equal(await openSaveDatabase(), null);
      assert.equal(await writeSaveToIndexedDB(fallbackState), false);
      assert.equal(await readSaveFromIndexedDB(), null);
      assert.equal(envSuccess.getDbOpenSuccessCount(), 4);
      assert.equal(envSuccess.getDbCloseCount(), 4);
    } finally {
      envSuccess.restore();
    }

    // Environment without IndexedDB falls back seamlessly to localStorage
    const envNoIdb = installMockStorage({ includeIndexedDB: false });
    try {
      assert.equal(await openSaveDatabase(), null);
      await persistSaveState(seedFixture);
      assert.equal(envNoIdb.localStore.has(SAVE_STORAGE_KEY), true);
      const localRecovered = readLegacyLocalSave();
      assert.ok(localRecovered !== null);
      assertDeepEqualPaths(
        JSON.parse(JSON.stringify(localRecovered)),
        JSON.parse(JSON.stringify(seedFixture)),
        'localStorage fallback round-trip without IndexedDB',
      );

      // Quota error on localStorage is swallowed without crashing
      envNoIdb.setFailLocalSet(true);
      await assert.doesNotReject(() => persistSaveState(seedFixture));
    } finally {
      envNoIdb.restore();
    }
  });
});
