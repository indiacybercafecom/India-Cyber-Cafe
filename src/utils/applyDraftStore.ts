/**
 * Local (on-device) draft storage for the Apply form.
 *
 * Text fields and selected files are kept in IndexedDB so an accidental
 * reload, tab close, or app minimise does not wipe what the user filled in.
 * Nothing here is sent to the server; drafts expire automatically and are
 * cleared after a successful submission.
 */

const DB_NAME = 'icc-apply-drafts';
const DB_VERSION = 1;
const STORE = 'drafts';

/** Drafts older than this are discarded (shared cyber-cafe computers). */
export const APPLY_DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

interface StoredFile {
  name: string;
  type: string;
  lastModified: number;
  data: ArrayBuffer;
}

interface DraftDataRecord {
  subserviceName: string;
  formData: Record<string, any>;
  savedAt: number;
}

interface DraftFilesRecord {
  subserviceName: string;
  files: Record<string, StoredFile[]>;
  savedAt: number;
}

export interface ApplyDraft {
  subserviceName: string;
  formData: Record<string, any>;
  files: Record<string, File[]>;
  savedAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

function run<T = unknown>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest): Promise<T> {
  return openDb().then(
    db =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        req.onsuccess = () => resolve(req.result as T);
        req.onerror = () => reject(req.error);
      })
  );
}

const dataKey = (key: string) => `${key}:data`;
const filesKey = (key: string) => `${key}:files`;

export async function saveDraftData(key: string, subserviceName: string, formData: Record<string, any>): Promise<void> {
  try {
    const hasValues = Object.values(formData).some(v =>
      Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && String(v).trim() !== ''
    );
    if (!hasValues) {
      await run('readwrite', s => s.delete(dataKey(key)));
      return;
    }
    const record: DraftDataRecord = { subserviceName, formData, savedAt: Date.now() };
    await run('readwrite', s => s.put(record, dataKey(key)));
  } catch {
    /* storage unavailable (private mode, quota) – form still works normally */
  }
}

export async function saveDraftFiles(key: string, subserviceName: string, files: Record<string, File[]>): Promise<void> {
  try {
    const entries = Object.entries(files).filter(([, list]) => list && list.length > 0);
    if (entries.length === 0) {
      await run('readwrite', s => s.delete(filesKey(key)));
      return;
    }
    const stored: Record<string, StoredFile[]> = {};
    for (const [label, list] of entries) {
      stored[label] = await Promise.all(
        list.map(async file => ({
          name: file.name,
          type: file.type,
          lastModified: file.lastModified,
          data: await file.arrayBuffer(),
        }))
      );
    }
    const record: DraftFilesRecord = { subserviceName, files: stored, savedAt: Date.now() };
    await run('readwrite', s => s.put(record, filesKey(key)));
  } catch {
    /* ignore – best effort */
  }
}

export async function loadDraft(key: string): Promise<ApplyDraft | null> {
  try {
    const [data, fileRec] = await Promise.all([
      run<DraftDataRecord | undefined>('readonly', s => s.get(dataKey(key))),
      run<DraftFilesRecord | undefined>('readonly', s => s.get(filesKey(key))),
    ]);
    const now = Date.now();
    const freshData = data && now - data.savedAt < APPLY_DRAFT_TTL_MS ? data : undefined;
    const freshFiles = fileRec && now - fileRec.savedAt < APPLY_DRAFT_TTL_MS ? fileRec : undefined;
    if ((data && !freshData) || (fileRec && !freshFiles)) {
      // Expired parts are removed so personal documents don't linger on the device.
      if (data && !freshData) await run('readwrite', s => s.delete(dataKey(key)));
      if (fileRec && !freshFiles) await run('readwrite', s => s.delete(filesKey(key)));
    }
    if (!freshData && !freshFiles) return null;

    const files: Record<string, File[]> = {};
    if (freshFiles) {
      for (const [label, list] of Object.entries(freshFiles.files)) {
        files[label] = list.map(f => new File([f.data], f.name, { type: f.type, lastModified: f.lastModified }));
      }
    }
    return {
      subserviceName: freshData?.subserviceName ?? freshFiles?.subserviceName ?? '',
      formData: freshData?.formData ?? {},
      files,
      savedAt: Math.max(freshData?.savedAt ?? 0, freshFiles?.savedAt ?? 0),
    };
  } catch {
    return null;
  }
}

export async function clearDraft(key: string): Promise<void> {
  try {
    await run('readwrite', s => s.delete(dataKey(key)));
    await run('readwrite', s => s.delete(filesKey(key)));
  } catch {
    /* ignore */
  }
}

/** Removes every expired draft on this device. */
export async function purgeExpiredDrafts(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const req = tx.objectStore(STORE).openCursor();
      const now = Date.now();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return resolve();
        const value = cursor.value as { savedAt?: number };
        if (!value?.savedAt || now - value.savedAt >= APPLY_DRAFT_TTL_MS) cursor.delete();
        cursor.continue();
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    /* ignore */
  }
}

/** Wipes all saved drafts on this device (used on logout). */
export async function clearAllDrafts(): Promise<void> {
  try {
    await run('readwrite', s => s.clear());
  } catch {
    /* ignore */
  }
}
