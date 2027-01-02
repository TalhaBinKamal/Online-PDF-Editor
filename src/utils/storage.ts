import type { RecentDocumentRecord, SavedSignature } from '../types/pdf';

// Keep the original storage names so existing recent files and signatures still load.
const DB_NAME = 'AcrobatStudioDB';
const DB_VERSION = 1;
const RECENT_STORE = 'recentDocuments';
const SIG_KEY = 'acrobat_studio_saved_signatures_v1';
const THEME_KEY = 'acrobat_studio_theme_v1';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(RECENT_STORE)) {
        db.createObjectStore(RECENT_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveRecentDocument(doc: RecentDocumentRecord): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(RECENT_STORE, 'readwrite');
      tx.objectStore(RECENT_STORE).put(doc);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // IndexedDB unavailable in restricted environments; ignore gracefully
  }
}

export async function loadRecentDocuments(): Promise<RecentDocumentRecord[]> {
  try {
    const db = await openDatabase();
    const records = await new Promise<RecentDocumentRecord[]>((resolve, reject) => {
      const tx = db.transaction(RECENT_STORE, 'readonly');
      const req = tx.objectStore(RECENT_STORE).getAll();
      req.onsuccess = () => resolve((req.result as RecentDocumentRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const old = records.slice(10);
    if (old.length) {
      // Files past the tenth never appear in the list, so do not keep loading them.
      const store = db.transaction(RECENT_STORE, 'readwrite').objectStore(RECENT_STORE);
      old.forEach(record => store.delete(record.id));
    }
    db.close();
    return records.slice(0, 10);
  } catch {
    return [];
  }
}

export async function deleteRecentDocument(id: string): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(RECENT_STORE, 'readwrite');
      tx.objectStore(RECENT_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore storage deletion failure
  }
}

export function loadSavedSignatures(): SavedSignature[] {
  try {
    const raw = localStorage.getItem(SIG_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as SavedSignature[];
  } catch {
    return [];
  }
}

export function persistSavedSignatures(list: SavedSignature[]): void {
  try {
    localStorage.setItem(SIG_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage quota issues
  }
}

export function loadPreferredTheme(): 'light' | 'dark' {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // Ignore
  }
  return 'light';
}

export function persistPreferredTheme(theme: 'light' | 'dark'): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Ignore
  }
}
