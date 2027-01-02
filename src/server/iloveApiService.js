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
import { isGeminiEnabled, isIlovepdfEnabled } from './toolsConfigService.js';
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
    pdfmarkdown: { group: 'pdf', label: 'PDF to Markdown', minFiles: 1 },
    summarize: { group: 'pdf', label: 'AI Summarize', minFiles: 1 },
    translate: { group: 'pdf', label: 'Translate PDF', minFiles: 1 },
    repair: { group: 'pdf', label: 'Repair PDF', minFiles: 1 },
    rotate: { group: 'pdf', label: 'Rotate PDF', minFiles: 1 },
    pagenumber: { group: 'pdf', label: 'Add Page Numbers', minFiles: 1 },
    watermark: { group: 'pdf', label: 'Watermark PDF', minFiles: 1 },
    protect: { group: 'pdf', label: 'Protect PDF', minFiles: 1, needsPassword: true },
    unlock: { group: 'pdf', label: 'Unlock PDF', minFiles: 1 },
    extract: { group: 'pdf', label: 'Extract Text', minFiles: 1 },
    validatepdfa: { group: 'pdf', label: 'Validate PDF/A', minFiles: 1 },
    sign: { group: 'pdf', label: 'Signature Request', minFiles: 1 },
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
    repairimage: { group: 'img', label: 'Repair Image', minFiles: 1 },
    htmlimage: { group: 'img', label: 'HTML to Image', minFiles: 0, allowUrl: true },
};
const COMPACT_SYSTEM = 'Map cmd to 1 iLoveAPI JSON: {"g":"pdf"|"img","t":"tool","p":{},"f":["id"],"e":""}. ' +
    'pdf:merge,split,compress,pdfjpg,imagepdf,officepdf,htmlpdf,pdfa,pdfocr,pdfmarkdown,summarize,translate,repair,rotate,pagenumber,watermark,protect,unlock,extract,validatepdfa,sign. ' +
    'img:compressimage,resizeimage,cropimage,convertimage,rotateimage,watermarkimage,removebackgroundimage,upscaleimage,blurfaceimage,repairimage,htmlimage. ' +
    'EN/HI/Hinglish. Use only given f IDs. p keys: ' +
    'compress:compression_level(low|recommended|extreme); split:split_mode,ranges,fixed_range; pdfjpg:pdfjpg_mode(pages|extract); ' +
    'rotate/rotateimage:rotate(90|180|270); pagenumber:vertical_position,horizontal_position,starting_number,text,pages; ' +
    'watermark:text,vertical_position,horizontal_position,transparency,rotation,pages; protect/unlock:password; ' +
    'pdfocr:ocr_languages(["hin"|"eng"]); summarize:language(en|hi|...),length(short|medium|long); translate:language(en|hi|...); ' +
    'htmlpdf/htmlimage:url; resizeimage:resize_mode,pixels_width,pixels_height,percentage; cropimage:x,y,width,height; ' +
    'convertimage:to(jpg|png|gif|webp); upscaleimage:multiplier(2|4); sign:signer_name,signer_email,position,pages,subject. ' +
    'Missing required info(url/password/email/2+merge)->short English e. JSON only.';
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
// Official iLoveAPI Playground routes auth AND /v1/start/{tool} for PDF, Image, and Signature
// through api.ilovepdf.com; upload/process/download then use the dynamic server returned by start
// (e.g. api30g.iloveimg.com for iLoveIMG tools).
const ILOVE_CONTROL_HOST = 'https://api.ilovepdf.com';
export const apiHostFor = (_group) => ILOVE_CONTROL_HOST;
function isHtmlPayload(contentType, body) {
    const ct = String(contentType || '').toLowerCase();
    if (ct.includes('text/html') || ct.includes('application/xhtml'))
        return true;
    const lead = String(body || '').trimStart().slice(0, 120).toLowerCase();
    return lead.startsWith('<!doctype html') || lead.startsWith('<html');
}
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
    if (cmd.t === 'sign' && (!params.signer_email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(params.signer_email).trim()))) {
        return {
            group: spec.group,
            tool: cmd.t,
            label: spec.label,
            params,
            fileIds,
            error: 'Please include the signer email for Signature, e.g. "/ilovepdf sign name@gmail.com name Rahul page 1 right bottom".',
        };
    }
    return { group: spec.group, tool: cmd.t, label: spec.label, params, fileIds };
}
/* ---------------- Zero-token local multilingual parser (runs before Gemini) ---------------- */
const LANG_MAP = [
    [/\b(hindi|hinglish)\b|हिंदी|हिन्दी/i, 'hi', 'hin'],
    [/\b(english|angrezi)\b|अंग्रेजी|इंग्लिश/i, 'en', 'eng'],
    [/\b(spanish|espanol)\b/i, 'es', 'spa'],
    [/\b(french|francais)\b/i, 'fr', 'fra'],
    [/\b(german|deutsch)\b/i, 'de', 'deu'],
    [/\b(arabic)\b/i, 'ar', 'ara'],
    [/\b(marathi)\b|मराठी/i, 'mr', 'mar'],
    [/\b(gujarati)\b|गुजराती/i, 'gu', 'guj'],
    [/\b(tamil)\b|तमिल/i, 'ta', 'tam'],
    [/\b(telugu)\b|तेलुगु/i, 'te', 'tel'],
    [/\b(bengali|bangla)\b|बंगाली/i, 'bn', 'ben'],
    [/\b(punjabi)\b|पंजाबी/i, 'pa', 'pan'],
    [/\b(urdu)\b|उर्दू/i, 'ur', 'urd'],
];
const isImageMeta = (f) => Boolean(f && (f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp|tiff?|heic)$/i.test(f.name)));
const isPdfMeta = (f) => Boolean(f && (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)));
export function resolveIloveLocal(prompt, files, activeIds) {
    const raw = String(prompt || '').trim();
    if (!raw)
        return null;
    const q = raw.toLowerCase();
    // If the user explicitly references an earlier/original/specific saved file while multiple exist, let Gemini pick the exact file ID.
    if (files.length > 1 &&
        /\b(original|uploaded|earlier|previous|first|second|last|old|purani|purana|pichli|pichla|pehle|pahle|maine jo|vo wali|wo wali)\b|पिछली|पिछला|पुरानी|पहले|ओरिजिनल/i.test(raw)) {
        return null;
    }
    const activeSet = new Set(activeIds);
    const activeFiles = files.filter(f => activeSet.has(f.id));
    const refFiles = activeFiles.length ? activeFiles : files.slice(-1);
    const firstRef = refFiles[0];
    const hasImg = refFiles.some(isImageMeta);
    const hasPdf = refFiles.some(isPdfMeta);
    const urlMatch = raw.match(/https?:\/\/[^\s"'<>]+/i);
    const emailMatch = raw.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    const pickIds = (override) => (override && override.length ? override : refFiles.map(f => f.id));
    // Signature API
    if (/\b(sign|signature|esign|e-sign)\b|साइन|हस्ताक्षर/i.test(raw)) {
        const p = {};
        if (emailMatch)
            p.signer_email = emailMatch[0];
        const nameMatch = raw.match(/\bname\s+([A-Za-z][A-Za-z .]{1,40}?)(?=\s+(?:email|page|pages|pos|position|subject|right|left|center|top|bottom)|$)/i);
        if (nameMatch?.[1])
            p.signer_name = nameMatch[1].trim();
        const pageMatch = raw.match(/\bpages?\s+(\d+(?:-\d+)?(?:,\d+)*)\b/i);
        if (pageMatch?.[1])
            p.pages = pageMatch[1];
        const posMatch = raw.match(/\b(right\s+bottom|bottom\s+right|left\s+bottom|bottom\s+left|right\s+top|top\s+right|left\s+top|top\s+left|center)\b/i);
        if (posMatch?.[1])
            p.position = posMatch[1].toLowerCase().replace(/\s+/g, ' ');
        const subjMatch = raw.match(/\bsubject\s+["']?([^"']{2,80})["']?$/i);
        if (subjMatch?.[1])
            p.subject = subjMatch[1].trim();
        return { g: 'pdf', t: 'sign', p, f: pickIds() };
    }
    // HTML to Image / HTML to PDF
    if (/\bhtml\s*(?:to|2|se)\s*(?:img|image|jpg|jpeg|png)\b|\bweb(?:page|site)?\s*(?:to|2)\s*(?:img|image|jpg|png|screenshot)\b/i.test(raw)) {
        return { g: 'img', t: 'htmlimage', p: urlMatch ? { url: urlMatch[0] } : {}, f: [] };
    }
    if (/\bhtml\s*(?:to|2|se)\s*pdf\b|\bweb(?:page|site)?\s*(?:to|2)\s*pdf\b/i.test(raw)) {
        return { g: 'pdf', t: 'htmlpdf', p: urlMatch ? { url: urlMatch[0] } : {}, f: [] };
    }
    // AI Summarize / Translate / Markdown
    if (/\b(summari[sz]e|summary|saar|saransh)\b|सारांश|समरी/i.test(raw)) {
        const p = {};
        const lang = LANG_MAP.find(([re]) => re.test(raw));
        if (lang)
            p.language = lang[1];
        if (/\b(short|chhoti|brief|concise)\b|छोटी/i.test(raw))
            p.length = 'short';
        else if (/\b(long|detail|detailed|badi|vistar)\b|विस्तार/i.test(raw))
            p.length = 'long';
        else if (/\bmedium\b/i.test(raw))
            p.length = 'medium';
        return { g: 'pdf', t: 'summarize', p, f: pickIds() };
    }
    if (/\b(translate|translation|anuvad|bhasha badlo)\b|अनुवाद|ट्रांसलेट/i.test(raw)) {
        const p = {};
        const lang = LANG_MAP.find(([re]) => re.test(raw));
        if (lang)
            p.language = lang[1];
        return { g: 'pdf', t: 'translate', p, f: pickIds() };
    }
    if (/\b(markdown|\.md\b|md\s*me)\b|मार्कडाउन/i.test(raw)) {
        return { g: 'pdf', t: 'pdfmarkdown', p: {}, f: pickIds() };
    }
    // Image AI & editing tools
    if (/\b(remove\s*(?:bg|background)|bg\s*(?:remove|hatao|hatado|clear)|background\s*(?:remove|hatao|hatado|saaf))\b|बैकग्राउंड\s*हटाओ/i.test(raw)) {
        return { g: 'img', t: 'removebackgroundimage', p: {}, f: pickIds() };
    }
    if (/\b(upscale|enhance|hd\s*karo|quality\s*badhao|resolution\s*badhao|2x|4x)\b|क्वालिटी\s*बढ़ाओ/i.test(raw)) {
        const mult = /\b4\s*x\b|\b4\s*times\b/i.test(raw) ? 4 : 2;
        return { g: 'img', t: 'upscaleimage', p: { multiplier: mult }, f: pickIds() };
    }
    if (/\b(blur\s*faces?|face\s*blur|chehra\s*(?:blur|chhupao)|faces?\s*chhupao)\b|चेहरा\s*ब्लर/i.test(raw)) {
        return { g: 'img', t: 'blurfaceimage', p: {}, f: pickIds() };
    }
    if (/\b(repair|fix|theek\s*karo|thik\s*karo|corrupt)\b|रिपेयर|ठीक\s*करो/i.test(raw)) {
        if (/\b(img|image|photo|pic|jpg|jpeg|png)\b|फोटो|इमेज/i.test(raw) || (hasImg && !hasPdf)) {
            return { g: 'img', t: 'repairimage', p: {}, f: pickIds() };
        }
        return { g: 'pdf', t: 'repair', p: {}, f: pickIds() };
    }
    if (/\b(resize|dimension|pixels?|px)\b|साइज\s*बदलो/i.test(raw)) {
        const wh = raw.match(/\b(\d{2,4})\s*[x×*]\s*(\d{2,4})\b/i);
        const pct = raw.match(/\b(\d{1,3})\s*%/);
        const p = {};
        if (wh) {
            p.resize_mode = 'pixels';
            p.pixels_width = Number(wh[1]);
            p.pixels_height = Number(wh[2]);
        }
        else if (pct) {
            p.resize_mode = 'percentage';
            p.percentage = Number(pct[1]);
        }
        else {
            return null; // let Gemini handle unclear resize target
        }
        return { g: 'img', t: 'resizeimage', p, f: pickIds() };
    }
    if (/\b(crop|kaato|kato)\b|क्रॉप/i.test(raw)) {
        const p = {};
        const w = raw.match(/\bw(?:idth)?\s*[:=]?\s*(\d{1,4})\b/i);
        const h = raw.match(/\bh(?:eight)?\s*[:=]?\s*(\d{1,4})\b/i);
        const x = raw.match(/\bx\s*[:=]?\s*(\d{1,4})\b/i);
        const y = raw.match(/\by\s*[:=]?\s*(\d{1,4})\b/i);
        if (w)
            p.width = Number(w[1]);
        if (h)
            p.height = Number(h[1]);
        if (x)
            p.x = Number(x[1]);
        if (y)
            p.y = Number(y[1]);
        if (!Object.keys(p).length)
            return null;
        return { g: 'img', t: 'cropimage', p, f: pickIds() };
    }
    // Convert image format
    if ((hasImg && !hasPdf) || /\b(png|jpg|jpeg|webp|gif)\s*(?:to|2|se)\s*(png|jpg|jpeg|webp|gif)\b/i.test(raw)) {
        const toMatch = raw.match(/\b(?:to|2|in|into|me|mein)\s*(jpg|jpeg|png|webp|gif)\b|\b(jpg|jpeg|png|webp|gif)\s*(?:me|mein|banao|karo)\b/i);
        const targetFmt = (toMatch?.[1] || toMatch?.[2] || '').toLowerCase();
        if (targetFmt && !/\bpdf\b/i.test(raw)) {
            return { g: 'img', t: 'convertimage', p: { to: targetFmt === 'jpeg' ? 'jpg' : targetFmt }, f: pickIds() };
        }
    }
    // PDF <-> Image / Office / OCR / PDF/A / Extract
    if (/\b(pdf\s*(?:to|2|se)\s*(?:jpg|jpeg|img|image|images|photo|photos)|images?\s*nikalo)\b|पीडीएफ\s*से\s*(?:फोटो|इमेज)/i.test(raw)) {
        return { g: 'pdf', t: 'pdfjpg', p: { pdfjpg_mode: /\bextract\b/i.test(raw) ? 'extract' : 'pages' }, f: pickIds() };
    }
    if (/\b((?:jpg|jpeg|png|img|image|images|photo|photos)\s*(?:to|2|se)\s*pdf)\b|फोटो\s*से\s*पीडीएफ/i.test(raw)) {
        return { g: 'pdf', t: 'imagepdf', p: {}, f: pickIds() };
    }
    if (/\b((?:word|doc|docx|excel|xls|xlsx|ppt|pptx|powerpoint|office)\s*(?:to|2|se)\s*pdf)\b/i.test(raw)) {
        return { g: 'pdf', t: 'officepdf', p: {}, f: pickIds() };
    }
    if (/\b(ocr|searchable|scan\s*text)\b|ओसीआर/i.test(raw)) {
        const langs = LANG_MAP.filter(([re]) => re.test(raw)).map(x => x[2]);
        return { g: 'pdf', t: 'pdfocr', p: langs.length ? { ocr_languages: langs } : {}, f: pickIds() };
    }
    if (/\b(validate\s*pdf\/?a|check\s*pdf\/?a)\b/i.test(raw)) {
        return { g: 'pdf', t: 'validatepdfa', p: {}, f: pickIds() };
    }
    if (/\bpdf\s*\/?\s*a\b/i.test(raw)) {
        return { g: 'pdf', t: 'pdfa', p: {}, f: pickIds() };
    }
    if (/\b(extract\s*text|text\s*(?:nikalo|extract)|get\s*text)\b|टेक्स्ट\s*निकालो/i.test(raw)) {
        return { g: 'pdf', t: 'extract', p: {}, f: pickIds() };
    }
    // Merge / Split
    if (/\b(merge|combine|jodo|jod\s*do|ek\s*sath|mila\s*do)\b|मर्ज|जोड़ो/i.test(raw)) {
        return { g: 'pdf', t: 'merge', p: {}, f: pickIds(refFiles.length >= 2 ? refFiles.map(f => f.id) : files.slice(-2).map(f => f.id)) };
    }
    if (/\b(split|alag\s*karo|tod\s*do|divide|separate)\b|स्प्लिट|अलग\s*करो/i.test(raw)) {
        const fixed = raw.match(/\bevery\s+(\d+)\s*pages?\b/i);
        const range = raw.match(/\b(\d+\s*-\s*\d+(?:\s*,\s*\d+(?:\s*-\s*\d+)?)*)\b/);
        const p = {};
        if (fixed) {
            p.split_mode = 'fixed_range';
            p.fixed_range = Number(fixed[1]);
        }
        else if (range) {
            p.split_mode = 'ranges';
            p.ranges = range[1].replace(/\s+/g, '');
        }
        return { g: 'pdf', t: 'split', p, f: pickIds() };
    }
    // Protect / Unlock
    if (/\b(unlock|password\s*(?:hatao|hatado|remove|kholo)|remove\s*password|decrypt)\b|अनलॉक|पासवर्ड\s*हटाओ/i.test(raw)) {
        const pw = raw.match(/\b(?:password|pass|pw|pwd)\s*[:=]?\s*([^\s]+)/i);
        return { g: 'pdf', t: 'unlock', p: pw?.[1] ? { password: pw[1] } : {}, f: pickIds() };
    }
    if (/\b(protect|lock|encrypt|password\s*(?:lagao|laga\s*do|set|add))\b|लॉक|पासवर्ड\s*लगाओ/i.test(raw)) {
        const pw = raw.match(/\b(?:password|pass|pw|pwd)\s*[:=]?\s*([^\s]+)/i);
        return { g: 'pdf', t: 'protect', p: pw?.[1] ? { password: pw[1] } : {}, f: pickIds() };
    }
    // Page numbers / Watermark
    if (/\b(page\s*numbers?|numbering|pg\s*no)\b|पेज\s*नंबर/i.test(raw)) {
        const p = {};
        if (/\btop\b|ऊपर/i.test(raw))
            p.vertical_position = 'top';
        else if (/\bbottom\b|नीचे/i.test(raw))
            p.vertical_position = 'bottom';
        if (/\bleft\b/i.test(raw))
            p.horizontal_position = 'left';
        else if (/\bright\b/i.test(raw))
            p.horizontal_position = 'right';
        else if (/\bcenter|middle\b/i.test(raw))
            p.horizontal_position = 'center';
        return { g: 'pdf', t: 'pagenumber', p, f: pickIds() };
    }
    if (/\bwatermark\b|वॉटरमार्क/i.test(raw)) {
        const quoted = raw.match(/["']([^"']{1,80})["']/);
        const afterWm = raw.match(/\bwatermark\s+(?:text\s+)?(.{1,60})$/i);
        const txt = (quoted?.[1] || afterWm?.[1] || '').trim();
        const isImg = hasImg && !hasPdf;
        return { g: isImg ? 'img' : 'pdf', t: isImg ? 'watermarkimage' : 'watermark', p: txt ? { text: txt } : {}, f: pickIds() };
    }
    // Rotate
    if (/\b(rotate|turn|ghumao|ghuma\s*do|seedha|sidha|ulta)\b|घुमाओ|रोटेट/i.test(raw)) {
        let angle = 90;
        if (/\b180\b|\bulta\b|upside\s*down/i.test(raw))
            angle = 180;
        else if (/\b270\b|\bleft\b|anticlockwise|बाएं/i.test(raw))
            angle = 270;
        else if (/\b90\b|\bright\b|clockwise|दाएं/i.test(raw))
            angle = 90;
        const isImg = (hasImg && !hasPdf) || /\b(img|image|photo|pic)\b/i.test(raw);
        return { g: isImg ? 'img' : 'pdf', t: isImg ? 'rotateimage' : 'rotate', p: { rotate: angle }, f: pickIds() };
    }
    // Compress (PDF or Image)
    if (/\b(compress|reduce|smaller|size\s*(?:kam|chhota|ghatao)|mb\s*kam|kb\s*kam|shrink|optimiz)\b|कंप्रेस|छोटा|कम\s*करो/i.test(raw)) {
        const isImg = /\b(img|image|photo|pic|jpg|jpeg|png|webp)\b|फोटो|इमेज/i.test(raw) || (hasImg && !hasPdf && !/\bpdf\b/i.test(raw));
        if (isImg)
            return { g: 'img', t: 'compressimage', p: {}, f: pickIds() };
        const level = /\b(extreme|max|maximum|zyada|heavy|bahut\s*kam)\b/i.test(raw)
            ? 'extreme'
            : /\b(low|light|halka|mild)\b/i.test(raw)
                ? 'low'
                : 'recommended';
        return { g: 'pdf', t: 'compress', p: { compression_level: level }, f: pickIds() };
    }
    // Ambiguous / complex -> let ultra-short Gemini handle it
    void q;
    void firstRef;
    return null;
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
    if (!isGeminiEnabled()) {
        throw Object.assign(new Error('Gemini AI parser is turned OFF by admin. Use a direct command (e.g. "/ilovepdf compress pdf") or local tools.'), { code: 'GEMINI_DISABLED' });
    }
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
export function clearIloveTokenCache() {
    tokenCache.clear();
}
function getIloveCredentials() {
    const publicKey = (process.env.ILOVEPDF_PUBLIC_KEY || '').trim();
    const secretKey = (process.env.ILOVEPDF_SECRET_KEY || '').trim();
    const region = (process.env.ILOVEAPI_REGION || '').trim().replace(/[^a-z0-9_-]/gi, '');
    return { publicKey, secretKey, region };
}
async function fetchIloveToken(group, forceRefresh = false) {
    const authHost = apiHostFor(group);
    const cached = tokenCache.get(authHost);
    if (!forceRefresh && cached && Date.now() < cached.expiresAt)
        return cached.token;
    const { publicKey } = getIloveCredentials();
    if (!publicKey) {
        throw Object.assign(new Error('iLoveAPI is not configured yet. Add ILOVEPDF_PUBLIC_KEY and ILOVEPDF_SECRET_KEY in Settings → Secrets.'), { code: 'ILOVEAPI_NOT_CONFIGURED', status: 503 });
    }
    const res = await fetch(`${authHost}/v1/auth`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ public_key: publicKey }),
        signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text().catch(() => '');
    const contentType = res.headers.get('content-type');
    if (isHtmlPayload(contentType, text)) {
        throw Object.assign(new Error(`iLoveAPI auth was blocked by a Cloudflare/HTML challenge (HTTP ${res.status}) on ${authHost}.`), { code: 'ILOVEAPI_CHALLENGE', status: 502 });
    }
    let data = null;
    try {
        data = JSON.parse(text);
    }
    catch { /* ignore */ }
    if (!res.ok || !data?.token) {
        const detail = data?.error?.message || data?.message || (text ? text.slice(0, 240) : `HTTP ${res.status}`);
        throw Object.assign(new Error(`iLoveAPI auth failed: ${detail}`), {
            code: 'ILOVEAPI_AUTH_FAILED',
            status: res.status === 401 || res.status === 403 ? 401 : 502,
        });
    }
    tokenCache.set(authHost, { token: String(data.token), expiresAt: Date.now() + TOKEN_TTL_MS });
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
    else if (tool === 'summarize') {
        if (typeof p.language === 'string' && p.language.trim())
            body.language = p.language.trim().toLowerCase().slice(0, 8);
        if (typeof p.length === 'string' && ['short', 'medium', 'long'].includes(p.length.toLowerCase())) {
            body.length = p.length.toLowerCase();
        }
    }
    else if (tool === 'translate') {
        if (typeof p.language === 'string' && p.language.trim())
            body.language = p.language.trim().toLowerCase().slice(0, 8);
    }
    else if (tool !== 'rotate' && tool !== 'rotateimage' && tool !== 'unlock' && tool !== 'pdfmarkdown' && tool !== 'repairimage' && tool !== 'sign') {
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
    if (isHtmlPayload(res.headers.get('content-type'), txt)) {
        return `${fallback} (Upstream returned a Cloudflare/HTML page instead of JSON, HTTP ${res.status}.)`;
    }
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
export async function runIloveTask(spec, tool, files, params) {
    if (!isIlovepdfEnabled()) {
        throw Object.assign(new Error('iLovePDF API is turned OFF by admin. Please use local tools instead.'), { code: 'ILOVEPDF_DISABLED', status: 403 });
    }
    const { region } = getIloveCredentials();
    let effectiveTool = tool;
    const startUrlFor = (t) => `${apiHostFor(spec.group)}/v1/start/${encodeURIComponent(t)}${region ? `/${encodeURIComponent(region)}` : ''}`;
    let token = await fetchIloveToken(spec.group);
    let startRes = await fetch(startUrlFor(effectiveTool), {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(20_000),
    });
    if (startRes.status === 401) {
        token = await fetchIloveToken(spec.group, true);
        startRes = await fetch(startUrlFor(effectiveTool), {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
            signal: AbortSignal.timeout(20_000),
        });
    }
    if (!startRes.ok && effectiveTool === 'repairimage' && (startRes.status === 400 || startRes.status === 404)) {
        effectiveTool = 'repair';
        startRes = await fetch(startUrlFor(effectiveTool), {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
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
    // Step 3: Process (or Signature API request)
    if (tool === 'sign') {
        const email = String(params.signer_email || '').trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            throw Object.assign(new Error('Please include a valid signer email for Signature, e.g. "/ilovepdf sign name@gmail.com name Rahul page 1 right bottom".'), { code: 'EMAIL_REQUIRED', status: 400 });
        }
        const name = String(params.signer_name || 'Signer').trim().slice(0, 80) || 'Signer';
        const pages = String(params.pages || '1').trim().slice(0, 40) || '1';
        const pos = String(params.position || 'right bottom').toLowerCase().trim();
        const posMap = {
            'right bottom': { x: 380, y: -60 },
            'bottom right': { x: 380, y: -60 },
            'left bottom': { x: 40, y: -60 },
            'bottom left': { x: 40, y: -60 },
            'right top': { x: 380, y: -740 },
            'top right': { x: 380, y: -740 },
            'left top': { x: 40, y: -740 },
            'top left': { x: 40, y: -740 },
            center: { x: 200, y: -400 },
        };
        const coords = posMap[pos] || posMap['right bottom'];
        const subject = String(params.subject || 'Please sign this document').trim().slice(0, 120);
        const sigBody = {
            task,
            files: uploaded.map(u => ({ server_filename: u.server_filename, filename: u.filename })),
            subject_signer: subject,
            signers: [
                {
                    name,
                    email,
                    type: 'signer',
                    files: uploaded.slice(0, 1).map(u => ({
                        server_filename: u.server_filename,
                        elements: [
                            {
                                type: 'signature',
                                position: coords,
                                pages,
                                size: 40,
                            },
                        ],
                    })),
                },
            ],
        };
        const sigRes = await fetch(`${serverOrigin}/v1/signature`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(sigBody),
            signal: AbortSignal.timeout(ILOVE_TIMEOUT_MS),
        });
        if (!sigRes.ok) {
            throw Object.assign(new Error(await readIloveError(sigRes, 'Signature request failed.')), { code: 'ILOVEAPI_SIGNATURE_FAILED', status: 502 });
        }
        const sigData = await sigRes.json().catch(() => ({}));
        const statusText = sigData?.status ? ` (${sigData.status})` : '';
        return {
            downloadName: 'signature-request',
            downloadMime: 'text/plain',
            isZip: false,
            outputs: [],
            message: `✅ Signature request sent to ${name} (${email})${statusText} · Page ${pages} · Position: ${pos}`,
            remainingCredits,
        };
    }
    const processBody = buildProcessBody(effectiveTool, task, uploaded, params);
    const procRes = await fetch(`${serverOrigin}/v1/process`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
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
            headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
            signal: AbortSignal.timeout(15_000),
        });
        const ms = Date.now() - started;
        if (!res.ok) {
            return { ok: false, ms, status: res.status, error: await readIloveError(res, `HTTP ${res.status}`) };
        }
        const rawText = await res.text().catch(() => '');
        if (isHtmlPayload(res.headers.get('content-type'), rawText)) {
            return { ok: false, ms, status: res.status, code: 'ILOVEAPI_CHALLENGE', error: 'Upstream returned a Cloudflare/HTML page instead of JSON.' };
        }
        let data = {};
        try {
            data = JSON.parse(rawText);
        }
        catch { /* ignore */ }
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
    const geminiOn = isGeminiEnabled();
    const ilovepdfOn = isIlovepdfEnabled();
    const geminiPromise = (async () => {
        const gStart = Date.now();
        if (!geminiOn)
            return { ok: false, ms: 0, model, code: 'GEMINI_DISABLED', error: 'Gemini API is turned OFF by admin.' };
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
        !ilovepdfOn
            ? Promise.resolve({ ok: false, ms: 0, code: 'ILOVEPDF_DISABLED', error: 'iLovePDF API is turned OFF by admin.' })
            : publicKey
                ? probeIloveGroup('pdf', 'compress', region)
                : Promise.resolve({ ok: false, ms: 0, code: 'NO_KEY', error: 'ILOVEPDF_PUBLIC_KEY is not set.' }),
        !ilovepdfOn
            ? Promise.resolve({ ok: false, ms: 0, code: 'ILOVEPDF_DISABLED', error: 'iLovePDF API is turned OFF by admin.' })
            : publicKey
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
export function createIloveApiRouter(opts) {
    const router = express.Router();
    const requireAdmin = opts?.requireAdmin ?? ((_req, res) => {
        res.status(403).json({ success: false, code: 'ADMIN_ONLY', error: 'Admin privileges required.' });
    });
    router.post('/api/ilovepdf/test', requireAdmin, async (req, res) => {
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
        if (!isIlovepdfEnabled()) {
            return res.status(403).json({
                success: false,
                code: 'ILOVEPDF_DISABLED',
                error: 'iLovePDF API is turned OFF by admin. Please use local tools instead.',
            });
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
            // 1) Local multilingual parser first (0 Gemini tokens for common EN/HI/Hinglish commands!)
            const localCmd = resolveIloveLocal(prompt, files, activeIds);
            if (localCmd) {
                const localPlan = validateIloveCommand(localCmd, files, activeIds);
                if (localPlan.error) {
                    return res.json({ success: false, source: 'local', code: 'NEEDS_INPUT', error: localPlan.error, plan: localPlan });
                }
                return res.json({ success: true, source: 'local', plan: localPlan });
            }
            // 2) Ultra-short Gemini fallback only for complex/ambiguous commands or file references
            const compact = await parseIloveCommandWithGemini(prompt, files, activeIds);
            const plan = validateIloveCommand(compact, files, activeIds);
            if (plan.error) {
                return res.json({ success: false, source: 'ai', code: 'NEEDS_INPUT', error: plan.error, plan });
            }
            return res.json({ success: true, source: 'ai', plan });
        }
        catch (e) {
            const code = e?.code || 'AI_ERROR';
            const status = code === 'GEMINI_DISABLED' ? 403 : code === 'NO_GEMINI_KEY' ? 503 : code === 'AI_LIMIT' ? 429 : 502;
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
        if (!isIlovepdfEnabled()) {
            return res.status(403).json({
                success: false,
                code: 'ILOVEPDF_DISABLED',
                error: 'iLovePDF API is turned OFF by admin. Please use local tools instead.',
            });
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
