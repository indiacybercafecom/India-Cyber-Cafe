/**
 * Hand-off helper: the /tools chat passes a photo + planned edits to the Edit Image view.
 * Uses in-memory hand-off inside the same document (Side Panel -> Side Panel),
 * plus IndexedDB persistence so Popup -> Side Panel hand-off transfers full image blobs
 * across separate MV3 extension windows without hitting chrome.storage quotas.
 */
import type { EditImageArgs } from '../../server-shared/toolsText';

export type EditImageTab =
  | 'select'
  | 'crop'
  | 'rotate'
  | 'resize'
  | 'adjust'
  | 'filters'
  | 'text'
  | 'draw'
  | 'blur'
  | 'watermark'
  | 'logo'
  | 'background'
  | 'border';

export interface PendingEditImage {
  file: File;
  args: EditImageArgs;
  tab: EditImageTab;
}

const DB_NAME = 'icc-ext-edit-image-handoff';
const DB_VERSION = 1;
const STORE_NAME = 'handoff';
const RECORD_KEY = 'pending';

interface StoredPendingEditImage {
  blob: Blob;
  name: string;
  type: string;
  lastModified: number;
  args: EditImageArgs;
  tab: EditImageTab;
  createdAt: number;
}

let pending: PendingEditImage | null = null;

export function setPendingEditImage(p: PendingEditImage | null) {
  pending = p;
}

export function takePendingEditImage(): PendingEditImage | null {
  const p = pending;
  pending = null;
  return p;
}

function openHandoffDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

/** Persist a pending Edit Image hand-off in IndexedDB for Popup -> Side Panel transfer. */
export async function persistPendingEditImage(p: PendingEditImage): Promise<void> {
  pending = p;
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openHandoffDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const record: StoredPendingEditImage = {
        blob: p.file,
        name: p.file.name,
        type: p.file.type,
        lastModified: p.file.lastModified || Date.now(),
        args: p.args,
        tab: p.tab,
        createdAt: Date.now(),
      };
      tx.objectStore(STORE_NAME).put(record, RECORD_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed'));
    });
    db.close();
  } catch {
    // Fallback: in-memory hand-off still works inside the same view.
  }
}

/** Consume any pending hand-off from memory first, then IndexedDB (Popup -> Side Panel). */
export async function consumePendingEditImage(): Promise<PendingEditImage | null> {
  const inMem = takePendingEditImage();
  if (inMem) {
    if (typeof indexedDB !== 'undefined') {
      void clearPersistedPendingEditImage();
    }
    return inMem;
  }
  if (typeof indexedDB === 'undefined') return null;
  try {
    const db = await openHandoffDb();
    const record = await new Promise<StoredPendingEditImage | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(RECORD_KEY);
      req.onsuccess = () => resolve(req.result as StoredPendingEditImage | undefined);
      req.onerror = () => reject(req.error || new Error('IndexedDB read failed'));
    });
    if (record) {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(RECORD_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }
    db.close();
    if (!record || !record.blob) return null;
    // Ignore stale hand-offs older than 5 minutes.
    if (Date.now() - record.createdAt > 5 * 60_000) return null;
    const file = new File([record.blob], record.name || 'photo.png', {
      type: record.type || record.blob.type || 'image/png',
      lastModified: record.lastModified || Date.now(),
    });
    return { file, args: record.args || {}, tab: record.tab || 'select' };
  } catch {
    return null;
  }
}

async function clearPersistedPendingEditImage(): Promise<void> {
  try {
    const db = await openHandoffDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(RECORD_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    /* ignore */
  }
}

/** Which editor tab fits what the user asked for ("crop karna hai" -> crop, "chehra chhupao" -> blur). */
export function tabForArgs(args: EditImageArgs, text = ''): EditImageTab {
  const t = text.toLowerCase();
  if (/\b(crop|kaat|kaato|cut)\b/.test(t)) return 'crop';
  if (/\b(chehra|chehre|face|blur|chhupao|chupao|hide|dhundhla)\b/.test(t)) return 'blur';
  if (/\b(draw|pen|sticker)\b/.test(t)) return 'draw';
  if (/\b(seedha|sidha|straighten)\b/.test(t)) return 'rotate';
  const ops = String(args.ops || '').split(',');
  if (ops.includes('watermark')) return 'watermark';
  if (ops.includes('text')) return 'text';
  if (ops.includes('bg_remove') || ops.includes('bg_fill')) return 'background';
  if (ops.includes('preset') || ops.includes('resize')) return 'resize';
  return 'select';
}
