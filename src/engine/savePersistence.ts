import type { GameState } from '../types/game';
import { migrateParsedSave } from './saveMigration';

export const SAVE_STORAGE_KEY = 'tatica_pro_3d_save_v2';
export const SAVE_IDB_NAME = 'diretoria_saves_db';
export const SAVE_IDB_STORE = 'saves';

export function readLegacyLocalSave(): GameState | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(SAVE_STORAGE_KEY);
    if (!raw) return null;
    return migrateParsedSave(JSON.parse(raw) as GameState);
  } catch {
    return null;
  }
}

export function openSaveDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(SAVE_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(SAVE_IDB_STORE)) {
          db.createObjectStore(SAVE_IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function readSaveFromIndexedDB(): Promise<GameState | null> {
  const db = await openSaveDatabase();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SAVE_IDB_STORE, 'readonly');
      const store = tx.objectStore(SAVE_IDB_STORE);
      const getReq = store.get(SAVE_STORAGE_KEY);
      getReq.onsuccess = () => {
        const raw = getReq.result as GameState | undefined;
        resolve(migrateParsedSave(raw));
      };
      getReq.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
      tx.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function writeSaveToIndexedDB(state: GameState): Promise<boolean> {
  const db = await openSaveDatabase();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SAVE_IDB_STORE, 'readwrite');
      const store = tx.objectStore(SAVE_IDB_STORE);
      const putReq = store.put(state, SAVE_STORAGE_KEY);
      putReq.onerror = () => resolve(false);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function persistSaveState(state: GameState): Promise<void> {
  const okIdb = await writeSaveToIndexedDB(state);
  if (okIdb) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(SAVE_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
    return;
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SAVE_STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // Ignore storage quota errors
  }
}
