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
const cache = new Map();
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
let sharpLoader = null;
function loadSharp() {
    if (!sharpLoader) {
        sharpLoader = import('sharp')
            .then(mod => mod.default || mod)
            .catch(() => null);
    }
    return sharpLoader;
}
export function isAllowedOgSource(raw) {
    try {
        const url = new URL(raw);
        if (url.protocol !== 'https:' && url.protocol !== 'http:')
            return false;
        return ALLOWED_HOSTS.includes(url.hostname.toLowerCase());
    }
    catch {
        return false;
    }
}
/** Public URL of the optimised share image for `src` (or `src` itself when not allowed). */
export function buildOgImageUrl(rootUrl, src) {
    if (!src || !isAllowedOgSource(src))
        return src;
    return `${rootUrl.replace(/\/+$/, '')}${OG_IMAGE_PATH}?src=${encodeURIComponent(src)}`;
}
function remember(key, buffer) {
    if (cache.size >= CACHE_LIMIT) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined)
            cache.delete(oldest);
    }
    cache.set(key, { buffer, createdAt: Date.now() });
}
export async function handleOgImageRequest(req, res) {
    const src = String(req.query?.src || '').trim();
    if (!src || !isAllowedOgSource(src)) {
        res.status(400).json({ success: false, error: 'Invalid image source' });
        return;
    }
    const fallback = () => {
        if (!res.headersSent)
            res.redirect(302, src);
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
        if (!sharp)
            return fallback();
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        let upstream;
        try {
            upstream = await fetch(src, { signal: controller.signal, redirect: 'follow' });
        }
        finally {
            clearTimeout(timer);
        }
        if (!upstream.ok)
            return fallback();
        const contentType = upstream.headers.get('content-type') || '';
        if (contentType && !contentType.startsWith('image/'))
            return fallback();
        const declared = Number(upstream.headers.get('content-length') || 0);
        if (declared > MAX_SOURCE_BYTES)
            return fallback();
        const input = Buffer.from(await upstream.arrayBuffer());
        if (!input.length || input.length > MAX_SOURCE_BYTES)
            return fallback();
        const output = await sharp(input, { failOn: 'none' })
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
    }
    catch (error) {
        console.warn('[og-image] optimisation failed, redirecting to original:', error?.message || error);
        fallback();
    }
}
