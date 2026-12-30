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
import { sanitizePlan, validateAiAction } from './toolsPlanCore.js';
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
                format: { type: 'string', enum: ['jpeg', 'png'], description: 'Only if the user asks for a format in THIS message.' },
                quality: { type: 'string', enum: ['normal', 'high'], description: 'Only if the user asks for a quality in THIS message.' },
                pages: { type: 'string', description: 'Only the pages the user mentions in THIS message, e.g. "2", "1-3", "7,8", or "all". Omit if pages are not mentioned.' },
                pages_mode: { type: 'string', enum: ['replace', 'add', 'remove'], description: 'replace = only these pages ("only page 7 and 8", "sirf 7 aur 8"); add = keep previous pages and add these ("page 5 bhi", "also 5"); remove = previous pages minus these ("page 3 hatao", "except 3"). Default replace.' },
                fileIndex: { type: 'integer', description: 'Index (0-based) of the PDF in the file list. Default: first PDF.' },
            },
            required: [],
        },
    },
    {
        type: 'function',
        name: 'images_to_pdf',
        description: 'Combine one or more image files (JPG, PNG, WebP, GIF, HEIC) into ONE PDF.',
        parameters: {
            type: 'object',
            properties: {
                pageSize: { type: 'string', enum: ['a4', 'fit'], description: 'Only if mentioned in THIS message. a4 = A4 pages, fit = page same as image.' },
                order: { type: 'string', enum: ['as_uploaded', 'reverse', 'by_name'], description: 'Only if mentioned in THIS message.' },
            },
            required: [],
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
- You get the CURRENT SETTINGS (the previous plan). This message is usually a follow-up that changes only part of them.
- Put in the function call ONLY the settings this message asks to change. Leave every other field out: the server keeps the current value. Never repeat a default just to fill a field.
- Pages: list EVERY page this message mentions. "page 2 and page 3" -> "2,3"; "page 2 aur 5" -> "2,5"; "2 se 5" / "2 to 5" -> "2-5". Never invent pages.
- pages_mode: "only/sirf/bas/just page 7 and 8" -> replace; "page 5 bhi / also 5 / add 5" -> add; "page 3 hatao / remove 3 / except 3 / 3 chhod ke" -> remove.
- Keep the same tool as the current settings unless the user clearly asks for the other one.
- Reply text: always simple, short, friendly English, even if the user writes in Hindi or Hinglish.`;
/* ---------------- validation (code double-checks the AI) ---------------- */
/** Kept for back-compat: validate + merge an AI action into a complete plan or reply. */
export function validateAction(action, files, message = '', previous = null) {
    return toAction(validateAiAction(action, message, files, previous));
}
function toAction(r) {
    if (r.kind === 'reply')
        return { tool: 'reply', args: { message: r.message } };
    return { tool: r.plan.tool, args: { ...r.plan.args }, ...(r.note ? { note: r.note } : {}) };
}
function describeContext(prev) {
    if (!prev)
        return 'none (first request)';
    return JSON.stringify(prev);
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
async function askGemini(message, files, context, history = []) {
    const key = process.env.GEMINI_API_KEY;
    if (!key)
        throw Object.assign(new Error('AI not configured'), { code: 'NO_KEY' });
    const fileText = files.length
        ? files.map((f, i) => `${i}. ${f.name} | ${f.type || 'unknown'} | ${f.size} bytes${f.pages ? ` | ${f.pages} pages` : ''}`).join('\n')
        : '(no files attached)';
    const past = history.length ? history.map(h => `- ${h}`).join('\n') : '(none)';
    const input = `Attached files:\n${fileText}\n\nCURRENT SETTINGS: ${describeContext(context)}\n\nEarlier user messages (oldest first):\n${past}\n\nUser (this message): ${message}`;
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
        // Never trust the client's context blindly: rebuild it as a clean plan.
        const context = sanitizePlan(req.body?.context, files);
        const history = Array.isArray(req.body?.history)
            ? req.body.history.slice(-6).map((h) => String(h ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)).filter(Boolean)
            : [];
        try {
            const raw = await askGemini(message || 'Convert this', files, context, history);
            return res.json({ success: true, source: 'ai', action: validateAction(raw, files, message || 'Convert this', context) });
        }
        catch (e) {
            console.warn('[tools-intent]', e?.code || '', e?.message || e);
            return res.status(200).json({ success: false, fallback: true, code: e?.code || 'AI_ERROR', status: e?.status, detail: e?.detail });
        }
    });
    return router;
}
