/**
 * Shared image policy for the centralized WebP image pipeline.
 *
 * Imported by both the browser (src/services/uploadService.ts) and the server
 * (src/server/adminImageService.ts) so the rules for where images live, which
 * storage objects the site owns, and what a valid WebP payload looks like are
 * defined exactly once.
 */

export const WEBP_MIME = 'image/webp';
export const WEBP_EXTENSION = 'webp';

/** Default WebP encoder quality (0-100). */
export const DEFAULT_WEBP_QUALITY = 95;

/** Largest converted image stored for catalog/admin images. */
export const MAX_STORED_IMAGE_BYTES = 5 * 1024 * 1024;

/** Largest source image accepted before conversion (decoding happens on-device). */
export const MAX_SOURCE_IMAGE_BYTES = 25 * 1024 * 1024;

/** WebP's hard per-side limit. */
export const WEBP_MAX_DIMENSION = 16383;

/**
 * Upper bound on decoded pixels. iOS Safari refuses canvases above ~16.7 MP, so
 * larger photos are scaled down proportionally (aspect ratio preserved) to fit.
 */
export const MAX_CANVAS_PIXELS = 16_777_216;

/** Source formats the browser can decode and we convert to WebP. GIF is excluded on purpose (animation would be lost). */
export const CONVERTIBLE_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/bmp',
] as const;

export const CONVERTIBLE_IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'avif', 'bmp'] as const;

export const IMAGE_INPUT_ACCEPT = 'image/jpeg,image/png,image/webp,image/avif,image/bmp,.jpg,.jpeg,.png,.webp,.avif,.bmp';

/**
 * Storage folders that hold admin-managed catalog images. Uploads through the
 * admin server fallback are restricted to these folders.
 */
export const ADMIN_IMAGE_FOLDERS = [
  'products',
  'site-images/services',
  'site-images/subservices',
  'site-images/categories',
  'site-images/documents',
] as const;

export type AdminImageFolder = typeof ADMIN_IMAGE_FOLDERS[number];

/**
 * Storage prefixes whose objects this site owns and may delete when an admin
 * replaces or removes an image. Anything else (external links, customer
 * uploads, attachments, digital products) is never deleted by the image pipeline.
 */
export const OWNED_IMAGE_PREFIXES = ['products/', 'site-images/'] as const;

export const DEFAULT_STORAGE_BUCKETS = ['india-cyber-cafe-free'];

export function isAdminImageFolder(folder: string): folder is AdminImageFolder {
  return (ADMIN_IMAGE_FOLDERS as readonly string[]).includes(folder);
}

/** Sanitises a storage folder like "reviews/abc 123" into "reviews/abc123" (keeps nesting, drops traversal). */
export function sanitizeStorageFolder(folder: string, fallback = 'general'): string {
  const segments = String(folder || '')
    .split('/')
    .map(segment => segment.replace(/[^a-zA-Z0-9_-]/g, ''))
    .filter(Boolean)
    .slice(0, 4);
  return segments.length > 0 ? segments.join('/') : fallback;
}

/** True when the bytes are a RIFF/WEBP container. */
export function isWebpBytes(bytes: Uint8Array): boolean {
  if (!bytes || bytes.length < 12) return false;
  return (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && // RIFF
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50 // WEBP
  );
}

export interface StorageObjectRef {
  bucket: string;
  path: string;
}

/**
 * Parses a Firebase/Google Cloud Storage download URL into bucket + object path.
 * Returns null for any other URL (external image links, data URLs, etc.).
 */
export function parseStorageDownloadUrl(rawUrl: string): StorageObjectRef | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  const host = url.hostname.toLowerCase();

  if (host === 'firebasestorage.googleapis.com') {
    const match = url.pathname.match(/^\/v0\/b\/([^/]+)\/o\/(.+)$/);
    if (!match) return null;
    try {
      return { bucket: decodeURIComponent(match[1]), path: decodeURIComponent(match[2]) };
    } catch {
      return null;
    }
  }

  if (host === 'storage.googleapis.com') {
    const match = url.pathname.match(/^\/([^/]+)\/(.+)$/);
    if (!match) return null;
    try {
      return { bucket: decodeURIComponent(match[1]), path: decodeURIComponent(match[2]) };
    } catch {
      return null;
    }
  }

  return null;
}

/** True when the path is a plain object path under one of the site-owned image prefixes. */
export function isOwnedImagePath(path: string): boolean {
  if (!path || path.includes('..') || path.startsWith('/')) return false;
  return OWNED_IMAGE_PREFIXES.some(prefix => path.startsWith(prefix));
}

/**
 * True only for download URLs of images this site uploaded into an owned prefix
 * of one of the given buckets. External URLs always return false.
 */
export function isOwnedImageUrl(rawUrl: string, buckets: readonly string[] = DEFAULT_STORAGE_BUCKETS): boolean {
  const parsed = parseStorageDownloadUrl(rawUrl);
  if (!parsed) return false;
  if (!buckets.map(b => b.toLowerCase()).includes(parsed.bucket.toLowerCase())) return false;
  return isOwnedImagePath(parsed.path);
}

/** Static images only: GIF and video links are handled as media links, not uploads. */
export function isAnimatedOrVideoMediaUrl(rawUrl: string): boolean {
  const value = String(rawUrl || '').trim().toLowerCase();
  if (!value) return false;
  let pathname = value;
  try {
    pathname = decodeURIComponent(new URL(value).pathname);
  } catch {
    pathname = value.split('?')[0];
  }
  return /\.(gif|mp4|webm|mov|m4v)$/.test(pathname);
}

export function buildFirebaseDownloadUrl(bucket: string, objectPath: string, token: string): string {
  return `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(objectPath)}?alt=media&token=${encodeURIComponent(token)}`;
}
