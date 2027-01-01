/**
 * Independent /ilovepdf backend powered by iLoveAPI (iLovePDF + iLoveIMG).
 * Completely decoupled from India Cyber Cafe's local browser tools.
 *
 * Env:
 *   GEMINI_API_KEY        (required for ultra-short command parsing)
 *   GEMINI_MODEL          (optional, default gemini-helium)
 *   ILOVEPDF_PUBLIC_KEY   (required for iLoveAPI auth)
 *   ILOVEPDF_SECRET_KEY   (optional, kept server-side for secret verification / signing)
 *   ILOVEAPI_REGION       (optional, e.g. eu, us, fr, de)
 */
import express from 'express';
import multer from 'multer';
import { unzipSync } from 'fflate';
import path from 'path';
const GEMINI_API_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const DEFAULT_GEMINI_MODEL = 'gemini-helium';
const WINDOW_MS = 60_000;
const PLAN_RATE_LIMIT = Number(process.env.ILOVEAPI_PLAN_RATE_LIMIT) || 30;
const RUN_RATE_LIMIT = Number(process.env.ILOVEAPI_RUN_RATE_LIMIT) || 20;
const GEMINI_TIMEOUT_MS = 18_000;
const ILOVE_TIMEOUT_MS = 90_000;
const TOKEN_TTL_MS = 90 * 60_000;
export const MAX_UPLOAD_FILES = 20;
export const MAX_UPLOAD_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_ZIP_ENTRIES = 50;
export const MAX_ZIP_ENTRY_BYTES = 25 * 1024 * 1024;
export const MAX_ZIP_TOTAL_BYTES = 40 * 1024 * 1024;
export const ILOVE_TOOLS = {
    // iLovePDF tools
    merge: { group: 'pdf', label: 'Merge PDF', minFiles: 2 },
    split: { group: 'pdf', label: 'Split PDF', minFiles: 1 },
    compress: { group: 'pdf', label: 'Compress PDF', minFiles: 1 },
    pdfjpg: { group: 'pdf', label: 'PDF to JPG', minFiles: 1 },
    imagepdf: { group: 'pdf', label: 'Images to PDF', minFiles: 1 },
    officepdf: { group: 'pdf', label: 'Office to PDF', minFiles: 1 },
    htmlpdf: { group: 'pdf', label: 'HTML to PDF', minFiles: 0, allowUrl: true },
    pdfa: { group: 'pdf', label: 'PDF to PDF/A', minFiles: 1 },
    pdfocr: { group: 'pdf', label: 'OCR PDF', minFiles: 1 },
    repair: { group: 'pdf', label: 'Repair PDF', minFiles: 1 },
    rotate: { group: 'pdf', label: 'Rotate PDF', minFiles: 1 },
    pagenumber: { group: 'pdf', label: 'Add Page Numbers', minFiles: 1 },
    watermark: { group: 'pdf', label: 'Watermark PDF', minFiles: 1 },
    protect: { group: 'pdf', label: 'Protect PDF', minFiles: 1, needsPassword: true },
    unlock: { group: 'pdf', label: 'Unlock PDF', minFiles: 1 },
    extract: { group: 'pdf', label: 'Extract Text', minFiles: 1 },
    validatepdfa: { group: 'pdf', label: 'Validate PDF/A', minFiles: 1 },
    // iLoveIMG tools
    compressimage: { group: 'img', label: 'Compress Image', minFiles: 1 },
    resizeimage: { group: 'img', label: 'Resize Image', minFiles: 1 },
    cropimage: { group: 'img', label: 'Crop Image', minFiles: 1 },
    convertimage: { group: 'img', label: 'Convert Image', minFiles: 1 },
    rotateimage: { group: 'img', label: 'Rotate Image', minFiles: 1 },
    watermarkimage: { group: 'img', label: 'Watermark Image', minFiles: 1 },
    removebackgroundimage: { group: 'img', label: 'Remove Background', minFiles: 1 },
    upscaleimage: { group: 'img', label: 'Upscale Image', minFiles: 1 },
    blurfaceimage: { group: 'img', label: 'Blur Face', minFiles: 1 },
    htmlimage: { group: 'img', label: 'HTML to Image', minFiles: 0, allowUrl: true },
};
const COMPACT_SYSTEM = 'Map user cmd to 1 iLoveAPI JSON: {"g":"pdf"|"img","t":"tool","p":{},"f":["id"],"e":""}. ' +
    'Tools pdf:merge,split,compress,pdfjpg,imagepdf,officepdf,htmlpdf,pdfa,pdfocr,repair,rotate,pagenumber,watermark,protect,unlock,extract,validatepdfa. ' +
    'Tools img:compressimage,resizeimage,cropimage,convertimage,rotateimage,watermarkimage,removebackgroundimage,upscaleimage,blurfaceimage,htmlimage. ' +
    'Rules: Understand EN/HI/Hinglish. Use only provided file IDs in f; omit p keys unless stated. ' +
    'Key p names: compress->compression_level(low|recommended|extreme); split->split_mode(ranges|fixed_range|remove_pages),ranges,fixed_range,merge_after; ' +
    'pdfjpg->pdfjpg_mode(pages|extract); rotate/rotateimage->rotate(90|180|270); pagenumber->vertical_position,horizontal_position,starting_number,text,pages; ' +
    'watermark->mode(text),text,vertical_position,horizontal_position,transparency,rotation,pages; protect/unlock->password; pdfocr->ocr_languages(["hin"|"eng"]); ' +
    'htmlpdf/htmlimage->url; imagepdf->orientation,margin,pagesize; resizeimage->resize_mode(pixels|percentage),pixels_width,pixels_height,percentage,maintain_ratio; ' +
    'cropimage->x,y,width,height; convertimage->to(jpg|png|gif|webp); upscaleimage->multiplier(2|4); watermarkimage->text,vertical_position,horizontal_position,transparency. ' +
    'If impossible or missing required info (url/password/2+ files for merge), set short English e. Output JSON only.';
const COMPACT_SCHEMA = {
    type: 'object',
    properties: {
        g: { type: 'string', enum: ['pdf', 'img'] },
        t: { type: 'string' },
        p: { type: 'object' },
        f: { type: 'array', items: { type: 'string' } },
        e: { type: 'string' },
    },
    required: ['g', 't'],
};
const apiHostFor = (group) => group === 'img' ? 'https://api.iloveimg.com' : 'https://api.ilovepdf.com';
/* ---------------- helpers: security & validation ---------------- */
export function sanitizeFilename(raw, fallback = 'output') {
    const base = path.basename(String(raw || fallback).replace(/\\/g, '/'));
    const clean = base
        .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_')
        .replace(/\.\.+/g, '.')
        .trim()
        .slice(0, 140);
    return clean && clean !== '.' ? clean : fallback;
}
export function isAllowedIloveServer(rawHost) {
    const trimmed = String(rawHost || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
    if (!trimmed || /[:\s@/?#]/.test(trimmed))
        return false;
    return /^(?:[a-z0-9-]+\.)?(?:ilovepdf|iloveimg)\.com$/i.test(trimmed);
}
export function normalizeIloveServerOrigin(rawServer) {
    const host = String(rawServer || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
    if (!isAllowedIloveServer(host)) {
        throw new Error('Untrusted iLoveAPI processing server returned.');
    }
    return `https://${host}`;
}
export function isSafePublicHttpUrl(rawUrl) {
    try {
        const u = new URL(String(rawUrl || '').trim());
        if (u.protocol !== 'http:' && u.protocol !== 'https:')
            return false;
        if (u.username || u.password)
            return false;
        const h = u.hostname.toLowerCase();
        if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal'))
            return false;
        if (h === '::1' || h === '[::1]' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80:'))
            return false;
        const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
        if (ipv4) {
            const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
            if (a === 0 || a === 10 || a === 127)
                return false;
            if (a === 169 && b === 254)
                return false;
            if (a === 172 && b >= 16 && b <= 31)
                return false;
            if (a === 192 && b === 168)
                return false;
            if (a >= 224)
                return false;
        }
        return true;
    }
    catch {
        return false;
    }
}
export function mimeForFilename(name, fallback = 'application/octet-stream') {
    const ext = path.extname(name).toLowerCase();
    const map = {
        '.pdf': 'application/pdf',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.png': 'image/png',
        '.webp': 'image/webp',
        '.gif': 'image/gif',
        '.svg': 'image/svg+xml',
        '.bmp': 'image/bmp',
        '.tif': 'image/tiff',
        '.tiff': 'image/tiff',
        '.heic': 'image/heic',
        '.txt': 'text/plain;charset=utf-8',
        '.csv': 'text/csv;charset=utf-8',
        '.json': 'application/json',
        '.html': 'text/html;charset=utf-8',
        '.zip': 'application/zip',
        '.doc': 'application/msword',
        '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        '.xls': 'application/vnd.ms-excel',
        '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        '.ppt': 'application/vnd.ms-powerpoint',
        '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    };
    return map[ext] || fallback;
}
export function parseCompactCommandJson(text) {
    const raw = String(text || '').trim();
    if (!raw)
        return null;
    const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = fenced ? fenced[1].trim() : raw;
    const first = candidate.indexOf('{');
    const last = candidate.lastIndexOf('}');
    if (first === -1 || last <= first)
        return null;
    try {
        const parsed = JSON.parse(candidate.slice(first, last + 1));
        if (!parsed || typeof parsed !== 'object')
            return null;
        const g = parsed.g === 'img' ? 'img' : parsed.g === 'pdf' ? 'pdf' : undefined;
        const t = typeof parsed.t === 'string' ? parsed.t.trim().toLowerCase() : '';
        const p = parsed.p && typeof parsed.p === 'object' && !Array.isArray(parsed.p) ? parsed.p : undefined;
        const f = Array.isArray(parsed.f) ? parsed.f.map((x) => String(x)).filter(Boolean) : undefined;
        const e = typeof parsed.e === 'string' ? parsed.e.trim().slice(0, 220) : undefined;
        if (!t && !e)
            return null;
        return { g: g || 'pdf', t, p, f, e };
    }
    catch {
        return null;
    }
}
export function validateIloveCommand(cmd, availableFiles, activeIds) {
    if (!cmd) {
        return {
            group: 'pdf',
            tool: '',
            label: 'iLoveAPI',
            params: {},
            fileIds: [],
            error: 'Could not understand that /ilovepdf command. Try something like "/ilovepdf compress this pdf" or "/ilovepdf remove background".',
        };
    }
    const spec = ILOVE_TOOLS[cmd.t];
    if (!spec) {
        return {
            group: cmd.g === 'img' ? 'img' : 'pdf',
            tool: '',
            label: 'iLoveAPI',
            params: {},
            fileIds: [],
            error: cmd.e || `Unsupported iLoveAPI tool "${cmd.t || 'unknown'}".`,
        };
    }
    const params = cmd.p && typeof cmd.p === 'object' ? { ...cmd.p } : {};
    const knownIds = new Set(availableFiles.map(f => f.id));
    const chosenIds = (cmd.f || []).filter(id => knownIds.has(id));
    const fallbackIds = activeIds.filter(id => knownIds.has(id));
    const rawUrl = typeof params.url === 'string' ? params.url.trim() : '';
    const fileIds = (spec.allowUrl && rawUrl)
        ? []
        : chosenIds.length
            ? [...new Set(chosenIds)]
            : fallbackIds.length
                ? fallbackIds
                : availableFiles.slice(-1).map(f => f.id);
    if (cmd.e && !rawUrl) {
        return { group: spec.group, tool: cmd.t, label: spec.label, params, fileIds, error: cmd.e };
    }
    if (spec.allowUrl) {
        if (!rawUrl) {
            return {
                group: spec.group,
                tool: cmd.t,
                label: spec.label,
                params,
                fileIds,
                error: `iLoveAPI's ${spec.label} only works with a live website URL, not an uploaded HTML file. Try: /ilovepdf ${cmd.t === 'htmlimage' ? 'html to image' : 'html to pdf'} https://example.com`,
            };
        }
        if (!isSafePublicHttpUrl(rawUrl)) {
            return {
                group: spec.group,
                tool: cmd.t,
                label: spec.label,
                params,
                fileIds: [],
                error: 'Please provide a valid public http:// or https:// website URL.',
            };
        }
    }
    else if (fileIds.length < spec.minFiles) {
        const needMsg = spec.minFiles >= 2
            ? `${spec.label} needs at least ${spec.minFiles} files. Attach more files and try again.`
            : `Attach a file (or have one saved in chat) to run ${spec.label}.`;
        return { group: spec.group, tool: cmd.t, label: spec.label, params, fileIds, error: needMsg };
    }
    if (spec.needsPassword && (!params.password || !String(params.password).trim())) {
        return {
            group: spec.group,
            tool: cmd.t,
            label: spec.label,
            params,
            fileIds,
            error: `Please include a password in your command for ${spec.label}, e.g. "/ilovepdf protect pdf password 1234".`,
        };
    }
    return { group: spec.group, tool: cmd.t, label: spec.label, params, fileIds };
}
export function extractZipSafely(zipBytes) {
    let count = 0;
    let total = 0;
    const unzipped = unzipSync(zipBytes, {
        filter(file) {
            const name = String(file.name || '').replace(/\\/g, '/');
            if (!name || name.endsWith('/') || name.startsWith('__MACOSX/') || name.endsWith('.DS_Store'))
                return false;
            if (count >= MAX_ZIP_ENTRIES)
                return false;
            if (file.originalSize > MAX_ZIP_ENTRY_BYTES)
                return false;
            if (total + file.originalSize > MAX_ZIP_TOTAL_BYTES)
                return false;
            count++;
            total += file.originalSize;
            return true;
        },
    });
    const out = [];
    let actualTotal = 0;
    for (const [entryPath, bytes] of Object.entries(unzipped)) {
        if (out.length >= MAX_ZIP_ENTRIES)
            break;
        if (bytes.byteLength > MAX_ZIP_ENTRY_BYTES)
            continue;
        if (actualTotal + bytes.byteLength > MAX_ZIP_TOTAL_BYTES)
            break;
        actualTotal += bytes.byteLength;
        const name = sanitizeFilename(entryPath, `file-${out.length + 1}`);
        out.push({
            name,
            mime: mimeForFilename(name),
            size: bytes.byteLength,
            base64: Buffer.from(bytes).toString('base64'),
        });
    }
    return out;
}
/* ---------------- rate limiting ---------------- */
const hits = new Map();
function allow(ip, limit, bucket) {
    const key = `${bucket}:${ip}`;
    const now = Date.now();
    const list = (hits.get(key) || []).filter(t => now - t < WINDOW_MS);
    if (list.length >= limit) {
        hits.set(key, list);
        return false;
    }
    list.push(now);
    hits.set(key, list);
    if (hits.size > 4000) {
        for (const [k, v] of hits)
            if (!v.some(t => now - t < WINDOW_MS))
                hits.delete(k);
    }
    return true;
}
/* ---------------- Gemini ultra-short command call ---------------- */
function extractTextFromInteraction(data) {
    if (typeof data?.output_text === 'string' && data.output_text.trim())
        return data.output_text;
    const steps = Array.isArray(data?.steps) ? data.steps : Array.isArray(data?.outputs) ? data.outputs : [];
    const text = steps
        .filter(s => s?.type === 'model_output' || s?.type === 'message' || s?.type === 'text')
        .flatMap(s => (Array.isArray(s.content) ? s.content : s.text ? [{ type: 'text', text: s.text }] : []))
        .filter((c) => c?.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text)
        .join('\n')
        .trim();
    return text;
}
async function parseIloveCommandWithGemini(prompt, files, activeIds) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
        throw Object.assign(new Error('GEMINI_API_KEY is not configured on the server.'), { code: 'NO_GEMINI_KEY' });
    }
    const model = process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
    const compactFiles = files.length
        ? files.slice(-25).map(f => {
            const ext = path.extname(f.name).replace('.', '').toLowerCase() || (f.type.split('/')[1] || '?');
            const kb = Math.max(1, Math.round((Number(f.size) || 0) / 1024));
            return `${f.id}|${sanitizeFilename(f.name, 'file').slice(0, 48)}|${ext}|${kb}k|${f.origin === 'output' ? 'out' : 'up'}`;
        }).join(';')
        : 'none';
    const input = `P:${prompt.slice(0, 600)}\nF:${compactFiles}\nA:${activeIds.join(',') || 'none'}`;
    const base = { model, system_instruction: COMPACT_SYSTEM, input, store: false };
    const bodies = [
        {
            ...base,
            response_format: { type: 'text', mime_type: 'application/json', schema: COMPACT_SCHEMA },
            generation_config: { thinking_level: 'minimal', max_output_tokens: 180 },
        },
        {
            ...base,
            response_format: { type: 'text', mime_type: 'application/json', schema: COMPACT_SCHEMA },
            generation_config: { thinking_level: 'low', max_output_tokens: 200 },
        },
        {
            ...base,
            generation_config: { max_output_tokens: 200 },
        },
    ];
    let lastErr = null;
    for (const body of bodies) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), GEMINI_TIMEOUT_MS);
        try {
            const res = await fetch(GEMINI_API_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
                body: JSON.stringify(body),
                signal: ctrl.signal,
            });
            if (!res.ok) {
                const raw = await res.text().catch(() => '');
                let detail = raw.slice(0, 240);
                try {
                    detail = JSON.parse(raw)?.error?.message || detail;
                }
                catch { /* keep raw */ }
                lastErr = Object.assign(new Error(`Gemini ${res.status}: ${detail}`), {
                    code: res.status === 429 ? 'AI_LIMIT' : res.status === 401 || res.status === 403 ? 'AI_KEY' : 'AI_ERROR',
                    status: res.status,
                });
                if (res.status === 400)
                    continue;
                throw lastErr;
            }
            const data = await res.json();
            const text = extractTextFromInteraction(data);
            return parseCompactCommandJson(text);
        }
        catch (e) {
            if (e?.name === 'AbortError') {
                throw Object.assign(new Error('Gemini timed out while reading the command.'), { code: 'AI_TIMEOUT' });
            }
            if (e === lastErr || e?.code)
                throw e;
            lastErr = Object.assign(new Error(e?.message || 'Gemini request failed'), { code: 'AI_ERROR' });
            throw lastErr;
        }
        finally {
            clearTimeout(timer);
        }
    }
    throw lastErr || new Error('Gemini command parse failed.');
}
/* ---------------- iLoveAPI JWT token cache & 4-step runner ---------------- */
const tokenCache = new Map();
function getIloveCredentials() {
    const publicKey = (process.env.ILOVEPDF_PUBLIC_KEY || '').trim();
    const secretKey = (process.env.ILOVEPDF_SECRET_KEY || '').trim();
    const region = (process.env.ILOVEAPI_REGION || '').trim().replace(/[^a-z0-9_-]/gi, '');
    return { publicKey, secretKey, region };
}
async function fetchIloveToken(group, forceRefresh = false) {
    const cached = tokenCache.get(group);
    if (!forceRefresh && cached && Date.now() < cached.expiresAt)
        return cached.token;
    const { publicKey } = getIloveCredentials();
    if (!publicKey) {
        throw Object.assign(new Error('iLoveAPI is not configured yet. Add ILOVEPDF_PUBLIC_KEY and ILOVEPDF_SECRET_KEY in Settings → Secrets.'), { code: 'ILOVEAPI_NOT_CONFIGURED', status: 503 });
    }
    const res = await fetch(`${apiHostFor(group)}/v1/auth`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ public_key: publicKey }),
        signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text().catch(() => '');
    let data = null;
    try {
        data = JSON.parse(text);
    }
    catch { /* ignore */ }
    if (!res.ok || !data?.token) {
        const detail = data?.error?.message || data?.message || text.slice(0, 240) || `HTTP ${res.status}`;
        throw Object.assign(new Error(`iLoveAPI auth failed: ${detail}`), {
            code: 'ILOVEAPI_AUTH_FAILED',
            status: res.status === 401 || res.status === 403 ? 401 : 502,
        });
    }
    tokenCache.set(group, { token: String(data.token), expiresAt: Date.now() + TOKEN_TTL_MS });
    return String(data.token);
}
function buildProcessBody(tool, task, uploaded, rawParams) {
    const p = { ...rawParams };
    const angleRaw = p.rotate ?? p.angle;
    const angleNum = [90, 180, 270].includes(Number(angleRaw)) ? Number(angleRaw) : undefined;
    const password = typeof p.password === 'string' && p.password.trim() ? p.password : undefined;
    delete p.url;
    const files = uploaded.map(u => {
        const entry = {
            server_filename: u.server_filename,
            filename: u.filename,
        };
        if ((tool === 'rotate' || tool === 'rotateimage') && angleNum)
            entry.rotate = angleNum;
        if (tool === 'unlock' && password)
            entry.password = password;
        return entry;
    });
    const body = { task, tool, files };
    if (tool === 'compress') {
        const level = String(p.compression_level || 'recommended');
        body.compression_level = ['low', 'recommended', 'extreme'].includes(level) ? level : 'recommended';
    }
    else if (tool === 'split') {
        const mode = String(p.split_mode || (p.fixed_range ? 'fixed_range' : 'ranges'));
        body.split_mode = ['ranges', 'fixed_range', 'remove_pages'].includes(mode) ? mode : 'ranges';
        if (typeof p.ranges === 'string' && p.ranges.trim())
            body.ranges = p.ranges.trim();
        if (Number.isFinite(Number(p.fixed_range)) && Number(p.fixed_range) > 0)
            body.fixed_range = Number(p.fixed_range);
        if (typeof p.merge_after === 'boolean')
            body.merge_after = p.merge_after;
    }
    else if (tool === 'pdfjpg') {
        body.pdfjpg_mode = p.pdfjpg_mode === 'extract' ? 'extract' : 'pages';
    }
    else if (tool === 'imagepdf') {
        if (p.orientation === 'landscape' || p.orientation === 'portrait')
            body.orientation = p.orientation;
        if (p.margin !== undefined && Number.isFinite(Number(p.margin)))
            body.margin = Math.max(0, Number(p.margin));
        if (typeof p.pagesize === 'string' && ['fit', 'A4', 'letter'].includes(p.pagesize))
            body.pagesize = p.pagesize;
    }
    else if (tool === 'protect' && password) {
        body.password = password;
    }
    else if (tool === 'pagenumber') {
        if (typeof p.vertical_position === 'string')
            body.vertical_position = p.vertical_position;
        if (typeof p.horizontal_position === 'string')
            body.horizontal_position = p.horizontal_position;
        if (Number.isFinite(Number(p.starting_number)))
            body.starting_number = Number(p.starting_number);
        if (typeof p.text === 'string' && p.text.trim())
            body.text = p.text.trim().slice(0, 80);
        if (typeof p.pages === 'string' && p.pages.trim())
            body.pages = p.pages.trim();
    }
    else if (tool === 'watermark') {
        body.mode = 'text';
        body.text = typeof p.text === 'string' && p.text.trim() ? p.text.trim().slice(0, 100) : 'WATERMARK';
        if (typeof p.vertical_position === 'string')
            body.vertical_position = p.vertical_position;
        if (typeof p.horizontal_position === 'string')
            body.horizontal_position = p.horizontal_position;
        if (Number.isFinite(Number(p.transparency)))
            body.transparency = Math.min(100, Math.max(1, Number(p.transparency)));
        if (Number.isFinite(Number(p.rotation)))
            body.rotation = Number(p.rotation);
        if (typeof p.pages === 'string' && p.pages.trim())
            body.pages = p.pages.trim();
    }
    else if (tool === 'pdfocr') {
        const langs = Array.isArray(p.ocr_languages)
            ? p.ocr_languages.map((x) => String(x).trim().toLowerCase()).filter((x) => /^[a-z]{3}$/.test(x))
            : [];
        if (langs.length)
            body.ocr_languages = langs;
    }
    else if (tool === 'resizeimage') {
        const mode = p.resize_mode === 'percentage' ? 'percentage' : 'pixels';
        body.resize_mode = mode;
        if (mode === 'percentage' && Number.isFinite(Number(p.percentage))) {
            body.percentage = Math.min(400, Math.max(1, Number(p.percentage)));
        }
        else {
            if (Number.isFinite(Number(p.pixels_width)) && Number(p.pixels_width) > 0)
                body.pixels_width = Math.round(Number(p.pixels_width));
            if (Number.isFinite(Number(p.pixels_height)) && Number(p.pixels_height) > 0)
                body.pixels_height = Math.round(Number(p.pixels_height));
        }
        if (typeof p.maintain_ratio === 'boolean')
            body.maintain_ratio = p.maintain_ratio;
    }
    else if (tool === 'cropimage') {
        for (const k of ['x', 'y', 'width', 'height']) {
            if (Number.isFinite(Number(p[k])))
                body[k] = Math.round(Number(p[k]));
        }
    }
    else if (tool === 'convertimage') {
        const to = String(p.to || p.output_format || 'jpg').toLowerCase();
        body.to = ['jpg', 'png', 'gif', 'webp'].includes(to) ? to : 'jpg';
    }
    else if (tool === 'upscaleimage') {
        body.multiplier = Number(p.multiplier) === 4 ? 4 : 2;
    }
    else if (tool === 'watermarkimage') {
        body.elements = [
            {
                type: 'text',
                text: typeof p.text === 'string' && p.text.trim() ? p.text.trim().slice(0, 100) : 'WATERMARK',
                gravity: typeof p.vertical_position === 'string' && p.vertical_position === 'top' ? 'North' : 'Center',
                transparency: Number.isFinite(Number(p.transparency)) ? Math.min(100, Math.max(1, Number(p.transparency))) : 60,
            },
        ];
    }
    else if (tool !== 'rotate' && tool !== 'rotateimage' && tool !== 'unlock') {
        // Pass safe scalar extras for less common tools without overriding task/tool/files.
        for (const [k, v] of Object.entries(p)) {
            if (['task', 'tool', 'files', 'password'].includes(k))
                continue;
            if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
                body[k] = v;
            }
        }
    }
    return body;
}
function parseDownloadFilename(contentDisposition, fallbackName) {
    if (contentDisposition) {
        const utf8 = contentDisposition.match(/filename\*=UTF-8''([^;]+)/i);
        if (utf8?.[1]) {
            try {
                return sanitizeFilename(decodeURIComponent(utf8[1]), fallbackName);
            }
            catch { /* ignore */ }
        }
        const quoted = contentDisposition.match(/filename="?([^";]+)"?/i);
        if (quoted?.[1])
            return sanitizeFilename(quoted[1], fallbackName);
    }
    return sanitizeFilename(fallbackName, 'ilovepdf-output');
}
async function readIloveError(res, fallback) {
    const txt = await res.text().catch(() => '');
    try {
        const j = JSON.parse(txt);
        const paramMsg = j?.error?.param
            ? Object.entries(j.error.param)
                .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(' ') : String(v)}`)
                .join('; ')
            : '';
        const baseMsg = String(j?.error?.message || j?.message || fallback).trim();
        if (paramMsg && !baseMsg.includes(paramMsg))
            return `${baseMsg} (${paramMsg})`.slice(0, 320);
        return (baseMsg || paramMsg || fallback).slice(0, 320);
    }
    catch {
        return txt.slice(0, 320) || fallback;
    }
}
async function runIloveTask(spec, tool, files, params) {
    const { region } = getIloveCredentials();
    const startUrl = `${apiHostFor(spec.group)}/v1/start/${encodeURIComponent(tool)}${region ? `/${encodeURIComponent(region)}` : ''}`;
    let token = await fetchIloveToken(spec.group);
    let startRes = await fetch(startUrl, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(20_000),
    });
    if (startRes.status === 401) {
        token = await fetchIloveToken(spec.group, true);
        startRes = await fetch(startUrl, {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(20_000),
        });
    }
    if (!startRes.ok) {
        throw Object.assign(new Error(await readIloveError(startRes, `Could not start ${spec.label} (${startRes.status}).`)), { code: 'ILOVEAPI_START_FAILED', status: 502 });
    }
    const startData = await startRes.json();
    const task = String(startData?.task || '').trim();
    const serverOrigin = normalizeIloveServerOrigin(String(startData?.server || ''));
    const remainingCredits = typeof startData?.remaining_credits === 'number' ? startData.remaining_credits : undefined;
    if (!task)
        throw new Error('iLoveAPI did not return a task ID.');
    // Step 2: Upload files (or cloud_file URL for htmlpdf / htmlimage)
    const uploaded = [];
    const rawUrl = typeof params.url === 'string' ? params.url.trim() : '';
    if (spec.allowUrl && !rawUrl) {
        throw Object.assign(new Error(`iLoveAPI's ${spec.label} only supports a live website URL, not an uploaded HTML file. Try: /ilovepdf ${tool === 'htmlimage' ? 'html to image' : 'html to pdf'} https://example.com`), { code: 'URL_REQUIRED', status: 400 });
    }
    if (spec.allowUrl && rawUrl) {
        if (!isSafePublicHttpUrl(rawUrl)) {
            throw Object.assign(new Error('Please provide a valid public http:// or https:// URL.'), { code: 'INVALID_URL', status: 400 });
        }
        const upRes = await fetch(`${serverOrigin}/v1/upload`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ task, cloud_file: rawUrl }),
            signal: AbortSignal.timeout(ILOVE_TIMEOUT_MS),
        });
        if (!upRes.ok) {
            throw Object.assign(new Error(await readIloveError(upRes, 'Failed to submit URL to iLoveAPI.')), { code: 'ILOVEAPI_UPLOAD_FAILED', status: 502 });
        }
        const upData = await upRes.json();
        uploaded.push({
            server_filename: String(upData.server_filename || ''),
            filename: 'webpage.html',
        });
    }
    else {
        for (const file of files) {
            const safeName = sanitizeFilename(file.originalname, 'file');
            const form = new FormData();
            form.append('task', task);
            form.append('file', new Blob([new Uint8Array(file.buffer)], { type: file.mimetype || mimeForFilename(safeName) }), safeName);
            const upRes = await fetch(`${serverOrigin}/v1/upload`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}` },
                body: form,
                signal: AbortSignal.timeout(ILOVE_TIMEOUT_MS),
            });
            if (!upRes.ok) {
                throw Object.assign(new Error(await readIloveError(upRes, `Upload failed for ${safeName}.`)), { code: 'ILOVEAPI_UPLOAD_FAILED', status: 502 });
            }
            const upData = await upRes.json();
            if (!upData?.server_filename)
                throw new Error(`Missing upload reference for ${safeName}.`);
            uploaded.push({ server_filename: String(upData.server_filename), filename: safeName });
        }
    }
    // Step 3: Process
    const processBody = buildProcessBody(tool, task, uploaded, params);
    const procRes = await fetch(`${serverOrigin}/v1/process`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(processBody),
        signal: AbortSignal.timeout(ILOVE_TIMEOUT_MS),
    });
    if (!procRes.ok) {
        throw Object.assign(new Error(await readIloveError(procRes, `${spec.label} processing failed.`)), { code: 'ILOVEAPI_PROCESS_FAILED', status: 502 });
    }
    const procData = await procRes.json().catch(() => ({}));
    const fallbackOutName = typeof procData?.download_filename === 'string' && procData.download_filename.trim()
        ? sanitizeFilename(procData.download_filename, `${tool}-output`)
        : `${tool}-output`;
    // Step 4: Download
    const dlRes = await fetch(`${serverOrigin}/v1/download/${encodeURIComponent(task)}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(ILOVE_TIMEOUT_MS),
    });
    if (!dlRes.ok) {
        throw Object.assign(new Error(await readIloveError(dlRes, 'Failed to download result from iLoveAPI.')), { code: 'ILOVEAPI_DOWNLOAD_FAILED', status: 502 });
    }
    const arrayBuf = await dlRes.arrayBuffer();
    const bytes = new Uint8Array(arrayBuf);
    if (bytes.byteLength > MAX_ZIP_TOTAL_BYTES) {
        throw Object.assign(new Error('Output file is too large to display in chat (over 40 MB).'), { code: 'OUTPUT_TOO_LARGE', status: 413 });
    }
    const headerMime = (dlRes.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const downloadName = parseDownloadFilename(dlRes.headers.get('content-disposition'), fallbackOutName);
    const isZip = headerMime === 'application/zip' ||
        headerMime === 'application/x-zip-compressed' ||
        downloadName.toLowerCase().endsWith('.zip') ||
        (bytes.byteLength >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04);
    if (isZip) {
        const zipName = downloadName.toLowerCase().endsWith('.zip') ? downloadName : `${downloadName}.zip`;
        let outputs = [];
        try {
            outputs = extractZipSafely(bytes);
        }
        catch {
            outputs = [];
        }
        return {
            downloadName: zipName,
            downloadMime: 'application/zip',
            isZip: true,
            zipBase64: Buffer.from(bytes).toString('base64'),
            zipSize: bytes.byteLength,
            outputs,
            remainingCredits,
        };
    }
    const finalMime = headerMime && headerMime !== 'application/octet-stream'
        ? headerMime
        : mimeForFilename(downloadName);
    return {
        downloadName,
        downloadMime: finalMime,
        isZip: false,
        outputs: [{
                name: downloadName,
                mime: finalMime,
                size: bytes.byteLength,
                base64: Buffer.from(bytes).toString('base64'),
            }],
        remainingCredits,
    };
}
/* ---------------- ilovepdf-test: raw health check of iLoveAPI + Gemini parser ---------------- */
async function probeIloveGroup(group, tool, region) {
    const started = Date.now();
    try {
        const token = await fetchIloveToken(group, true);
        const startUrl = `${apiHostFor(group)}/v1/start/${encodeURIComponent(tool)}${region ? `/${encodeURIComponent(region)}` : ''}`;
        const res = await fetch(startUrl, {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(15_000),
        });
        const ms = Date.now() - started;
        if (!res.ok) {
            return { ok: false, ms, status: res.status, error: await readIloveError(res, `HTTP ${res.status}`) };
        }
        const data = await res.json().catch(() => ({}));
        return {
            ok: true,
            ms,
            status: res.status,
            server: typeof data?.server === 'string' ? data.server : undefined,
            remainingCredits: typeof data?.remaining_credits === 'number' ? data.remaining_credits : undefined,
        };
    }
    catch (e) {
        return {
            ok: false,
            ms: Date.now() - started,
            status: typeof e?.status === 'number' ? e.status : undefined,
            code: typeof e?.code === 'string' ? e.code : 'ERROR',
            error: String(e?.message || e).slice(0, 260),
        };
    }
}
async function iloveHealthCheck() {
    const { publicKey, secretKey, region } = getIloveCredentials();
    const geminiKeySet = Boolean((process.env.GEMINI_API_KEY || '').trim());
    const model = process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
    const started = Date.now();
    const geminiPromise = (async () => {
        const gStart = Date.now();
        if (!geminiKeySet)
            return { ok: false, ms: 0, model, error: 'GEMINI_API_KEY is not set.' };
        try {
            const parsed = await parseIloveCommandWithGemini('compress this pdf', [{ id: 't1', name: 'sample.pdf', type: 'application/pdf', size: 102400, origin: 'upload' }], ['t1']);
            return {
                ok: Boolean(parsed?.t),
                ms: Date.now() - gStart,
                model,
                parsed: parsed || null,
                error: parsed?.t ? undefined : 'Gemini returned empty command JSON.',
            };
        }
        catch (e) {
            return {
                ok: false,
                ms: Date.now() - gStart,
                model,
                code: typeof e?.code === 'string' ? e.code : 'AI_ERROR',
                error: String(e?.message || e).slice(0, 260),
            };
        }
    })();
    const [pdf, img, gemini] = await Promise.all([
        publicKey
            ? probeIloveGroup('pdf', 'compress', region)
            : Promise.resolve({ ok: false, ms: 0, code: 'NO_KEY', error: 'ILOVEPDF_PUBLIC_KEY is not set.' }),
        publicKey
            ? probeIloveGroup('img', 'compressimage', region)
            : Promise.resolve({ ok: false, ms: 0, code: 'NO_KEY', error: 'ILOVEPDF_PUBLIC_KEY is not set.' }),
        geminiPromise,
    ]);
    return {
        success: Boolean(pdf.ok && img.ok && gemini.ok),
        ms: Date.now() - started,
        config: {
            publicKeySet: Boolean(publicKey),
            secretKeySet: Boolean(secretKey),
            geminiKeySet,
            region: region || 'default',
            toolsCount: Object.keys(ILOVE_TOOLS).length,
        },
        pdf,
        img,
        gemini,
    };
}
/* ---------------- Express router ---------------- */
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { files: MAX_UPLOAD_FILES, fileSize: MAX_UPLOAD_FILE_BYTES },
});
export function createIloveApiRouter() {
    const router = express.Router();
    router.post('/api/ilovepdf/test', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
        if (!allow(ip, 10, 'ilove_test')) {
            return res.status(429).json({ success: false, code: 'RATE_LIMIT', error: 'Too many requests. Wait a minute.' });
        }
        return res.json(await iloveHealthCheck());
    });
    router.post('/api/ilovepdf/plan', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
        if (!allow(ip, PLAN_RATE_LIMIT, 'ilove_plan')) {
            return res.status(429).json({ success: false, code: 'RATE_LIMIT', error: 'Too many /ilovepdf requests. Wait a minute.' });
        }
        const { publicKey } = getIloveCredentials();
        if (!publicKey) {
            return res.status(503).json({
                success: false,
                code: 'ILOVEAPI_NOT_CONFIGURED',
                error: 'iLoveAPI keys are not set yet. Add ILOVEPDF_PUBLIC_KEY and ILOVEPDF_SECRET_KEY in Settings → Secrets.',
            });
        }
        const prompt = String(req.body?.prompt || '').trim().slice(0, 800);
        if (!prompt) {
            return res.status(400).json({ success: false, code: 'EMPTY_PROMPT', error: 'Type a command after /ilovepdf, e.g. "/ilovepdf compress this pdf".' });
        }
        const rawFiles = Array.isArray(req.body?.files) ? req.body.files.slice(0, 40) : [];
        const files = rawFiles.map((f) => ({
            id: String(f?.id || '').slice(0, 80),
            name: sanitizeFilename(String(f?.name || 'file'), 'file'),
            type: String(f?.type || '').slice(0, 100),
            size: Math.max(0, Number(f?.size) || 0),
            origin: f?.origin === 'output' ? 'output' : 'upload',
        })).filter(f => Boolean(f.id));
        const activeIds = Array.isArray(req.body?.activeIds)
            ? req.body.activeIds.map((x) => String(x)).filter(Boolean).slice(0, 20)
            : [];
        try {
            const compact = await parseIloveCommandWithGemini(prompt, files, activeIds);
            const plan = validateIloveCommand(compact, files, activeIds);
            if (plan.error) {
                return res.json({ success: false, code: 'NEEDS_INPUT', error: plan.error, plan });
            }
            return res.json({ success: true, plan });
        }
        catch (e) {
            const code = e?.code || 'AI_ERROR';
            const status = code === 'NO_GEMINI_KEY' ? 503 : code === 'AI_LIMIT' ? 429 : 502;
            return res.status(status).json({
                success: false,
                code,
                error: e?.message || 'Could not understand the /ilovepdf command right now.',
            });
        }
    });
    router.post('/api/ilovepdf/run', (req, res, next) => {
        upload.array('files', MAX_UPLOAD_FILES)(req, res, (err) => {
            if (!err)
                return next();
            if (err instanceof multer.MulterError) {
                const msg = err.code === 'LIMIT_FILE_SIZE'
                    ? 'Each file must be 25 MB or smaller for /ilovepdf.'
                    : `Upload error: ${err.message}`;
                return res.status(400).json({ success: false, code: 'INVALID_UPLOAD', error: msg });
            }
            return res.status(400).json({ success: false, code: 'INVALID_UPLOAD', error: err?.message || 'Upload failed.' });
        });
    }, async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
        if (!allow(ip, RUN_RATE_LIMIT, 'ilove_run')) {
            return res.status(429).json({ success: false, code: 'RATE_LIMIT', error: 'Too many /ilovepdf runs. Wait a minute.' });
        }
        const { publicKey } = getIloveCredentials();
        if (!publicKey) {
            return res.status(503).json({
                success: false,
                code: 'ILOVEAPI_NOT_CONFIGURED',
                error: 'iLoveAPI keys are not set yet. Add ILOVEPDF_PUBLIC_KEY and ILOVEPDF_SECRET_KEY in Settings → Secrets.',
            });
        }
        let tool = '';
        let params = {};
        try {
            const parsedPlan = JSON.parse(String(req.body?.plan || '{}'));
            tool = String(parsedPlan?.tool || '').trim().toLowerCase();
            if (parsedPlan?.params && typeof parsedPlan.params === 'object' && !Array.isArray(parsedPlan.params)) {
                params = parsedPlan.params;
            }
        }
        catch {
            return res.status(400).json({ success: false, code: 'INVALID_PLAN', error: 'Invalid /ilovepdf task request.' });
        }
        const spec = ILOVE_TOOLS[tool];
        if (!spec) {
            return res.status(400).json({ success: false, code: 'INVALID_TOOL', error: `Unsupported iLoveAPI tool "${tool}".` });
        }
        const files = (Array.isArray(req.files) ? req.files : []);
        const hasUrl = typeof params.url === 'string' && params.url.trim().length > 0;
        if (!files.length && !(spec.allowUrl && hasUrl)) {
            return res.status(400).json({ success: false, code: 'NO_FILES', error: `Attach a file to run ${spec.label}.` });
        }
        if (files.length < spec.minFiles && !(spec.allowUrl && hasUrl)) {
            return res.status(400).json({ success: false, code: 'TOO_FEW_FILES', error: `${spec.label} needs at least ${spec.minFiles} files.` });
        }
        try {
            const result = await runIloveTask(spec, tool, files, params);
            return res.json({
                success: true,
                tool,
                group: spec.group,
                label: spec.label,
                ...result,
            });
        }
        catch (e) {
            const status = Number.isInteger(e?.status) && e.status >= 400 && e.status < 600 ? e.status : 502;
            return res.status(status).json({
                success: false,
                code: e?.code || 'ILOVEAPI_ERROR',
                error: e?.message || 'iLoveAPI could not finish that task.',
            });
        }
    });
    return router;
}
