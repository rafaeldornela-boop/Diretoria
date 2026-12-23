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
import type { GameState } from '../types/game';

function createFreshFixture(worldSeed = 1234): GameState {
  return createNewGameState('flamengo', undefined, { worldSeed });
}

function stripLegacyFields(state: GameState): GameState {
  const clone = structuredClone(state) as Record<string, unknown>;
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
  delete clone.governance;
  delete clone.staffMarket;
  delete clone.scoutingMissions;
  delete clone.activeNegotiations;
  delete clone.captureNetwork;
  delete clone.footballEcosystem;
  delete clone.behavioralSystem;
  delete clone.autonomousMarket;
  delete clone.clubPresidentState;
  delete clone.playerAIDialogues;
  delete clone.staffAIMemory;
  delete clone.pressAIMemory;
  delete clone.financialPolicy;
  delete clone.institutionalObjectives;
  delete clone.strategicProjects;
  return clone as unknown as GameState;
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
          const db = {
            objectStoreNames: {
              contains: (storeName: string) => storeNames.includes(storeName),
            },
            createObjectStore: (storeName: string) => {
              if (!storeNames.includes(storeName)) storeNames.push(storeName);
              return {};
            },
            close: () => {},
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
                        tx.onerror?.();
                        return;
                      }
                      getReq.result = idbStore.has(key) ? structuredClone(idbStore.get(key)) : undefined;
                      getReq.onsuccess?.();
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
                        tx.onerror?.();
                        return;
                      }
                      idbStore.set(key, structuredClone(value));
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
    assert.ok(migrated.staffMarket !== undefined);
  });

  it('2. Save parcialmente preenchido respeita vacantStaffRoles e preenche seasonPlanCompletedSeason em rodada > 1', () => {
    const partial = createFreshFixture(2026);
    partial.owner.staff = [];
    partial.owner.vacantStaffRoles = ['assistant_coach'];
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
    assert.equal(migrated.owner.staff.length, 0);
    assert.deepEqual(migrated.owner.vacantStaffRoles, ['assistant_coach']);
    assert.equal(migrated.owner.coach?.trust, 61);
    assert.equal(migrated.governance?.seasonPlanCompletedSeason, 2028);
  });

  it('3. Saves inválidos ou estruturalmente incompletos retornam null sem lançar exceção', () => {
    assert.equal(migrateParsedSave(null), null);
    assert.equal(migrateParsedSave(undefined), null);

    const base = createFreshFixture(77);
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

  it('4. Execução repetida da migração é estritamente idempotente', () => {
    const legacy = stripLegacyFields(createFreshFixture(321));
    const firstPass = migrateParsedSave(legacy);
    assert.ok(firstPass !== null);

    const snapshotBeforeSecond = structuredClone(firstPass);
    const secondPass = migrateParsedSave(structuredClone(firstPass));
    assert.ok(secondPass !== null);

    assert.deepEqual(secondPass, snapshotBeforeSecond);
  });

  it('5. Dados financeiros e de governança são preservados durante a migração', () => {
    const save = createFreshFixture(9001);
    const club = save.clubs[save.userClubId];
    club.balance = 42_500_000;
    club.transferBudget = 18_000_000;
    club.wageBudget = 1_250_000;
    save.owner.personalWealth = 99_123_456;
    if (save.governance) {
      save.governance.seasonPlanCompletedSeason = save.season;
    }

    const expectedFinancialPolicy = structuredClone(save.financialPolicy);
    const expectedObjectives = structuredClone(save.institutionalObjectives);

    const migrated = migrateParsedSave(save);
    assert.ok(migrated !== null);
    const migratedClub = migrated.clubs[migrated.userClubId];
    assert.equal(migratedClub.balance, 42_500_000);
    assert.equal(migratedClub.transferBudget, 18_000_000);
    assert.equal(migratedClub.wageBudget, 1_250_000);
    assert.equal(migrated.owner.personalWealth, 99_123_456);
    assert.equal(migrated.governance?.seasonPlanCompletedSeason, save.season);
    assert.deepEqual(migrated.financialPolicy, expectedFinancialPolicy);
    assert.deepEqual(migrated.institutionalObjectives, expectedObjectives);
  });

  it('6. Dados de identidade, elenco e perfil pessoal são preservados', () => {
    const save = createFreshFixture(555);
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
    assert.deepEqual(sampleAfter.attributes, sampleBefore.attributes);
    assert.deepEqual(sampleAfter.personality, sampleBefore.personality);
    assert.deepEqual(sampleAfter.positionFamiliarity, sampleBefore.positionFamiliarity);
  });

  it('7. Save recente já migrado permanece totalmente compatível', () => {
    const fresh = createFreshFixture(42);
    const migrated = migrateParsedSave(structuredClone(fresh));
    assert.ok(migrated !== null);
    assert.equal(migrated.userClubId, fresh.userClubId);
    assert.equal(migrated.season, fresh.season);
    assert.equal(migrated.currentRound, fresh.currentRound);
    assert.equal(migrated.worldSeed, fresh.worldSeed);
    assert.deepEqual(migrated.cups, fresh.cups);
    assert.deepEqual(migrated, fresh);
  });

  it('8. Formato serializado e chaves de persistência permanecem preservados', async () => {
    assert.equal(SAVE_STORAGE_KEY, 'tatica_pro_3d_save_v2');
    assert.equal(SAVE_IDB_NAME, 'diretoria_saves_db');
    assert.equal(SAVE_IDB_STORE, 'saves');

    const save = createFreshFixture(888);
    const jsonRoundTrip = JSON.parse(JSON.stringify(save)) as GameState;
    const migratedFromJson = migrateParsedSave(jsonRoundTrip);
    assert.ok(migratedFromJson !== null);
    assert.equal(JSON.stringify(migratedFromJson), JSON.stringify(save));

    const env = installMockStorage();
    try {
      const ok = await writeSaveToIndexedDB(save);
      assert.equal(ok, true);
      assert.deepEqual(env.openCalls[0], { name: 'diretoria_saves_db', version: 1 });
      assert.deepEqual(env.storeNames, ['saves']);
      assert.ok(env.idbStore.has('tatica_pro_3d_save_v2'));
      const fromIdb = await readSaveFromIndexedDB();
      assert.deepEqual(fromIdb, save);
    } finally {
      env.restore();
    }
  });

  it('9. Pipeline de migração não consome Math.random() em save com newsFeed presente', () => {
    const save = createFreshFixture(777);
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

  it('10. Pipeline extraído é equivalente à referência original e preserva prioridade/fallback de storage', async () => {
    const seedFixture = createFreshFixture(1337);
    const withNews = stripLegacyFields(seedFixture);
    withNews.newsFeed = structuredClone(seedFixture.newsFeed);
    withNews.currentRound = 3;

    const extractedResult = migrateParsedSave(structuredClone(withNews));
    const referenceResult = referenceOriginalMigrateParsedSave(structuredClone(withNews));
    assert.ok(extractedResult !== null);
    assert.deepEqual(extractedResult, referenceResult);

    // IndexedDB success removes legacy localStorage entry
    const envSuccess = installMockStorage({ includeIndexedDB: true });
    try {
      envSuccess.localStore.set(SAVE_STORAGE_KEY, JSON.stringify(seedFixture));
      await persistSaveState(seedFixture);
      assert.equal(envSuccess.idbStore.has(SAVE_STORAGE_KEY), true);
      assert.equal(envSuccess.localStore.has(SAVE_STORAGE_KEY), false);

      // IndexedDB read takes precedence over stale localStorage entry
      const stale = createFreshFixture(9999);
      stale.owner.name = 'Stale Local';
      envSuccess.localStore.set(SAVE_STORAGE_KEY, JSON.stringify(stale));
      const idbSave = await readSaveFromIndexedDB();
      const recovered = idbSave || readLegacyLocalSave();
      assert.equal(recovered?.owner.name, seedFixture.owner.name);

      // IndexedDB write failure falls back to localStorage
      envSuccess.setFailIdbWrite(true);
      const fallbackState = createFreshFixture(2222);
      fallbackState.owner.name = 'Fallback Local';
      await persistSaveState(fallbackState);
      assert.equal(readLegacyLocalSave()?.owner.name, 'Fallback Local');

      // IndexedDB read failure returns null cleanly without throwing
      envSuccess.setFailIdbRead(true);
      assert.equal(await readSaveFromIndexedDB(), null);

      // IndexedDB open failure returns null/false cleanly
      envSuccess.setFailIdbOpen(true);
      assert.equal(await openSaveDatabase(), null);
      assert.equal(await writeSaveToIndexedDB(fallbackState), false);
      assert.equal(await readSaveFromIndexedDB(), null);
    } finally {
      envSuccess.restore();
    }

    // Environment without IndexedDB falls back seamlessly to localStorage
    const envNoIdb = installMockStorage({ includeIndexedDB: false });
    try {
      assert.equal(await openSaveDatabase(), null);
      await persistSaveState(seedFixture);
      assert.equal(envNoIdb.localStore.has(SAVE_STORAGE_KEY), true);
      assert.deepEqual(readLegacyLocalSave(), seedFixture);

      // Quota error on localStorage is swallowed without crashing
      envNoIdb.setFailLocalSet(true);
      await assert.doesNotReject(() => persistSaveState(seedFixture));
    } finally {
      envNoIdb.restore();
    }
  });
});
