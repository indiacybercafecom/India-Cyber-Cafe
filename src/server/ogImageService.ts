/**
 * Share-preview (Open Graph) image optimiser.
 *
 * WhatsApp / Facebook / Telegram drop the thumbnail (and fall back to the site
 * icon) when og:image is too heavy. Most service images are 500-850 KB PNGs, so
 * /api/og-image?src=<url> returns a 1200x630 JPEG (~60-150 KB) of the same image.
 *
 * Safety:
 * - Only whitelisted image hosts are fetched (no open proxy / SSRF).
 * - If `sharp` is unavailable or anything fails, it redirects to the original image,
 *   so sharing never breaks.
 */
import type express from 'express';

export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;
export const OG_IMAGE_PATH = '/api/og-image';

const ALLOWED_HOSTS = [
  'indiacybercafe.com',
  'www.indiacybercafe.com',
  'b.indiacybercafe.com',
  'store.indiacybercafe.com',
  'firebasestorage.googleapis.com',
  'storage.googleapis.com',
];

const MAX_SOURCE_BYTES = 15 * 1024 * 1024;
const CACHE_LIMIT = 80;
const cache = new Map<string, { buffer: Buffer; createdAt: number }>();
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

let sharpLoader: Promise<any | null> | null = null;
function loadSharp(): Promise<any | null> {
  if (!sharpLoader) {
    sharpLoader = import('sharp')
      .then(mod => (mod as any).default || mod)
      .catch(() => null);
  }
  return sharpLoader;
}

export function isAllowedOgSource(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
    return ALLOWED_HOSTS.includes(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Public URL of the optimised share image for `src` (or `src` itself when not allowed). */
export function buildOgImageUrl(rootUrl: string, src: string): string {
  if (!src || !isAllowedOgSource(src)) return src;
  return `${rootUrl.replace(/\/+$/, '')}${OG_IMAGE_PATH}?src=${encodeURIComponent(src)}`;
}

function remember(key: string, buffer: Buffer) {
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { buffer, createdAt: Date.now() });
}

export async function handleOgImageRequest(req: express.Request, res: express.Response): Promise<void> {
  const src = String(req.query?.src || '').trim();
  if (!src || !isAllowedOgSource(src)) {
    res.status(400).json({ success: false, error: 'Invalid image source' });
    return;
  }

  const fallback = () => {
    if (!res.headersSent) res.redirect(302, src);
  };

  try {
    const cached = cache.get(src);
    if (cached && Date.now() - cached.createdAt < CACHE_TTL_MS) {
      res.set({
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'public, max-age=604800, stale-while-revalidate=86400',
        'Content-Length': String(cached.buffer.length),
      });
      res.end(cached.buffer);
      return;
    }

    const sharp = await loadSharp();
    if (!sharp) return fallback();

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    let upstream: Response;
    try {
      upstream = await fetch(src, { signal: controller.signal, redirect: 'follow' });
    } finally {
      clearTimeout(timer);
    }
    if (!upstream.ok) return fallback();
    const contentType = upstream.headers.get('content-type') || '';
    if (contentType && !contentType.startsWith('image/')) return fallback();
    const declared = Number(upstream.headers.get('content-length') || 0);
    if (declared > MAX_SOURCE_BYTES) return fallback();

    const input = Buffer.from(await upstream.arrayBuffer());
    if (!input.length || input.length > MAX_SOURCE_BYTES) return fallback();

    const output: Buffer = await sharp(input, { failOn: 'none' })
      .rotate()
      .resize(OG_IMAGE_WIDTH, OG_IMAGE_HEIGHT, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 1 } })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 80, mozjpeg: true })
      .toBuffer();

    remember(src, output);
    res.set({
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'public, max-age=604800, stale-while-revalidate=86400',
      'Content-Length': String(output.length),
    });
    res.end(output);
  } catch (error) {
    console.warn('[og-image] optimisation failed, redirecting to original:', (error as any)?.message || error);
    fallback();
  }
}
