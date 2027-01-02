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
import { createChatState, geminiToolDeclarations, getTool, guardNoFalseReupload, listTools, plainEnglish, resolveAgentLocal, resolveLocal, sanitizePlan, validateAiAction, } from './toolsPlanCore.js';
import { isGeminiEnabled } from './toolsConfigService.js';
const API_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const DEFAULT_MODEL = 'gemini-4-hydrogen';
const RATE_LIMIT = Number(process.env.TOOLS_AI_RATE_LIMIT) || 20; // Gemini requests per IP per minute
const LOCAL_RATE_LIMIT = 240; // local-engine requests per IP per minute (cheap, no AI)
const WINDOW_MS = 60_000;
const TIMEOUT_MS = 20_000;
const COMING_SOON_WORDS = ['Word', 'Excel', 'ZIP', 'video', 'compress', 'merge', 'edit', 'OCR'];
export function buildSystemInstruction(hasAgentContext = false) {
    const live = listTools().filter(t => t.status !== 'coming_soon');
    const toolLines = live.map(t => `- ${t.id}: ${t.description} Needs ${t.inputLabel}.`).join('\n');
    const soon = COMING_SOON_WORDS.filter(w => {
        const wl = w.toLowerCase();
        return !live.some(t => t.id.toLowerCase().includes(wl) ||
            t.name.toLowerCase().includes(wl) ||
            t.aliases.some(a => a.toLowerCase().includes(wl)));
    });
    const agentRules = hasAgentContext
        ? `
- You also receive FILE CATALOG (all files saved in this chat), ORIGINAL UPLOAD IDs, ACTIVE FILE IDs, TIMELINE, CURSOR, and PENDING CARD.
- Every file in FILE CATALOG is already saved on the user's device. NEVER ask the user to upload or re-upload a file if a compatible file exists in FILE CATALOG.
- Use ONLY exact id values from FILE CATALOG when supplying fileIds. Never invent IDs.
- If the user refers to their original upload ("use my original upload", "jo maine upload kiya tha", "maine jo file pahle di thi"), previous output, or a saved filename: pick those exact fileIds. If they only want to switch files (or re-bind the pending card), call select_file with rebindPending=true when PENDING CARD exists.
- If the user wants to undo/go back to an earlier step, call undo. If they want to redo/go forward, call redo.
- If the user rejects the current waiting card or last operation ("ye nahi karna tha", "don't do that", "I didn't ask for this"), call reject (or directly call the replacement tool with the right fileIds if clearly stated).
- When the user asks for a tool on a specific saved file (e.g. original PDF instead of latest output), call that tool with fileIds set to the chosen file(s).
- If it is genuinely ambiguous which file or tool the user wants, call reply in short simple English naming the saved options.`
        : '';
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
- edit_image (ONE photo): put only what this message asks (bgRemove, bgFill, wmText, text, maxKB, preset, rotate, bw, filter...). Copy watermark / text words exactly. action editor only for hand work (crop, draw, hide a face).
- image_converter (1+ browser-native images: JPG, PNG, WebP, AVIF, SVG, GIF, BMP, ICO): set format (jpeg/png/webp/avif/ico), quality (low/medium/high), bg (white/black/transparent), icoSize (multi/32/64/128/256). Use only for image format conversion (not PDF, not HEIC/TIFF).
- images_to_pdf settings: pageSize ("same as image", "image jitna", "no margin" -> fit; "A4" -> a4), orientation, order, sequence.
- sequence = custom photo order as uploaded photo numbers, e.g. "photo 3 ko pehle" with 4 photos -> "3,1,2,4"; "2 aur 3 swap" -> "1,3,2,4". Only when the message changes the order.
- Words like "page size", "page order" with photos attached are images_to_pdf settings, NOT PDF pages.${agentRules}
- Reply text: ALWAYS simple, short English (max 2 short sentences, easy words, no Hindi, no Hinglish, no Devanagari), even when the user writes in Hindi or Hinglish. You understand the user; the user reads simple English.`;
}
function buildToolDeclarations(hasAgentContext = false) {
    const base = geminiToolDeclarations();
    if (!hasAgentContext)
        return base;
    const extended = base.map(t => {
        if (t.name === 'reply')
            return t;
        return {
            ...t,
            parameters: {
                ...t.parameters,
                properties: {
                    ...t.parameters.properties,
                    fileIds: {
                        type: 'array',
                        items: { type: 'string' },
                        description: 'Exact file IDs from FILE CATALOG to run this tool on. Omit to keep ACTIVE FILE IDs.',
                    },
                },
            },
        };
    });
    extended.push({
        type: 'function',
        name: 'select_file',
        description: 'Switch the active file(s) to existing saved file(s) in FILE CATALOG without deleting anything. Set rebindPending=true to re-bind the waiting PENDING CARD to these files.',
        parameters: {
            type: 'object',
            properties: {
                fileIds: { type: 'array', items: { type: 'string' }, description: 'Exact IDs from FILE CATALOG.' },
                rebindPending: { type: 'boolean', description: 'True if PENDING CARD should be updated to use these fileIds.' },
                note: { type: 'string', description: 'Short plain English confirmation (1 sentence).' },
            },
            required: ['fileIds'],
        },
    }, {
        type: 'function',
        name: 'undo',
        description: 'Step backward on the TIMELINE to restore the previous file state without deleting any files.',
        parameters: {
            type: 'object',
            properties: {
                steps: { type: 'integer', description: 'How many steps back (default 1).' },
                note: { type: 'string', description: 'Short plain English confirmation.' },
            },
            required: [],
        },
    }, {
        type: 'function',
        name: 'redo',
        description: 'Step forward on the TIMELINE to restore the next file state.',
        parameters: {
            type: 'object',
            properties: {
                steps: { type: 'integer', description: 'How many steps forward (default 1).' },
                note: { type: 'string', description: 'Short plain English confirmation.' },
            },
            required: [],
        },
    }, {
        type: 'function',
        name: 'reject',
        description: 'Reject/cancel the waiting PENDING CARD or roll back the last unwanted operation when the user says they did not want it.',
        parameters: {
            type: 'object',
            properties: {
                cancelPending: { type: 'boolean', description: 'True to cancel the waiting PENDING CARD.' },
                rollback: { type: 'boolean', description: 'True to revert to the previous timeline state.' },
                note: { type: 'string', description: 'Short plain English confirmation.' },
            },
            required: [],
        },
    });
    return extended;
}
const cleanName = (v) => String(v || 'file').replace(/\.\.[/\\]|[/\\]/g, '').replace(/[<>]/g, '').trim().slice(0, 200) || 'file';
export function sanitizeAgentContext(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.catalog))
        return null;
    const catalog = raw.catalog.slice(0, 50)
        .map((c) => {
        const id = String(c?.id || '').trim().slice(0, 100);
        if (!id)
            return null;
        const pagesNum = Number(c?.pages);
        return {
            id,
            name: cleanName(c?.name),
            type: String(c?.type || '').slice(0, 100),
            size: Math.max(0, Number(c?.size) || 0),
            pages: Number.isFinite(pagesNum) && pagesNum > 0 ? pagesNum : undefined,
            origin: c?.origin === 'output' ? 'output' : 'upload',
            parentIds: Array.isArray(c?.parentIds) ? c.parentIds.slice(0, 20).map((p) => String(p || '').trim().slice(0, 100)).filter(Boolean) : [],
            operation: c?.operation ? String(c.operation).replace(/\s+/g, ' ').trim().slice(0, 120) : undefined,
            createdAt: Number.isFinite(Number(c?.createdAt)) ? Number(c.createdAt) : 0,
            batchId: c?.batchId ? String(c.batchId).trim().slice(0, 100) : undefined,
        };
    })
        .filter((x) => Boolean(x));
    const validIds = new Set(catalog.map(c => c.id));
    const filterIds = (arr, max = 50) => Array.isArray(arr) ? [...new Set(arr.slice(0, max).map(x => String(x || '').trim()).filter(id => validIds.has(id)))] : [];
    const timeline = Array.isArray(raw.timeline)
        ? raw.timeline.slice(-30).map((t) => {
            const id = String(t?.id || '').trim().slice(0, 100);
            if (!id)
                return null;
            const kind = t?.kind === 'operation' || t?.kind === 'switch' ? t.kind : 'upload';
            const toolDef = t?.tool ? getTool(t.tool) : undefined;
            return {
                id,
                fileIds: filterIds(t?.fileIds, 50),
                label: String(t?.label || kind).replace(/\s+/g, ' ').trim().slice(0, 120),
                kind,
                tool: toolDef?.id,
                createdAt: Number.isFinite(Number(t?.createdAt)) ? Number(t.createdAt) : 0,
            };
        }).filter((x) => Boolean(x))
        : [];
    const rawCursor = Number(raw.cursor);
    const cursor = Number.isInteger(rawCursor) ? Math.max(-1, Math.min(rawCursor, timeline.length - 1)) : (timeline.length ? timeline.length - 1 : -1);
    const activeFileIds = filterIds(raw.activeFileIds, 50);
    const originalFileIds = filterIds(raw.originalFileIds, 50);
    const pendingFileIds = filterIds(raw.pendingFileIds, 50);
    const pendingInfos = (pendingFileIds.length ? pendingFileIds : activeFileIds)
        .map(id => catalog.find(c => c.id === id))
        .filter((c) => Boolean(c))
        .map(c => ({ id: c.id, name: c.name, type: c.type, size: c.size, pages: c.pages }));
    const pendingPlan = raw.pendingPlan ? sanitizePlan(raw.pendingPlan, pendingInfos) : null;
    return { catalog, activeFileIds, originalFileIds, timeline, cursor, pendingPlan, pendingFileIds };
}
export function validateAiAgentDecision(action, message, agentCtx, fallbackFiles, previous) {
    const byId = new Map(agentCtx.catalog.map(c => [c.id, c]));
    const pickValidIds = (raw) => Array.isArray(raw) ? [...new Set(raw.map(x => String(x || '').trim()).filter(id => byId.has(id)))] : [];
    const toInfos = (ids) => ids.map(id => byId.get(id)).map(c => ({ id: c.id, name: c.name, type: c.type, size: c.size, pages: c.pages }));
    const args = action?.args && typeof action.args === 'object' ? action.args : {};
    if (action.tool === 'select_file') {
        const ids = pickValidIds(args.fileIds);
        if (!ids.length) {
            return {
                kind: 'reply',
                source: 'ai',
                message: guardNoFalseReupload('Please upload your file again.', agentCtx.catalog) || 'Which saved file should I use?',
            };
        }
        const rebindPending = Boolean(args.rebindPending && agentCtx.pendingPlan);
        const names = ids.map(id => `"${byId.get(id).name}"`).join(', ');
        const note = plainEnglish(String(args.note || '')) || (rebindPending ? `Switched to ${names} and updated the waiting step.` : `Switched to ${names}. What would you like to do with it?`);
        return { kind: 'select_files', fileIds: ids, source: 'ai', note, rebindPending };
    }
    if (action.tool === 'undo') {
        const steps = Math.max(1, Math.min(10, Number.isInteger(args.steps) ? Number(args.steps) : 1));
        if (agentCtx.cursor <= 0) {
            return { kind: 'reply', source: 'ai', message: 'You are already at the first step. Nothing earlier to undo.' };
        }
        const note = plainEnglish(String(args.note || '')) || 'Went back to the previous file.';
        return { kind: 'undo', steps, source: 'ai', note };
    }
    if (action.tool === 'redo') {
        const steps = Math.max(1, Math.min(10, Number.isInteger(args.steps) ? Number(args.steps) : 1));
        if (agentCtx.cursor < 0 || agentCtx.cursor >= agentCtx.timeline.length - 1) {
            return { kind: 'reply', source: 'ai', message: 'Nothing to redo. You are on the latest step.' };
        }
        const note = plainEnglish(String(args.note || '')) || 'Moved forward to the next file.';
        return { kind: 'redo', steps, source: 'ai', note };
    }
    if (action.tool === 'reject') {
        const cancelPending = args.cancelPending !== undefined ? Boolean(args.cancelPending) : Boolean(agentCtx.pendingPlan);
        const rollback = args.rollback !== undefined ? Boolean(args.rollback) : (!cancelPending && agentCtx.cursor > 0);
        const note = plainEnglish(String(args.note || '')) || (cancelPending ? 'Okay, cancelled that waiting step.' : 'Okay, went back to the previous file.');
        return { kind: 'reject', cancelPending, rollback, source: 'ai', note };
    }
    const def = getTool(action.tool);
    if (def) {
        const explicitIds = pickValidIds(args.fileIds);
        const activeIds = agentCtx.activeFileIds.filter(id => byId.has(id));
        const chosenIds = explicitIds.length ? explicitIds : activeIds;
        const chosenFiles = chosenIds.length ? toInfos(chosenIds) : fallbackFiles;
        const prevCompat = previous && chosenFiles.some(getTool(previous.tool)?.accepts || (() => false)) ? previous : null;
        const cleanArgs = { ...args };
        delete cleanArgs.fileIds;
        const r = validateAiAction({ tool: action.tool, args: cleanArgs }, message, chosenFiles, prevCompat);
        if (r.kind === 'plan') {
            return { kind: 'plan', plan: r.plan, fileIds: chosenIds, source: 'ai', note: r.note, rebind: explicitIds.length > 0 && Boolean(agentCtx.pendingPlan) };
        }
        const guarded = guardNoFalseReupload(r.message, agentCtx.catalog, def.id);
        return { kind: 'reply', source: 'ai', message: guarded || r.message };
    }
    const r = validateAiAction(action, message, fallbackFiles, previous);
    if (r.kind === 'plan') {
        return { kind: 'plan', plan: r.plan, fileIds: agentCtx.activeFileIds.filter(id => byId.has(id)), source: 'ai', note: r.note };
    }
    const guarded = guardNoFalseReupload(r.message, agentCtx.catalog, previous?.tool);
    return { kind: 'reply', source: 'ai', message: guarded || r.message, ...(r.offerButtons ? { offerButtons: r.offerButtons } : {}) };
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
function decisionToAction(d) {
    switch (d.kind) {
        case 'plan': return { tool: d.plan.tool, args: { ...d.plan.args, fileIds: d.fileIds }, ...(d.note ? { note: d.note } : {}) };
        case 'select_files': return { tool: 'select_file', args: { fileIds: d.fileIds, rebindPending: Boolean(d.rebindPending), note: d.note }, note: d.note };
        case 'undo': return { tool: 'undo', args: { steps: d.steps ?? 1, note: d.note }, note: d.note };
        case 'redo': return { tool: 'redo', args: { steps: d.steps ?? 1, note: d.note }, note: d.note };
        case 'reject': return { tool: 'reject', args: { cancelPending: Boolean(d.cancelPending), rollback: Boolean(d.rollback), note: d.note }, note: d.note };
        case 'reply': return { tool: 'reply', args: { message: d.message } };
    }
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
function cacheKey(message, files, context, agentCtx) {
    const ctxKey = agentCtx
        ? [
            agentCtx.activeFileIds,
            agentCtx.originalFileIds,
            agentCtx.cursor,
            agentCtx.pendingPlan || null,
            agentCtx.catalog.map(c => [c.id, c.name, c.origin, c.parentIds]),
        ]
        : null;
    return JSON.stringify([message.toLowerCase().replace(/\s+/g, ' ').trim(), files.map(f => [f.type, f.pages]), context, ctxKey]);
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
async function askGemini(message, files, context, history = [], agentCtx) {
    if (!isGeminiEnabled())
        throw Object.assign(new Error('Gemini API is turned OFF by admin.'), { code: 'GEMINI_DISABLED' });
    const key = process.env.GEMINI_API_KEY;
    if (!key)
        throw Object.assign(new Error('AI not configured'), { code: 'NO_KEY' });
    const fileText = files.length
        ? files.map((f, i) => `${i}. ${f.name} | ${f.type || 'unknown'} | ${f.size} bytes${f.pages ? ` | ${f.pages} pages` : ''}`).join('\n')
        : '(no files attached)';
    const past = history.length ? history.map(h => `- ${h}`).join('\n') : '(none)';
    const hasAgent = Boolean(agentCtx && agentCtx.catalog.length);
    const agentBlock = hasAgent && agentCtx
        ? `\n\nFILE CATALOG (all files saved on device):\n${agentCtx.catalog.map(c => `- id=${c.id} | origin=${c.origin} | name=${c.name} | type=${c.type || 'unknown'}${c.pages ? ` | ${c.pages}p` : ''}${c.parentIds.length ? ` | parent=${c.parentIds.join(',')}` : ''}${c.operation ? ` | op=${c.operation}` : ''}`).join('\n')}\nORIGINAL UPLOAD IDs: ${agentCtx.originalFileIds.join(', ') || '(none)'}\nACTIVE FILE IDs: ${agentCtx.activeFileIds.join(', ') || '(none)'}\nPENDING CARD: ${agentCtx.pendingPlan ? JSON.stringify({ plan: agentCtx.pendingPlan, fileIds: agentCtx.pendingFileIds }) : 'none'}\nTIMELINE (cursor=${agentCtx.cursor}):\n${agentCtx.timeline.map((t, i) => `${i === agentCtx.cursor ? '-> ' : '   '}[${i}] ${t.kind}: ${t.label} (files=${t.fileIds.join(',')})`).join('\n') || '(empty)'}`
        : '';
    const input = `Attached files:\n${fileText}${agentBlock}\n\nCURRENT SETTINGS: ${describeContext(context)}\n\nEarlier user messages (oldest first):\n${past}\n\nUser (this message): ${message}`;
    const model = process.env.GEMINI_MODEL || DEFAULT_MODEL;
    const base = { model, system_instruction: buildSystemInstruction(hasAgent), input, tools: buildToolDeclarations(hasAgent), store: false };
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
    const model = process.env.GEMINI_MODEL || DEFAULT_MODEL;
    if (!isGeminiEnabled()) {
        return { success: false, model, ms: 0, code: 'GEMINI_DISABLED', detail: 'Gemini API is turned OFF by admin. Local tools are still working.' };
    }
    const key = process.env.GEMINI_API_KEY;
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
export function createToolsIntentRouter(opts) {
    const router = express.Router();
    const requireAdmin = opts?.requireAdmin ?? ((_req, res) => {
        res.status(403).json({ success: false, code: 'ADMIN_ONLY', error: 'Admin privileges required.' });
    });
    router.post('/api/tools/ai-test', requireAdmin, async (req, res) => {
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
        const agentContext = sanitizeAgentContext(req.body?.agentContext);
        const previousPlans = (Array.isArray(req.body?.previousPlans) ? req.body.previousPlans.slice(-10) : [])
            .map((p) => sanitizePlan(p, files)).filter(Boolean);
        const history = Array.isArray(req.body?.history)
            ? req.body.history.slice(-6).map((h) => String(h ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)).filter(Boolean)
            : [];
        const text = message || 'Convert this';
        const chatState = { ...createChatState(), plan: context, previousPlans, instructions: history };
        toolsStats.totalMessages++;
        // 1) LOCAL ENGINE FIRST. Safeguard: anything it understands never reaches Gemini.
        if (agentContext && agentContext.catalog.length) {
            const localAgent = resolveAgentLocal(text, agentContext, chatState);
            if (localAgent.status !== 'UNRESOLVED') {
                if (req.body?.unresolved)
                    toolsStats.blockedResolved++;
                if (localAgent.status === 'RESOLVED')
                    toolsStats.local++;
                else
                    toolsStats.clarification++;
                if (localAgent.decision.kind === 'plan')
                    toolsStats.toolUsage[localAgent.decision.plan.tool] = (toolsStats.toolUsage[localAgent.decision.plan.tool] || 0) + 1;
                return res.json({ success: true, source: 'local', status: localAgent.status, action: decisionToAction(localAgent.decision), agentDecision: localAgent.decision });
            }
        }
        else {
            const local = resolveLocal(text, files, chatState);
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
        }
        const fallbackLocal = () => {
            if (agentContext && agentContext.catalog.length) {
                const la = resolveAgentLocal(text, agentContext, chatState);
                return { action: decisionToAction(la.decision), agentDecision: la.decision };
            }
            const lr = resolveLocal(text, files, chatState);
            return { action: toAction(lr.result), agentDecision: undefined };
        };
        // 2) UNRESOLVED -> Gemini fallback (blocked immediately when admin turns Gemini OFF).
        if (!isGeminiEnabled()) {
            toolsStats.clarification++;
            return res.json({ success: true, source: 'local', status: 'UNRESOLVED', code: 'GEMINI_DISABLED', ...fallbackLocal() });
        }
        const key = cacheKey(text, files, context, agentContext);
        const cached = cacheGet(key);
        if (cached) {
            toolsStats.geminiCacheHits++;
            return res.json(cached);
        }
        if (!allow(ip)) {
            toolsStats.clarification++;
            logUnresolved(text, files.map(f => f.type), 'rate_limit');
            return res.json({ success: true, source: 'local', status: 'UNRESOLVED', code: 'RATE_LIMIT', ...fallbackLocal() });
        }
        if (!process.env.GEMINI_API_KEY) {
            toolsStats.clarification++;
            logUnresolved(text, files.map(f => f.type), 'no_key');
            return res.json({ success: true, source: 'local', status: 'UNRESOLVED', ...fallbackLocal() });
        }
        try {
            toolsStats.geminiCalls++;
            const raw = await askGemini(text, files, context, history, agentContext);
            if (agentContext && agentContext.catalog.length) {
                const decision = validateAiAgentDecision(raw, text, agentContext, files, context);
                if (decision.kind === 'plan')
                    toolsStats.toolUsage[decision.plan.tool] = (toolsStats.toolUsage[decision.plan.tool] || 0) + 1;
                logUnresolved(text, files.map(f => f.type), decision.kind === 'plan' ? `ai:${decision.plan.tool}` : `ai:${decision.kind}`);
                const body = { success: true, source: 'ai', status: 'GEMINI', action: decisionToAction(decision), agentDecision: decision };
                cacheSet(key, body);
                return res.json(body);
            }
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
