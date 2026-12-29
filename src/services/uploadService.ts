import { auth, storage } from '../firebase';
import { ref, uploadBytesResumable, getDownloadURL, deleteObject } from 'firebase/storage';
import { getFriendlyErrorMessage } from '../utils/errorHandler';
import {
  MAX_DIGITAL_FILE_SIZE,
  getCanonicalDigitalMime,
  getDigitalExtensionError,
  getDigitalFileExtension,
  isAllowedDigitalExtension,
} from '../server/digitalFilePolicy';
import {
  DEFAULT_STORAGE_BUCKETS,
  DEFAULT_WEBP_QUALITY,
  MAX_STORED_IMAGE_BYTES,
  WEBP_EXTENSION,
  WEBP_MIME,
  isAdminImageFolder,
  isOwnedImageUrl,
  parseStorageDownloadUrl,
  sanitizeStorageFolder,
} from '../server/imagePolicy';
import { convertImageToWebP, validateImageSourceFile, WebPConversionResult } from './webpConverter';

export const MAX_SERVICE_FILE_SIZE = 5 * 1024 * 1024;
export { MAX_DIGITAL_FILE_SIZE };

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp'
]);

const ALLOWED_EXTENSIONS = new Set(['pdf', 'jpg', 'jpeg', 'png', 'webp']);

/** Upload categories whose objects live at `<category>/<uid>/<file>` (see storage.rules). */
const OWNER_SCOPED_CATEGORIES = new Set(['applications', 'custom-images', 'order-notes']);

export interface UploadFileOptions {
  category?: string;
  uploadId?: string;
  maxSizeBytes?: number;
  allowUnauthenticated?: boolean;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxRetries?: number;
  /** Optional Cache-Control metadata for the stored object. */
  cacheControl?: string;
}

function getFileExtension(fileName: string): string {
  return getDigitalFileExtension(fileName);
}

async function validateUploadFile(file: File, maxSizeBytes?: number, allowUnauthenticated?: boolean, category?: string): Promise<DigitalUploadValidation> {
  if (!allowUnauthenticated && !auth.currentUser) {
    throw new Error('Authentication required to upload files.');
  }
  if (file.size <= 0) {
    throw new Error(`File "${file.name}" is empty.`);
  }
  const policyLimit = category === 'digital-products' ? MAX_DIGITAL_FILE_SIZE : MAX_SERVICE_FILE_SIZE;
  const effectiveLimit = Math.min(maxSizeBytes ?? policyLimit, policyLimit);
  if (file.size > effectiveLimit) {
    throw new Error(`File "${file.name}" exceeds the ${Math.round(effectiveLimit / (1024 * 1024))} MB limit.`);
  }

  const cleanExt = getFileExtension(file.name);
  const mime = (file.type || '').toLowerCase().trim();

  if (category === 'digital-products') {
    return validateDigitalUploadFile(file);
  }

  const genericMimeToExtension: Record<string, ReadonlySet<string>> = {
    'application/pdf': new Set(['pdf']),
    'image/jpeg': new Set(['jpg', 'jpeg']),
    'image/png': new Set(['png']),
    'image/webp': new Set(['webp']),
  };
  if (!cleanExt || !ALLOWED_EXTENSIONS.has(cleanExt)) {
    throw new Error(`Invalid file type "${file.name}". Only PDF and standard image formats (JPG, PNG, WEBP) are allowed.`);
  }
  if (mime && (!ALLOWED_MIME_TYPES.has(mime) || !genericMimeToExtension[mime]?.has(cleanExt))) {
    throw new Error(`Invalid file type "${file.name}". The file extension does not match its MIME type.`);
  }
  if (!mime) {
    throw new Error(`Invalid file type "${file.name}". A supported MIME type is required.`);
  }
  return { cleanExt, mime };
}

function uploadOnceResumable(
  file: File,
  _cleanExt: string,
  contentType: string,
  options: UploadFileOptions,
  filePath: string
): Promise<string> {
  const {
    onProgress,
    signal,
    timeoutMs = options.category === 'digital-products' ? 180000 : 45000,
  } = options;

  if (signal?.aborted) {
    return Promise.reject(new DOMException('Upload cancelled', 'AbortError'));
  }

  const storageRef = ref(storage, filePath);
  const metadata: { contentType: string; cacheControl?: string } = {
    contentType,
  };
  if (options.cacheControl) metadata.cacheControl = options.cacheControl;

  return new Promise<string>((resolve, reject) => {
    const uploadTask = uploadBytesResumable(storageRef, file, metadata);
    let settled = false;
    let lastBytesTransferred = -1;

    let timer: ReturnType<typeof setTimeout>;
    const resetStallTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        try { uploadTask.cancel(); } catch {}
        failWith(new Error(`Upload timed out for "${file.name}". Please check your connection and try again.`));
      }, timeoutMs);
    };

    const cleanup = () => {
      clearTimeout(timer);
      if (signal && onAbort) {
        signal.removeEventListener('abort', onAbort);
      }
    };

    const failWith = (err: any) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onAbort = () => {
      try { uploadTask.cancel(); } catch {}
      failWith(new DOMException('Upload cancelled', 'AbortError'));
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    resetStallTimer();

    uploadTask.on(
      'state_changed',
      (snapshot) => {
        if (settled) return;
        if (snapshot.bytesTransferred > lastBytesTransferred) {
          lastBytesTransferred = snapshot.bytesTransferred;
          resetStallTimer();
        }
        const pct = snapshot.totalBytes > 0
          ? Math.min(99, Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100))
          : 0;
        onProgress?.(pct);
      },
      (error) => {
        failWith(error);
      },
      async () => {
        if (settled) return;
        try {
          const downloadURL = await getDownloadURL(uploadTask.snapshot.ref);
          onProgress?.(100);
          settled = true;
          cleanup();
          resolve(downloadURL);
        } catch (err) {
          failWith(err);
        }
      }
    );
  });
}

/**
 * Streams a body to an admin-only server endpoint (Firebase Admin SDK) with
 * progress and cancellation. Used when deployed Storage rules are older than the
 * client and reject a direct upload.
 */
async function uploadViaAdminServer(
  endpoint: string,
  body: Blob,
  contentType: string,
  options: Pick<UploadFileOptions, 'signal' | 'onProgress' | 'timeoutMs'>,
  label: string
): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Admin authentication is required to upload this file.');
  }
  const idToken = await currentUser.getIdToken();

  return new Promise<string>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let settled = false;

    const cleanup = () => {
      if (options.signal) {
        options.signal.removeEventListener('abort', onAbort);
      }
    };

    const fail = (err: any) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onAbort = () => {
      try { xhr.abort(); } catch {}
      fail(new DOMException('Upload cancelled', 'AbortError'));
    };

    if (options.signal?.aborted) {
      fail(new DOMException('Upload cancelled', 'AbortError'));
      return;
    }
    options.signal?.addEventListener('abort', onAbort, { once: true });

    xhr.open('POST', endpoint, true);
    xhr.setRequestHeader('Authorization', `Bearer ${idToken}`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('X-File-Content-Type', contentType || 'application/octet-stream');
    xhr.timeout = Math.max(options.timeoutMs ?? 600000, 180000);

    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable || settled) return;
      const pct = Math.min(99, Math.round((event.loaded / event.total) * 100));
      options.onProgress?.(pct);
    };

    xhr.onload = () => {
      if (settled) return;
      let parsed: any = null;
      try {
        parsed = JSON.parse(xhr.responseText || '{}');
      } catch {}
      if (xhr.status >= 200 && xhr.status < 300 && parsed?.success && parsed?.url) {
        options.onProgress?.(100);
        settled = true;
        cleanup();
        resolve(String(parsed.url));
      } else {
        fail(new Error(parsed?.error || `Server upload failed (HTTP ${xhr.status}).`));
      }
    };

    xhr.onerror = () => fail(new Error(`Network error while uploading ${label}. Please check your connection and try again.`));
    xhr.ontimeout = () => fail(new Error(`Upload timed out for ${label}. Please try again.`));

    xhr.send(body);
  });
}

function uploadDigitalViaServerFallback(
  file: File,
  uploadId: string,
  contentType: string,
  options: UploadFileOptions
): Promise<string> {
  const endpoint = `/api/admin/store/digital-upload?fileName=${encodeURIComponent(file.name)}&uploadId=${encodeURIComponent(uploadId)}`;
  return uploadViaAdminServer(endpoint, file, contentType, options, `"${file.name}"`);
}

function isRetryableUploadError(err: any): boolean {
  if (!err || err.name === 'AbortError' || err?.code === 'storage/canceled') return false;
  const code = String(err?.code || '');
  if (code === 'storage/unauthorized' || code === 'storage/invalid-argument') return false;
  return true;
}

function waitForRetry(delayMs: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>;
    const cleanup = () => signal?.removeEventListener('abort', onAbort);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(new DOMException('Upload cancelled', 'AbortError'));
    };

    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => {
      cleanup();
      resolve();
    }, delayMs);
  });
}

/**
 * Shared resumable upload loop with retries/backoff. `onUnauthorized` lets a
 * caller hand the same bytes to an admin server fallback when deployed Storage
 * rules reject the direct upload.
 */
async function uploadToStorageWithRetry(
  file: File,
  cleanExt: string,
  mime: string,
  filePath: string,
  options: UploadFileOptions,
  onUnauthorized?: () => Promise<string>
): Promise<string> {
  const maxRetries = Math.max(0, options.maxRetries ?? 2);
  let lastError: any = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (options.signal?.aborted) {
      throw new DOMException('Upload cancelled', 'AbortError');
    }
    try {
      return await uploadOnceResumable(file, cleanExt, mime, options, filePath);
    } catch (error: any) {
      lastError = error;
      if (onUnauthorized && String(error?.code || '') === 'storage/unauthorized') {
        try {
          return await onUnauthorized();
        } catch (fallbackError: any) {
          lastError = fallbackError;
          break;
        }
      }
      if (attempt < maxRetries && isRetryableUploadError(error)) {
        const delayMs = 400 * Math.pow(2, attempt);
        await waitForRetry(delayMs, options.signal);
        continue;
      }
      break;
    }
  }

  try { await deleteObject(ref(storage, filePath)); } catch {}
  console.error('File Upload Error:', lastError);
  if (lastError?.name === 'AbortError') {
    throw lastError;
  }
  const friendly = getFriendlyErrorMessage(lastError, 'Unable to upload file. Please try again.');
  throw new Error(friendly);
}

export async function uploadFileWithRetry(
  file: File,
  options: UploadFileOptions = {}
): Promise<string> {
  const { cleanExt, mime } = await validateUploadFile(file, options.maxSizeBytes, options.allowUnauthenticated, options.category);
  const category = options.category ?? 'general';
  const safeCategory = category.replace(/[^a-zA-Z0-9_-]/g, '') || 'general';
  const randomString = Math.random().toString(36).substring(2, 14);
  const uploadId = options.uploadId?.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100) || `${Date.now()}_${randomString}`;
  // Customer uploads are stored under the uploader's UID so Storage rules can
  // restrict them to their owner (and admins) instead of every signed-in user.
  const ownerUid = auth.currentUser?.uid?.replace(/[^a-zA-Z0-9_-]/g, '') || '';
  const filePath = OWNER_SCOPED_CATEGORIES.has(safeCategory) && ownerUid
    ? `${safeCategory}/${ownerUid}/${uploadId}.${cleanExt}`
    : `${safeCategory}/${uploadId}.${cleanExt}`;

  // If direct Firebase Storage upload is blocked by older deployed storage.rules
  // (e.g., for .mp3, .mp4, or files > 5MB), seamlessly fall back to the admin server streaming upload.
  const digitalFallback = category === 'digital-products'
    ? () => uploadDigitalViaServerFallback(file, uploadId, mime, options)
    : undefined;

  return uploadToStorageWithRetry(file, cleanExt, mime, filePath, options, digitalFallback);
}

// ---------------------------------------------------------------------------
// Centralized image pipeline: every image upload converts to WebP first.
// ---------------------------------------------------------------------------

export type ImageUploadPhase = 'converting' | 'uploading';

export interface ImageUploadOptions {
  /** Storage folder, e.g. "products", "site-images/services", "avatars", "reviews/<productId>". */
  folder: string;
  /** WebP quality 0-100 (default 95). */
  quality?: number;
  /** Optional cap on the longest side in px (aspect ratio kept). Omit to keep original dimensions. */
  maxDimension?: number;
  /** Largest stored (converted) file. Defaults to 5 MB. */
  maxSizeBytes?: number;
  /** Largest source file accepted before conversion. */
  maxSourceBytes?: number;
  uploadId?: string;
  onProgress?: (percent: number) => void;
  onPhase?: (phase: ImageUploadPhase) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxRetries?: number;
}

export interface UploadedImage {
  url: string;
  path: string;
  contentType: typeof WEBP_MIME;
  width: number;
  height: number;
  bytes: number;
  originalBytes: number;
  conversion: WebPConversionResult;
}

const CONVERSION_PROGRESS_SHARE = 10;

function getStorageBuckets(): string[] {
  const configured = String((storage.app.options as any)?.storageBucket || '').trim();
  return Array.from(new Set([configured, ...DEFAULT_STORAGE_BUCKETS].filter(Boolean)));
}

/** Validates an image file before any work (type, size). Throws a user-friendly Error. */
export function validateImageFile(file: File, maxSourceBytes?: number): void {
  validateImageSourceFile(file, maxSourceBytes);
}

/**
 * The one entry point for image uploads: validates, converts to WebP (quality 95,
 * transparency/dimensions preserved), and stores it as `<folder>/<id>.webp` with
 * Content-Type image/webp. Admin catalog folders fall back to the admin server
 * when deployed Storage rules reject the direct upload.
 */
export async function uploadImageAsWebP(file: File, options: ImageUploadOptions): Promise<UploadedImage> {
  if (!auth.currentUser) {
    throw new Error('Authentication required to upload images.');
  }
  validateImageSourceFile(file, options.maxSourceBytes);
  if (options.signal?.aborted) throw new DOMException('Upload cancelled', 'AbortError');

  const maxSizeBytes = Math.min(options.maxSizeBytes ?? MAX_STORED_IMAGE_BYTES, MAX_STORED_IMAGE_BYTES);
  options.onPhase?.('converting');
  options.onProgress?.(1);
  const conversion = await convertImageToWebP(file, {
    quality: options.quality ?? DEFAULT_WEBP_QUALITY,
    maxDimension: options.maxDimension,
    maxOutputBytes: maxSizeBytes,
  });
  if (options.signal?.aborted) throw new DOMException('Upload cancelled', 'AbortError');
  options.onProgress?.(CONVERSION_PROGRESS_SHARE);

  const baseFolder = sanitizeStorageFolder(options.folder, 'images');
  // Customer image folders (avatars, review photos) are scoped to the uploader's
  // UID so Storage rules only let the owner create/replace/delete them.
  const imageOwnerUid = auth.currentUser.uid.replace(/[^a-zA-Z0-9_-]/g, '');
  const isOwnerScopedImageFolder = baseFolder === 'avatars' || /^reviews\/[^/]+$/.test(baseFolder);
  const folder = isOwnerScopedImageFolder && imageOwnerUid ? `${baseFolder}/${imageOwnerUid}` : baseFolder;
  const randomString = Math.random().toString(36).substring(2, 14);
  const uploadId = options.uploadId?.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100) || `${Date.now()}_${randomString}`;
  const objectPath = `${folder}/${uploadId}.${WEBP_EXTENSION}`;
  const webpFile = new File([conversion.blob], `${uploadId}.${WEBP_EXTENSION}`, { type: WEBP_MIME });

  const mapProgress = (pct: number) => {
    options.onProgress?.(Math.min(100, CONVERSION_PROGRESS_SHARE + Math.round((pct * (100 - CONVERSION_PROGRESS_SHARE)) / 100)));
  };
  const uploadOptions: UploadFileOptions = {
    category: folder,
    uploadId,
    onProgress: mapProgress,
    signal: options.signal,
    timeoutMs: options.timeoutMs,
    maxRetries: options.maxRetries,
    cacheControl: 'public, max-age=31536000, immutable',
  };

  const adminFallback = isAdminImageFolder(folder)
    ? () => uploadViaAdminServer(
        `/api/admin/images/upload?folder=${encodeURIComponent(folder)}&uploadId=${encodeURIComponent(uploadId)}`,
        webpFile,
        WEBP_MIME,
        { signal: options.signal, onProgress: mapProgress, timeoutMs: options.timeoutMs },
        `"${file.name}"`
      )
    : undefined;

  options.onPhase?.('uploading');
  const url = await uploadToStorageWithRetry(webpFile, WEBP_EXTENSION, WEBP_MIME, objectPath, uploadOptions, adminFallback);
  options.onProgress?.(100);

  return {
    url,
    path: parseStorageDownloadUrl(url)?.path || objectPath,
    contentType: WEBP_MIME,
    width: conversion.width,
    height: conversion.height,
    bytes: conversion.bytes,
    originalBytes: conversion.originalBytes,
    conversion,
  };
}

/** True only for Storage download URLs of site-owned catalog images (never external links). */
export function isOwnedImage(url: string): boolean {
  return isOwnedImageUrl(url, getStorageBuckets());
}

async function deleteImageViaAdminServer(url: string): Promise<boolean> {
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) return false;
  const response = await fetch('/api/admin/images/delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
    body: JSON.stringify({ url }),
  });
  const result = await response.json().catch(() => null);
  return Boolean(response.ok && result?.success);
}

/**
 * Best-effort removal of a replaced/removed catalog image. Only acts on
 * Storage objects under site-owned image prefixes; external URLs, customer
 * uploads and other files are left untouched. Never throws.
 */
export async function deleteOwnedImage(url: string): Promise<boolean> {
  if (!url || !isOwnedImage(url)) return false;
  const parsed = parseStorageDownloadUrl(url);
  if (!parsed) return false;
  try {
    await deleteObject(ref(storage, parsed.path));
    return true;
  } catch (error: any) {
    const code = String(error?.code || '');
    if (code === 'storage/object-not-found') return true;
    if (code === 'storage/unauthorized') {
      try {
        return await deleteImageViaAdminServer(url);
      } catch (fallbackError) {
        console.warn('[images] Could not remove replaced image:', fallbackError);
        return false;
      }
    }
    console.warn('[images] Could not remove replaced image:', error);
    return false;
  }
}

export async function uploadFile(file: File, category: string = 'general', maxSizeBytes?: number): Promise<string> {
  return uploadFileWithRetry(file, { category, maxSizeBytes });
}

export async function deleteUploadedDigitalFile(downloadUrl: string): Promise<void> {
  const storageRef = ref(storage, downloadUrl);
  if (!storageRef.fullPath.startsWith('digital-products/')) {
    throw new Error('Refusing to delete a file outside digital product storage.');
  }
  await deleteObject(storageRef);
}

export interface BoundedUploadOptions {
  concurrency?: number;
  signal?: AbortSignal;
  onProgress?: (completed: number, total: number, percent: number) => void;
}

/**
 * Uploads an arbitrary list of file tasks in bounded parallel batches, reporting
 * aggregate progress and cancelling cleanly via AbortSignal.
 */
export async function uploadFilesBounded<TItem, TResult = string>(
  items: TItem[],
  uploader: (item: TItem, index: number, reportItemProgress: (pct: number) => void) => Promise<TResult>,
  options: BoundedUploadOptions = {}
): Promise<TResult[]> {
  if (items.length === 0) return [];
  const concurrency = Math.max(1, Math.min(items.length, options.concurrency ?? 3));
  const results = new Array<TResult>(items.length);
  const perItemProgress = new Array<number>(items.length).fill(0);
  let completedCount = 0;
  let nextIndex = 0;
  let firstError: any = null;

  const emitAggregate = () => {
    if (!options.onProgress) return;
    const sumPct = perItemProgress.reduce((acc, v) => acc + v, 0);
    const totalPct = Math.min(100, Math.round(sumPct / items.length));
    options.onProgress(completedCount, items.length, totalPct);
  };

  const worker = async () => {
    while (!firstError) {
      if (options.signal?.aborted) {
        firstError = new DOMException('Upload cancelled', 'AbortError');
        return;
      }
      const idx = nextIndex++;
      if (idx >= items.length) return;
      try {
        const res = await uploader(items[idx], idx, (pct) => {
          perItemProgress[idx] = Math.max(perItemProgress[idx], Math.min(100, pct));
          emitAggregate();
        });
        results[idx] = res;
        perItemProgress[idx] = 100;
        completedCount += 1;
        emitAggregate();
      } catch (err) {
        firstError = err;
        return;
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  if (firstError) {
    throw firstError;
  }
  return results;
}

export interface DigitalUploadValidation {
  cleanExt: string;
  mime: string;
}

export async function validateDigitalUploadFile(file: File): Promise<DigitalUploadValidation> {
  if (file.size <= 0) throw new Error(`File "${file.name}" is empty.`);
  if (file.size > MAX_DIGITAL_FILE_SIZE) {
    throw new Error(`File "${file.name}" exceeds the ${Math.round(MAX_DIGITAL_FILE_SIZE / (1024 * 1024))} MB limit.`);
  }

  const cleanExt = getFileExtension(file.name);
  if (!isAllowedDigitalExtension(cleanExt)) {
    throw new Error(getDigitalExtensionError(cleanExt));
  }

  // Light content sanity check: reject disguised HTML/SVG payloads masquerading as another type
  try {
    const headBytes = new Uint8Array(await file.slice(0, 64).arrayBuffer());
    const headText = String.fromCharCode(...headBytes).trimStart().toLowerCase();
    if (
      headText.startsWith('<!doctype html') ||
      headText.startsWith('<html') ||
      headText.startsWith('<svg') ||
      headText.startsWith('<script')
    ) {
      throw new Error(`File "${file.name}" contains active web markup and cannot be uploaded as a digital product.`);
    }
  } catch (err: any) {
    if (err?.message?.includes('active web markup')) throw err;
  }

  const canonicalMime = getCanonicalDigitalMime(cleanExt, file.type);
  return { cleanExt, mime: canonicalMime };
}
