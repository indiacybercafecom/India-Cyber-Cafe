/**
 * /api/tools/intent — LOCAL-FIRST. The local engine (toolsPlanCore) runs here
 * too, and Gemini is called ONLY when it classifies the message UNRESOLVED.
 * Resolved / clarification messages never reach Gemini, even if a client sends them. The real conversion always runs in the browser with the
 * existing PDF to Image / Images to PDF code. Files never reach this server:
 * the client sends only the text command and file info (name, type, size, pages).
 *
 * Env:
 *   GEMINI_API_KEY   (required for AI; without it the client falls back to rules)
 *   GEMINI_MODEL     (optional, default gemini-4-hydrogen)
 */
import express from 'express';
import fs from 'fs';
import path from 'path';
import { createChatState, geminiToolDeclarations, listTools, resolveLocal, sanitizePlan, validateAiAction } from './toolsPlanCore.js';
const API_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const DEFAULT_MODEL = 'gemini-4-hydrogen';
const RATE_LIMIT = Number(process.env.TOOLS_AI_RATE_LIMIT) || 20; // Gemini requests per IP per minute
const LOCAL_RATE_LIMIT = 240; // local-engine requests per IP per minute (cheap, no AI)
const WINDOW_MS = 60_000;
const TIMEOUT_MS = 20_000;
const COMING_SOON_WORDS = ['Word', 'Excel', 'ZIP', 'video', 'compress', 'merge', 'edit', 'OCR'];
export function buildSystemInstruction() {
    const live = listTools().filter(t => t.status !== 'coming_soon');
    const toolLines = live.map(t => `- ${t.id}: ${t.description} Needs ${t.inputLabel}.`).join('\n');
    const soon = COMING_SOON_WORDS.filter(w => {
        const wl = w.toLowerCase();
        return !live.some(t => t.id.toLowerCase().includes(wl) ||
            t.name.toLowerCase().includes(wl) ||
            t.aliases.some(a => a.toLowerCase().includes(wl)));
    });
    return `You are the helper inside India Cyber Cafe's free online Tools page.
You never touch files. You only choose ONE function to call.
Available tools:
${toolLines}
Nothing else.
Rules:
- Users write in Hindi, Hinglish, English or other Indian languages. Understand all of them.
- Match the tool to the attached files strictly (check what each tool needs above).
- If the needed file is missing or the type is wrong, call reply and say what to attach.
- If they ask for something not available (${soon.join(', ')}, etc.), call reply and say it is coming soon. Never pretend.
- You get the CURRENT SETTINGS (the previous plan). This message is usually a follow-up that changes only part of them.
- Put in the function call ONLY the settings this message asks to change. Leave every other field out: the server keeps the current value. Never repeat a default just to fill a field.
- Pages: list EVERY page this message mentions. "page 2 and page 3" -> "2,3"; "page 2 aur 5" -> "2,5"; "2 se 5" / "2 to 5" -> "2-5". Never invent pages.
- pages_mode: "only/sirf/bas/just page 7 and 8" -> replace; "page 5 bhi / also 5 / add 5" -> add; "page 3 hatao / remove 3 / except 3 / 3 chhod ke" -> remove.
- Keep the same tool as the current settings unless the user clearly asks for another one.
- images_to_pdf settings: pageSize ("same as image", "image jitna", "no margin" -> fit; "A4" -> a4), orientation, order, sequence.
- sequence = custom photo order as uploaded photo numbers, e.g. "photo 3 ko pehle" with 4 photos -> "3,1,2,4"; "2 aur 3 swap" -> "1,3,2,4". Only when the message changes the order.
- Words like "page size", "page order" with photos attached are images_to_pdf settings, NOT PDF pages.
- Reply text: ALWAYS simple, short English (max 2 short sentences, easy words, no Hindi, no Hinglish, no Devanagari), even when the user writes in Hindi or Hinglish. You understand the user; the user reads simple English.`;
}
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
/* ---------------- stats (no secrets, no extra Gemini calls) ---------------- */
export const toolsStats = {
    totalMessages: 0, local: 0, clarification: 0, geminiCalls: 0, geminiFailures: 0, geminiCacheHits: 0, blockedResolved: 0,
    toolUsage: {}, since: new Date().toISOString(),
};
function countTool(r) { if (r.kind === 'plan')
    toolsStats.toolUsage[r.plan.tool] = (toolsStats.toolUsage[r.plan.tool] || 0) + 1; }
export function statsSnapshot() {
    const t = toolsStats.totalMessages || 0;
    return { ...toolsStats, localResolutionRate: t ? Math.round(((toolsStats.local + toolsStats.clarification) / t) * 1000) / 10 : 100 };
}
/* ---------------- same unresolved message -> one Gemini call (LRU, 500 entries, 24h TTL) ---------------- */
const CACHE_MS = 24 * 60 * 60_000;
const CACHE_MAX = 500;
const aiCache = new Map();
function cacheKey(message, files, context) {
    return JSON.stringify([message.toLowerCase().replace(/\s+/g, ' ').trim(), files.map(f => [f.type, f.pages]), context]);
}
function cacheGet(k) {
    const v = aiCache.get(k);
    if (!v)
        return null;
    if (Date.now() - v.at >= CACHE_MS) {
        aiCache.delete(k);
        return null;
    }
    // Refresh LRU recency
    aiCache.delete(k);
    aiCache.set(k, v);
    return v.body;
}
function cacheSet(k, body) {
    if (aiCache.has(k))
        aiCache.delete(k);
    aiCache.set(k, { at: Date.now(), body });
    while (aiCache.size > CACHE_MAX) {
        const oldest = aiCache.keys().next().value;
        if (oldest === undefined)
            break;
        aiCache.delete(oldest);
    }
}
/* ---------------- learning log (last 1000 unresolved messages, 30-day retention, no PII/files) ---------------- */
const UNRESOLVED_LOG_PATH = path.join(process.cwd(), 'data', 'tools_unresolved.json');
const UNRESOLVED_MAX = 1000;
const UNRESOLVED_RETENTION_MS = 30 * 24 * 60 * 60_000;
function logUnresolved(text, fileTypes, toolResult) {
    if (process.env.NODE_ENV === 'test' || process.env.TOOLS_DISABLE_LEARNING_LOG === '1')
        return;
    try {
        const dir = path.dirname(UNRESOLVED_LOG_PATH);
        if (!fs.existsSync(dir))
            return; // never invent data dir in unexpected cwd
        const cutoff = Date.now() - UNRESOLVED_RETENTION_MS;
        let items = [];
        if (fs.existsSync(UNRESOLVED_LOG_PATH)) {
            const raw = JSON.parse(fs.readFileSync(UNRESOLVED_LOG_PATH, 'utf-8'));
            if (Array.isArray(raw))
                items = raw.filter(x => x && Date.parse(x.at) >= cutoff);
        }
        // Redact obvious emails/phones before storing text snippet for learning.
        const safeText = String(text || '')
            .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
            .replace(/(?:\+?\d[\s-]?){10,13}/g, '[phone]')
            .slice(0, 240);
        items.push({ at: new Date().toISOString(), text: safeText, fileTypes: fileTypes.slice(0, 10), result: toolResult });
        if (items.length > UNRESOLVED_MAX)
            items = items.slice(-UNRESOLVED_MAX);
        fs.writeFileSync(UNRESOLVED_LOG_PATH, JSON.stringify(items, null, 2), 'utf-8');
    }
    catch { /* non-fatal */ }
}
/* ---------------- rate limit ---------------- */
const hits = new Map();
function allow(ip, limit = RATE_LIMIT, bucket = 'ai') {
    ip = `${bucket}:${ip}`;
    const now = Date.now();
    const list = (hits.get(ip) || []).filter(t => now - t < WINDOW_MS);
    if (list.length >= limit) {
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
    const base = { model, system_instruction: buildSystemInstruction(), input, tools: geminiToolDeclarations(), store: false };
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
        if (!allow(ip, LOCAL_RATE_LIMIT, 'local'))
            return res.status(429).json({ success: false, fallback: true, code: 'RATE_LIMIT', error: 'Too many requests. Please wait a minute and try again.' });
        const message = String(req.body?.message || '').trim().slice(0, 1000);
        const rawFiles = Array.isArray(req.body?.files) ? req.body.files.slice(0, 50) : [];
        const files = rawFiles.map(f => ({
            name: String(f?.name || 'file').replace(/\.\.[/\\]|[/\\]/g, '').replace(/[<>]/g, '').trim().slice(0, 200) || 'file',
            type: String(f?.type || '').slice(0, 100),
            size: Math.max(0, Number(f?.size) || 0),
            pages: Number.isFinite(Number(f?.pages)) && Number(f?.pages) > 0 ? Number(f.pages) : undefined,
        }));
        if (!message && !files.length)
            return res.status(400).json({ success: false, error: 'Type a message or attach a file.' });
        // Never trust the client's context blindly: rebuild it as a clean plan.
        const context = sanitizePlan(req.body?.context, files);
        const previousPlans = (Array.isArray(req.body?.previousPlans) ? req.body.previousPlans.slice(-10) : [])
            .map((p) => sanitizePlan(p, files)).filter(Boolean);
        const history = Array.isArray(req.body?.history)
            ? req.body.history.slice(-6).map((h) => String(h ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)).filter(Boolean)
            : [];
        const text = message || 'Convert this';
        toolsStats.totalMessages++;
        // 1) LOCAL ENGINE FIRST. Safeguard: anything it understands never reaches Gemini.
        const local = resolveLocal(text, files, { ...createChatState(), plan: context, previousPlans, instructions: history });
        if (local.status !== 'UNRESOLVED') {
            if (req.body?.unresolved)
                toolsStats.blockedResolved++;
            if (local.status === 'RESOLVED')
                toolsStats.local++;
            else
                toolsStats.clarification++;
            countTool(local.result);
            return res.json({ success: true, source: 'local', status: local.status, action: toAction(local.result) });
        }
        // 2) UNRESOLVED -> Gemini fallback (once per identical message).
        const key = cacheKey(text, files, context);
        const cached = cacheGet(key);
        if (cached) {
            toolsStats.geminiCacheHits++;
            return res.json(cached);
        }
        if (!allow(ip)) {
            toolsStats.clarification++;
            logUnresolved(text, files.map(f => f.type), 'rate_limit');
            return res.json({ success: true, source: 'local', status: 'UNRESOLVED', code: 'RATE_LIMIT', action: toAction(local.result) });
        }
        if (!process.env.GEMINI_API_KEY) {
            toolsStats.clarification++;
            logUnresolved(text, files.map(f => f.type), 'no_key');
            return res.json({ success: true, source: 'local', status: 'UNRESOLVED', action: toAction(local.result) });
        }
        try {
            toolsStats.geminiCalls++;
            const raw = await askGemini(text, files, context, history);
            const result = validateAiAction(raw, text, files, context);
            countTool(result);
            logUnresolved(text, files.map(f => f.type), result.kind === 'plan' ? `ai:${result.plan.tool}` : 'ai:reply');
            const body = { success: true, source: 'ai', status: 'GEMINI', action: toAction(result) };
            cacheSet(key, body);
            return res.json(body);
        }
        catch (e) {
            toolsStats.geminiFailures++;
            logUnresolved(text, files.map(f => f.type), `ai_error:${e?.code || 'unknown'}`);
            console.warn('[tools-intent]', e?.code || '', e?.message || e);
            return res.status(200).json({ success: false, fallback: true, code: e?.code || 'AI_ERROR', status: e?.status, detail: e?.detail });
        }
    });
    router.get('/api/tools/stats', (_req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.json({ success: true, stats: statsSnapshot() });
    });
    return router;
}
