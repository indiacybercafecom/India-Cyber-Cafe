/**
 * On-device save of the /tools AI chat (messages, immutable file vault,
 * operation timeline, undo/redo cursor, composer drafts, and chat state)
 * in IndexedDB. Nothing is sent to the server. Everything stays until the
 * user explicitly taps "Clear chat".
 */
const DB_NAME = 'icc-tools-chat';
const STORE = 'chat';
const KEY = 'current';
export const TOOLS_CHAT_TTL_MS = 24 * 60 * 60 * 1000;

export interface StoredFileRecord {
  id: string;
  file: File;
  name: string;
  type: string;
  size: number;
  pages?: number;
  origin: 'upload' | 'output';
  parentIds: string[];
  operation?: string;
  msgId?: string;
  batchId?: string;
  createdAt: number;
}

export interface ToolsChatSnapshot {
  msgs: any[];        // Blobs/Files are stored natively by IndexedDB (object URLs are rebuilt on load)
  files?: any[];      // legacy field (migrated into fileRecords + timeline on load)
  draftFiles?: any[];
  lastUploaded?: any[];
  lastOut: any[];
  preferSource?: 'upload' | 'out';
  fileRecords?: Record<string, StoredFileRecord>;
  timeline?: any[];
  cursor?: number;
  originalBatchIds?: string[];
  chat: any;
  savedAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;
function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB unavailable'));
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  return dbPromise;
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return openDb().then(db => new Promise<T | undefined>((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(req ? (req as IDBRequest<T>).result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

/** Drop what can't be cloned (object URLs are strings, fine; functions are not expected). */
function clean<T>(v: T): T {
  return JSON.parse(JSON.stringify(v, (_k, x) => (x instanceof Blob ? undefined : x))) as T;
}

export async function saveToolsChat(s: Omit<ToolsChatSnapshot, 'savedAt'>): Promise<void> {
  try {
    const snap: ToolsChatSnapshot = { ...s, chat: clean(s.chat), savedAt: Date.now() };
    await tx('readwrite', st => st.put(snap, KEY));
  } catch { /* storage full / private mode: chat just won't survive a reload */ }
}

export async function loadToolsChat(): Promise<ToolsChatSnapshot | null> {
  try {
    const snap = (await tx<ToolsChatSnapshot>('readonly', st => st.get(KEY))) || null;
    if (!snap) return null;
    return snap;
  } catch { return null; }
}

export async function clearToolsChat(): Promise<void> {
  try { await tx('readwrite', st => st.delete(KEY)); } catch { /* ignore */ }
}

/** Split "rotate page 1 and add page numbers" into separate steps (no AI). */
export function splitSteps(text: string): string[] {
  const parts = (text || '')
    .split(/\s*(?:,?\s*\b(?:and then|then|after that|uske baad|iske baad|fir|phir|and also|and|aur|also|or phir|or)\b\s*|[;\n]+|\s*,\s*(?=[a-z]))\s*/i)
    .map(p => p.replace(/\b(bhi|also|too)\b/gi, ' ').replace(/\s+/g, ' ').trim())
    .filter(p => p.length > 2);
  return parts;
}
