/**
 * /api/tools/intent — AI only *understands* what the user wants and picks a
 * tool + settings. The real conversion always runs in the browser with the
 * existing PDF to Image / Images to PDF code. Files never reach this server:
 * the client sends only the text command and file info (name, type, size, pages).
 *
 * Env:
 *   GEMINI_API_KEY   (required for AI; without it the client falls back to rules)
 *   GEMINI_MODEL     (optional, default gemini-4-hydrogen)
 */
import express from 'express';
const API_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const DEFAULT_MODEL = 'gemini-4-hydrogen';
const RATE_LIMIT = 20; // requests per IP per minute
const WINDOW_MS = 60_000;
const TIMEOUT_MS = 20_000;
const TOOLS = [
    {
        type: 'function',
        name: 'pdf_to_image',
        description: 'Convert pages of ONE PDF file into images (JPG or PNG). Use when the user wants a PDF as image/photo/jpg/png.',
        parameters: {
            type: 'object',
            properties: {
                format: { type: 'string', enum: ['jpeg', 'png'], description: 'Image format. Default jpeg (JPG).' },
                quality: { type: 'string', enum: ['normal', 'high'], description: 'Default high.' },
                pages: { type: 'string', description: 'Pages to convert, e.g. "all", "2", "1-3", "1,4". Default "all".' },
                fileIndex: { type: 'integer', description: 'Index (0-based) of the PDF in the file list. Default: first PDF.' },
            },
            required: ['format', 'quality', 'pages'],
        },
    },
    {
        type: 'function',
        name: 'images_to_pdf',
        description: 'Combine one or more image files (JPG, PNG, WebP, GIF, HEIC) into ONE PDF.',
        parameters: {
            type: 'object',
            properties: {
                pageSize: { type: 'string', enum: ['a4', 'fit'], description: 'a4 = A4 pages, fit = page same as image. Default a4.' },
                order: { type: 'string', enum: ['as_uploaded', 'reverse', 'by_name'], description: 'Page order. Default as_uploaded.' },
            },
            required: ['pageSize', 'order'],
        },
    },
    {
        type: 'function',
        name: 'reply',
        description: 'Reply with a short message and run NO tool. Use for greetings, questions, missing files, wrong file type, or tools that are not available yet (Word, Excel, ZIP, video, compress, merge, etc.).',
        parameters: {
            type: 'object',
            properties: {
                message: { type: 'string', description: 'Short reply in simple English. Max 2 sentences.' },
            },
            required: ['message'],
        },
    },
];
const SYSTEM_INSTRUCTION = `You are the helper inside India Cyber Cafe's free online Tools page.
You never touch files. You only choose ONE function to call.
Available tools right now: pdf_to_image (PDF -> JPG/PNG) and images_to_pdf (photos -> one PDF). Nothing else.
Rules:
- Users write in Hindi, Hinglish, English or other Indian languages. Understand all of them.
- Match the tool to the attached files: pdf_to_image needs a PDF; images_to_pdf needs images.
- If the needed file is missing or the type is wrong, call reply and say what to attach.
- If they ask for something not available (Word, Excel, ZIP, video, compress, merge, edit, OCR, etc.), call reply and say it is coming soon. Never pretend.
- Follow-ups like "PNG me do", "sirf page 2", "ulta order" change settings of the previous tool (given in context).
- Pages: collect EVERY page the user mentions. "page 2 and page 3" -> "2,3"; "page 2 aur 5" -> "2,5"; "2 se 5" or "2 to 5" -> "2-5".
- Defaults: format jpeg, quality high, pages all, pageSize a4, order as_uploaded.
- Reply text: always simple, short, friendly English, even if the user writes in Hindi or Hinglish.`;
/* ---------------- validation (code double-checks the AI) ---------------- */
function isPdf(f) { return f.type === 'application/pdf' || /\.pdf$/i.test(f.name); }
function isImage(f) { return (f.type || '').startsWith('image/') || /\.(jpe?g|png|webp|gif|heic|heif|bmp)$/i.test(f.name); }
export function normalisePages(raw) {
    const s = String(raw ?? 'all').trim().toLowerCase();
    if (!s || s === 'all' || s === 'sab' || s === 'sabhi')
        return 'all';
    const cleaned = s.replace(/\s+/g, '').replace(/[–—]/g, '-');
    return /^\d+(-\d+)?(,\d+(-\d+)?)*$/.test(cleaned) ? cleaned : 'all';
}
export function validateAction(action, files) {
    const pdfs = files.filter(isPdf);
    const imgs = files.filter(isImage);
    if (action.tool === 'pdf_to_image') {
        if (!pdfs.length) {
            return { tool: 'reply', args: { message: imgs.length ? 'These are photos, not a PDF. To combine them into a PDF, type "make PDF".' : 'First attach a PDF file with +.' } };
        }
        const a = action.args || {};
        const format = a.format === 'png' ? 'png' : 'jpeg';
        const quality = a.quality === 'normal' ? 'normal' : 'high';
        let fileIndex = Number.isInteger(a.fileIndex) ? Number(a.fileIndex) : -1;
        if (fileIndex < 0 || fileIndex >= files.length || !isPdf(files[fileIndex]))
            fileIndex = files.findIndex(isPdf);
        return { tool: 'pdf_to_image', args: { format, quality, pages: normalisePages(a.pages), fileIndex } };
    }
    if (action.tool === 'images_to_pdf') {
        if (!imgs.length) {
            return { tool: 'reply', args: { message: pdfs.length ? 'This is a PDF, not a photo. To turn it into images, type "convert to images".' : 'First attach photos with +.' } };
        }
        const a = action.args || {};
        const pageSize = a.pageSize === 'fit' ? 'fit' : 'a4';
        const order = a.order === 'reverse' || a.order === 'by_name' ? a.order : 'as_uploaded';
        return { tool: 'images_to_pdf', args: { pageSize, order } };
    }
    const msg = String(action.args?.message || '').trim().slice(0, 400);
    return { tool: 'reply', args: { message: msg || 'I can convert a PDF to images and photos to a PDF. Attach a file and tell me what you need.' } };
}
/* ---------------- rate limit ---------------- */
const hits = new Map();
function allow(ip) {
    const now = Date.now();
    const list = (hits.get(ip) || []).filter(t => now - t < WINDOW_MS);
    if (list.length >= RATE_LIMIT) {
        hits.set(ip, list);
        return false;
    }
    list.push(now);
    hits.set(ip, list);
    if (hits.size > 5000)
        for (const [k, v] of hits)
            if (!v.some(t => now - t < WINDOW_MS))
                hits.delete(k);
    return true;
}
/* ---------------- Gemini call ---------------- */
async function askGemini(message, files, context) {
    const key = process.env.GEMINI_API_KEY;
    if (!key)
        throw Object.assign(new Error('AI not configured'), { code: 'NO_KEY' });
    const fileText = files.length
        ? files.map((f, i) => `${i}. ${f.name} | ${f.type || 'unknown'} | ${f.size} bytes${f.pages ? ` | ${f.pages} pages` : ''}`).join('\n')
        : '(no files attached)';
    const input = `Attached files:\n${fileText}\n\nPrevious step: ${context ? JSON.stringify(context).slice(0, 500) : 'none'}\n\nUser: ${message}`;
    const model = process.env.GEMINI_MODEL || DEFAULT_MODEL;
    const base = { model, system_instruction: SYSTEM_INSTRUCTION, input, tools: TOOLS, store: false };
    // Try the richest request first; if the API rejects a field (400), retry with a simpler body.
    const bodies = [
        { ...base, generation_config: { tool_choice: 'any', thinking_level: 'low' } },
        { ...base, generation_config: { tool_choice: 'any' } },
        { ...base },
    ];
    let lastErr = null;
    for (const body of bodies) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
        try {
            const res = await fetch(API_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
                body: JSON.stringify(body),
                signal: ctrl.signal,
            });
            if (!res.ok) {
                const text = await res.text().catch(() => '');
                let detail = text.slice(0, 300);
                try {
                    detail = JSON.parse(text)?.error?.message || detail;
                }
                catch { /* keep raw */ }
                lastErr = Object.assign(new Error(`Gemini ${res.status}: ${detail}`), {
                    code: res.status === 429 ? 'AI_LIMIT' : res.status === 401 || res.status === 403 ? 'AI_KEY' : 'AI_ERROR',
                    status: res.status,
                    detail: String(detail).slice(0, 300),
                });
                if (res.status === 400)
                    continue; // try simpler body
                throw lastErr;
            }
            const data = await res.json();
            return parseInteraction(data);
        }
        catch (e) {
            if (e?.name === 'AbortError')
                e = Object.assign(new Error('Gemini timeout'), { code: 'AI_TIMEOUT', detail: 'timeout' });
            if (e === lastErr || e?.code)
                throw e;
            lastErr = Object.assign(new Error(e?.message || 'fetch failed'), { code: 'AI_ERROR', detail: String(e?.message || e).slice(0, 300) });
            throw lastErr;
        }
        finally {
            clearTimeout(timer);
        }
    }
    throw lastErr || Object.assign(new Error('AI failed'), { code: 'AI_ERROR' });
}
function parseInteraction(data) {
    const steps = Array.isArray(data?.steps) ? data.steps : Array.isArray(data?.outputs) ? data.outputs : [];
    const call = steps.find(s => s?.type === 'function_call');
    if (call?.name) {
        let args = call.arguments ?? call.args ?? {};
        if (typeof args === 'string') {
            try {
                args = JSON.parse(args);
            }
            catch {
                args = {};
            }
        }
        return { tool: call.name, args };
    }
    const text = steps.filter(s => s?.type === 'model_output').flatMap(s => s.content || []).filter((c) => c?.type === 'text').map((c) => c.text).join(' ').trim()
        || (typeof data?.output_text === 'string' ? data.output_text : '');
    return { tool: 'reply', args: { message: text } };
}
/* ---------------- ai-test: raw health check of the Gemini key + model ---------------- */
async function aiHealthCheck() {
    const key = process.env.GEMINI_API_KEY;
    const model = process.env.GEMINI_MODEL || DEFAULT_MODEL;
    const started = Date.now();
    if (!key)
        return { success: false, model, ms: 0, code: 'NO_KEY', detail: 'GEMINI_API_KEY is not set on the server.' };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
        const res = await fetch(API_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
            body: JSON.stringify({ model, input: 'Reply with exactly: AI is working', store: false }),
            signal: ctrl.signal,
        });
        const text = await res.text();
        const ms = Date.now() - started;
        let data = null;
        try {
            data = JSON.parse(text);
        }
        catch { /* not json */ }
        if (!res.ok) {
            return {
                success: false, model, ms, status: res.status,
                code: res.status === 429 ? 'AI_LIMIT' : res.status === 401 || res.status === 403 ? 'AI_KEY' : res.status === 404 ? 'AI_MODEL' : 'AI_ERROR',
                detail: String(data?.error?.message || text).slice(0, 500),
            };
        }
        const reply = parseInteraction(data);
        return { success: true, model, ms, status: res.status, reply: String(reply.args?.message || '').slice(0, 300), usage: data?.usage || undefined };
    }
    catch (e) {
        return { success: false, model, ms: Date.now() - started, code: e?.name === 'AbortError' ? 'AI_TIMEOUT' : 'AI_ERROR', detail: String(e?.message || e).slice(0, 300) };
    }
    finally {
        clearTimeout(timer);
    }
}
export function createToolsIntentRouter() {
    const router = express.Router();
    router.post('/api/tools/ai-test', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
        if (!allow(ip))
            return res.status(429).json({ success: false, code: 'RATE_LIMIT', detail: 'Too many requests. Wait a minute.' });
        return res.json(await aiHealthCheck());
    });
    router.post('/api/tools/intent', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
        if (!allow(ip))
            return res.status(429).json({ success: false, fallback: true, code: 'RATE_LIMIT', error: 'Too many requests. Please wait a minute and try again.' });
        const message = String(req.body?.message || '').trim().slice(0, 1000);
        const rawFiles = Array.isArray(req.body?.files) ? req.body.files.slice(0, 50) : [];
        const files = rawFiles.map(f => ({
            name: String(f?.name || 'file').slice(0, 200),
            type: String(f?.type || '').slice(0, 100),
            size: Math.max(0, Number(f?.size) || 0),
            pages: Number.isFinite(Number(f?.pages)) && Number(f?.pages) > 0 ? Number(f.pages) : undefined,
        }));
        if (!message && !files.length)
            return res.status(400).json({ success: false, error: 'Type a message or attach a file.' });
        try {
            const raw = await askGemini(message || 'Convert this', files, req.body?.context);
            return res.json({ success: true, source: 'ai', action: validateAction(raw, files) });
        }
        catch (e) {
            console.warn('[tools-intent]', e?.code || '', e?.message || e);
            return res.status(200).json({ success: false, fallback: true, code: e?.code || 'AI_ERROR', status: e?.status, detail: e?.detail });
        }
    });
    return router;
}
