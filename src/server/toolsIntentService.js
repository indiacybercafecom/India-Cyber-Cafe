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
const TIMEOUT_MS = 15_000;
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
                message: { type: 'string', description: 'Short reply in the same language/script as the user (Hindi, Hinglish or English). Max 2 sentences.' },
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
- Defaults: format jpeg, quality high, pages all, pageSize a4, order as_uploaded.
- Reply text: same language and script as the user, short and friendly.`;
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
            return { tool: 'reply', args: { message: imgs.length ? 'Ye photos hain, PDF nahi. Photos ka PDF banana ho to "PDF banao" likho.' : 'Pehle ek PDF file + se attach karo.' } };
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
            return { tool: 'reply', args: { message: pdfs.length ? 'Ye PDF hai, photo nahi. PDF ko image banana ho to "image me karo" likho.' : 'Pehle photos + se attach karo.' } };
        }
        const a = action.args || {};
        const pageSize = a.pageSize === 'fit' ? 'fit' : 'a4';
        const order = a.order === 'reverse' || a.order === 'by_name' ? a.order : 'as_uploaded';
        return { tool: 'images_to_pdf', args: { pageSize, order } };
    }
    const msg = String(action.args?.message || '').trim().slice(0, 400);
    return { tool: 'reply', args: { message: msg || 'Main PDF ko image aur photos ko PDF bana sakta hoon. File attach karke batao kya karna hai.' } };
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
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
        const res = await fetch(API_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
            body: JSON.stringify({
                model: process.env.GEMINI_MODEL || DEFAULT_MODEL,
                system_instruction: SYSTEM_INSTRUCTION,
                input,
                tools: TOOLS,
                store: false,
                generation_config: { tool_choice: 'any', temperature: 0 },
            }),
            signal: ctrl.signal,
        });
        if (!res.ok) {
            const body = await res.text().catch(() => '');
            throw Object.assign(new Error(`Gemini ${res.status}: ${body.slice(0, 300)}`), { code: res.status === 429 ? 'AI_LIMIT' : 'AI_ERROR' });
        }
        const data = await res.json();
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
        const text = steps.filter(s => s?.type === 'model_output').flatMap(s => s.content || []).filter((c) => c?.type === 'text').map((c) => c.text).join(' ').trim();
        return { tool: 'reply', args: { message: text } };
    }
    finally {
        clearTimeout(timer);
    }
}
export function createToolsIntentRouter() {
    const router = express.Router();
    router.post('/api/tools/intent', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
        if (!allow(ip))
            return res.status(429).json({ success: false, fallback: true, code: 'RATE_LIMIT', error: 'Thoda ruk kar try karo (1 minute me 20 request).' });
        const message = String(req.body?.message || '').trim().slice(0, 1000);
        const rawFiles = Array.isArray(req.body?.files) ? req.body.files.slice(0, 50) : [];
        const files = rawFiles.map(f => ({
            name: String(f?.name || 'file').slice(0, 200),
            type: String(f?.type || '').slice(0, 100),
            size: Math.max(0, Number(f?.size) || 0),
            pages: Number.isFinite(Number(f?.pages)) && Number(f?.pages) > 0 ? Number(f.pages) : undefined,
        }));
        if (!message && !files.length)
            return res.status(400).json({ success: false, error: 'Kuch likho ya file attach karo.' });
        try {
            const raw = await askGemini(message || 'Convert this', files, req.body?.context);
            return res.json({ success: true, source: 'ai', action: validateAction(raw, files) });
        }
        catch (e) {
            console.warn('[tools-intent]', e?.code || '', e?.message || e);
            return res.status(200).json({ success: false, fallback: true, code: e?.code || 'AI_ERROR' });
        }
    });
    return router;
}
