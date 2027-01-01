/**
 * Local-first understanding engine of the /tools chat. Shared by browser and
 * server, no dependencies.
 *
 *   1. normalise (Hindi digits/words, Hinglish, typos)      -> toolsText.ts
 *   2. read context (ChatState: plan, earlier plans, history)
 *   3. pick a tool from the Tool Registry                    -> toolsRegistry.ts
 *   4. extract settings / pages / file reference
 *   5. validate, then merge onto the previous plan
 *   6. outcome:  RESOLVED            -> run locally, no server call
 *                NEEDS_CLARIFICATION -> ask locally, no server call
 *                UNRESOLVED          -> only now may Gemini be asked
 *
 * Page merge: "only/sirf page 7 aur 8" replaces, "5 bhi" adds, "5 hata do" removes.
 */
import { RE_ALL, applyPages, collectPages, extractPageRequest, isImageFile, isPdfFile, normalisePages, normaliseText, parsePages, VOCAB, readOrientation, readPageSize, readOrder, readGroups, DEFAULT_IMG_ARGS, } from './toolsText.js';
import { defaultArgs, getTool, listTools } from './toolsRegistry.js';
export * from './toolsText.js';
export * from './toolsRegistry.js';
export const createChatState = () => ({ plan: null, previousPlans: [], instructions: [] });
/** Record a finished turn. Plans are pushed to history only when they change. */
export function commitTurn(state, text, result, status, source) {
    const next = { ...state, instructions: [...state.instructions, text].slice(-12), last: { text, status, source } };
    if (result.kind === 'plan') {
        if (state.plan && JSON.stringify(state.plan) !== JSON.stringify(result.plan))
            next.previousPlans = [...state.previousPlans, state.plan].slice(-10);
        next.plan = result.plan;
        next.last.tool = result.plan.tool;
    }
    return next;
}
/** Manual edit from the plan card ("Change"). */
export function setPlan(state, plan) {
    if (state.plan && JSON.stringify(state.plan) === JSON.stringify(plan))
        return state;
    return { ...state, plan, previousPlans: state.plan ? [...state.previousPlans, state.plan].slice(-10) : state.previousPlans };
}
/* ---------------- sanitising ---------------- */
function cleanEnum(def, name, v) {
    const p = def.params.find(x => x.name === name);
    return p?.kind === 'enum' && typeof v === 'string' && p.values.includes(v) ? v : undefined;
}
/** Turn anything (client context, AI output, editor state) into a safe plan, or null. */
export function sanitizePlan(raw, files = []) {
    if (!raw || typeof raw !== 'object')
        return null;
    const def = getTool(raw.tool);
    if (!def)
        return null;
    const a = raw.args && typeof raw.args === 'object' ? raw.args : {};
    const args = {};
    let total;
    if (def.input.single) {
        let fileIndex = Number.isInteger(a.fileIndex) ? Number(a.fileIndex) : -1;
        if (files.length && (fileIndex < 0 || fileIndex >= files.length || !def.accepts(files[fileIndex])))
            fileIndex = files.findIndex(def.accepts);
        args.fileIndex = Math.max(0, fileIndex);
        total = files[args.fileIndex]?.pages;
    }
    for (const p of def.params) {
        if (p.kind === 'sequence') {
            args[p.name] = cleanSequence(a[p.name], files.filter(def.accepts).length);
            continue;
        }
        if (p.kind === 'groups') {
            const g = typeof a[p.name] === 'string' ? a[p.name].replace(/\s+/g, '') : '';
            args[p.name] = /^\d+(-\d+)?(,\d+(-\d+)?)*(;\d+(-\d+)?(,\d+(-\d+)?)*)*$/.test(g) ? g : '';
            continue;
        }
        args[p.name] = p.kind === 'turns' ? (typeof a[p.name] === 'string' && /^\d+:[LP](,\d+:[LP])*$/.test(a[p.name]) ? a[p.name] : '') : p.kind === 'pages' ? normalisePages(a[p.name], total) : cleanEnum(def, p.name, a[p.name]) ?? p.default;
    }
    return { tool: def.id, args };
}
/** "A", "A and B", "A, B and C" */
export const joinNames = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
/* ---------------- custom photo order (Images to PDF) ---------------- */
/** "3,1,2" -> same when it is a full order of photos 1..n (n unknown = any distinct list); identity -> ''. */
export function cleanSequence(v, n) {
    if (typeof v !== 'string' || !/^\d+(,\d+)*$/.test(v.trim()))
        return '';
    const list = v.trim().split(',').map(Number);
    if (new Set(list).size !== list.length || list.some(k => k < 1))
        return '';
    if (n > 0) {
        if (list.some(k => k > n))
            return '';
        const full = [...list, ...Array.from({ length: n }, (_, i) => i + 1).filter(k => !list.includes(k))];
        return full.every((k, i) => k === i + 1) ? '' : full.join(',');
    }
    return list.every((k, i) => k === i + 1) ? '' : list.join(',');
}
const RE_SEQ_FRONT = /\b(pehle|pahle|first|sabse pehle|sabse first|shuru me|shuru mein|starting me|start me|top|aage|front|beginning)\b/;
const RE_SEQ_END = /\b(last|end|sabse last|sabse end|peeche|piche|bottom|aakhir)\b/;
const RE_SEQ_SWAP = /\b(swap|exchange|interchange|adla badli|adla-badli|badal do jagah|jagah badlo|jagah badal|jagah badal do|palto|aapas me badlo)\b/;
const RE_SEQ_WORD = /\b(order|kram|sequence|kramank|line)\b/;
const RE_PUT = /\b(ko|rakho|rakh do|karo|kar do|lagao|laga do|move|put|bhejo|shift|daalo|dalo|kardo)\b/;
/**
 * Read a custom photo order. Numbers are the photo numbers as uploaded.
 * "order 3 1 2", "photo 3 ko pehle", "3 ko last me", "2 aur 3 swap", "3 ko 1 ke baad", "3 ko 1 se pehle".
 * Returns the new full order ("3,1,2,4") or '' (= back to upload order), or undefined when not about order.
 */
export function readSequence(s, n, current = '') {
    if (n < 2)
        return undefined;
    const ORD = { pehli: 1, pahli: 1, pehla: 1, first: 1, dusri: 2, doosri: 2, dusra: 2, second: 2, teesri: 3, tisri: 3, teesra: 3, third: 3, chauthi: 4, fourth: 4, panchvi: 5, fifth: 5, last: n };
    const t = s.replace(/\b(pehli|pahli|pehla|first|dusri|doosri|dusra|second|teesri|tisri|teesra|third|chauthi|fourth|panchvi|fifth|last)\s+(?:wali\s+|wala\s+)?(photo|image|pic|tasveer|pdf|file)\b/g, (_m, w) => ` ${ORD[w]} photo`)
        .replace(/\b(\d+)\s*(st|nd|rd|th)\b/g, '$1').replace(/\b(photo|photos|image|images|pic|pics|page|pages|tasveer|number|no|pdf|pdfs|file|files)\b\.?/g, ' ').replace(/\s+/g, ' ').trim();
    const nums = (t.match(/\d+/g) || []).map(Number);
    if (!nums.length || nums.some(k => k < 1 || k > n))
        return undefined;
    const cur = (cleanSequence(current, n) || Array.from({ length: n }, (_, i) => i + 1).join(',')).split(',').map(Number);
    const out = (list) => cleanSequence(list.join(','), n);
    // swap two photos
    if (RE_SEQ_SWAP.test(t) && nums.length === 2) {
        const [a, b] = nums;
        const i = cur.indexOf(a), j = cur.indexOf(b);
        const next = [...cur];
        [next[i], next[j]] = [next[j], next[i]];
        return out(next);
    }
    // "3 ko 1 ke baad / after 1", "3 ko 1 se pehle / before 1"
    const rel = t.match(/\b(\d+)\s+(?:ko\s+)?(?:photo\s+)?(\d+)\s+(?:ke|se)?\s*(baad|after|pehle|pahle|before|aage|peeche)\b/)
        || t.match(/\b(\d+)\s+(?:ko\s+)?(?:.*?\s)?(after|before)\s+(\d+)\b/);
    if (rel && nums.length === 2) {
        const [x, ref, where] = rel[3] && /^\d+$/.test(rel[3]) ? [Number(rel[1]), Number(rel[3]), rel[2]] : [Number(rel[1]), Number(rel[2]), rel[3]];
        if (x !== ref) {
            const next = cur.filter(k => k !== x);
            const at = next.indexOf(ref) + (/^(baad|after|peeche)$/.test(where) ? 1 : 0);
            next.splice(at, 0, x);
            return out(next);
        }
    }
    // "order 3 1 2", "is order me: 2,1,3"
    if (RE_SEQ_WORD.test(t) && nums.length >= 2 && new Set(nums).size === nums.length && !RE_SEQ_FRONT.test(t.replace(/\d+/g, ''))) {
        return out(nums);
    }
    // "3 ko pehle", "photo 3 sabse last me"
    if (nums.length <= 3 && new Set(nums).size === nums.length && (RE_PUT.test(t) || RE_SEQ_WORD.test(t) || /\b(me|mein|par|pe|rakho|sabse|to)\b/.test(t))) {
        if (RE_SEQ_END.test(t) && !RE_SEQ_FRONT.test(t))
            return out([...cur.filter(k => !nums.includes(k)), ...nums]);
        if (RE_SEQ_FRONT.test(t) && !RE_SEQ_END.test(t))
            return out([...nums, ...cur.filter(k => !nums.includes(k))]);
    }
    return undefined;
}
/* ---------------- vocabulary / understanding ---------------- */
const RE_UNSUPPORTED = /\b(compress|reduce size|size kam|chhota karo|csv|zip|rar|video|mp4|mp3|audio|ocr|edit|rotate|ghumao|watermark|sign|signature|crop|resize|background remove|bg remove|translate|qr)\b/;
const RE_GREETING = /^(hi+|hello|hey|hii+|namaste|namaskar|helo|yo|good (morning|evening|afternoon)|thanks?|thank you|shukriya|dhanyavad|dhanyawad|ok thanks)\b/;
const RE_HELP = /\b(help|madad|kya kar sakte|what can you do|kaise|how to|how do i|guide|kya kya)\b/;
const RE_RESET = /\b(reset|clear|saaf|default|shuru se|start over|naya|new start|cancel selection)\b/;
const RE_UNDO = /\b(undo|pehle wali|pehle wala|pichli|pichhli|purani|previous (setting|settings|one|plan)|wapas|vapas|back to previous|go back|jaise pehle tha|pehle jaisa)\b/;
const RE_GO = /\b(convert|conversion|karo|kardo|kar do|kar de|kijiye|bana|banao|banado|bana do|chahiye|start|go|ok|okay|haan|han|ha|yes|done|theek|thik|please|pls|de do|dedo|do|chalo|ready|process|run|bhejo|download|badlo|badal|badal do|change|dijiye|karna)\b/;
const STOP = new Set(['ko', 'ka', 'ki', 'ke', 'me', 'mein', 'main', 'mai', 'hai', 'he', 'h', 'the', 'a', 'an', 'to', 'is', 'this', 'it', 'isko', 'isse', 'iska', 'mujhe', 'muje', 'mere', 'mera', 'meri', 'liye', 'lie', 'for', 'of', 'and', 'aur', 'or', 'ya', 'se', 'tak', 'ab', 'ek', 'wala', 'wali', 'vala', 'vali', 'and', 'with', 'my', 'i', 'want', 'need', 'please', 'pls', 'kar', 'de', 'do', 'dena', 'karna', 'chahta', 'chahti', 'hu', 'hoon', 'hun', 'bhai', 'ji', 'sir', 'yaar', 'na', 'no', 'not', 'nahi', 'nhi', 'mat', 'bas', 'just', 'only', 'file', 'files', 'no.', 'number', 'pg', 'panna', 'panne', 'tha', 'thi', 'rakho', 'rakhna', 'setting', 'settings', 'selection', 'in', 'on', 'at', 'as', 'be', 'all', 'sab', 'sare', 'saare', 'sabhi', 'pura', 'poora', 'puri', 'full', 'whole', 'every', 'entire']);
/** Share of words in the message the engine recognises (0..1). */
function understoodShare(s) {
    const words = s.split(/[^a-z0-9]+/).filter(Boolean);
    if (!words.length)
        return 1;
    const known = words.filter(w => /^\d+$/.test(w) || STOP.has(w) || VOCAB.has(w) || RE_GO.test(w) || RE_UNSUPPORTED.test(w) || RE_GREETING.test(w)
        || /^(pages?|images?|photos?|pics?|jpe?g|png|pdfs?|a4|fit|hd|bhi|hata|hatao|remove|except|reverse|ulta|high|normal|low|odd|even|last|first|se|tak|chhod|ke|bina|alawa|from|end|aage|onwards?|upto|till|until|baad|after|baki|baaki|rest|others?|remaining|badlo|badal|margin|border|jitna|jitni|jitne|jaisa|jaisi|jaise|barabar|rahe|rahega|rehna|rakhna|bada|badi|naap|saiz|fit|size|paper|white|safed|hisab|hisaab|according|kinara|space|khatam|hata|nikalo|par|pe|wale|wali|hisaab|these|those|them|inko|inhe|dono|teeno|sabko|pdfs|together|into|one|single|har|each|every|alag|alg|separate|nikalo|nikal|extract|parts|hisse|tukde|new|nayi|naya|word|excel|exel|ppt|pptx|docx|xlsx|txt|text|powerpoint|presentation|slides|sheet|matter|copy|content)$/.test(w)
        || listTools().some(t => t.synonyms.test(w) || t.params.some(p => p.read?.(w))));
    return known.length / words.length;
}
/* ---------------- file references ---------------- */
const ORD_FILE = { first: 1, pehli: 1, pahli: 1, pehla: 1, second: 2, dusri: 2, doosri: 2, dusra: 2, third: 3, teesri: 3, tisri: 3, last: -1, aakhri: -1, akhri: -1 };
/** "file 2", "dusri pdf", "notes.pdf", "last pdf" -> index into files, or undefined. */
export function readFileReference(text, s, files, def) {
    const cands = files.map((f, i) => ({ f, i })).filter(x => def.accepts(x.f));
    if (cands.length < 2)
        return undefined;
    const low = (text || '').toLowerCase();
    const byName = cands.filter(x => {
        const n = x.f.name.toLowerCase();
        const stem = n.replace(/\.[a-z0-9]+$/, '');
        return low.includes(n) || (stem.length >= 3 && new RegExp(`\\b${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(low));
    });
    if (byName.length === 1)
        return byName[0].i;
    let m = s.match(/\b(?:file|pdf|document|doc)\s*(?:no\.?|number|#)?\s*(\d+)\b/) || s.match(/\b(\d+)\s*(?:st|nd|rd|th)?\s*(?:wali|wala|vali)?\s*(?:file|pdf)\b/);
    if (m) {
        const n = Number(m[1]);
        if (n >= 1 && n <= cands.length)
            return cands[n - 1].i;
    }
    m = s.match(/\b(first|pehli|pahli|pehla|second|dusri|doosri|dusra|third|teesri|tisri|last|aakhri|akhri)\s+(?:wali\s+|wala\s+)?(?:file|pdf|document)\b/);
    if (m) {
        const n = ORD_FILE[m[1]];
        const c = n === -1 ? cands[cands.length - 1] : cands[n - 1];
        if (c)
            return c.i;
    }
    return undefined;
}
/* ---------------- merge one tool's settings ---------------- */
function outOfRangeNote(out, total) {
    if (!out.length || !total)
        return undefined;
    return `This PDF has only ${total} page${total === 1 ? '' : 's'}, so page ${out.slice(0, 5).join(', ')}${out.length > 5 ? '…' : ''} was skipped.`;
}
/**
 * Build the complete plan for `def` from: previous plan of the same tool (or defaults)
 * + what this message explicitly changes. `ai` (Gemini args) only fills gaps the rules
 * could not read, and can never wipe a previous setting by echoing a default.
 */
export function mergeTool(def, text, files, previous, ai) {
    const s = normaliseText(text);
    const prev = previous?.tool === def.id ? previous.args : undefined;
    const args = { ...defaultArgs(def), ...(prev || {}) };
    const changed = [];
    let note;
    let total;
    if (def.input.single) {
        const ref = readFileReference(text, s, files, def);
        const aiIdx = ai && Number.isInteger(ai.fileIndex) && files[Number(ai.fileIndex)] && def.accepts(files[Number(ai.fileIndex)]) ? Number(ai.fileIndex) : undefined;
        let idx = ref ?? (prev && files[Number(prev.fileIndex)] && def.accepts(files[Number(prev.fileIndex)]) ? Number(prev.fileIndex) : aiIdx ?? files.findIndex(def.accepts));
        if (idx < 0)
            idx = 0;
        if (ref !== undefined && ref !== Number(prev?.fileIndex))
            changed.push('fileIndex');
        args.fileIndex = idx;
        total = files[idx]?.pages;
    }
    for (const p of def.params) {
        if (p.kind === 'enum') {
            let v = p.read?.(s);
            if (!v && ai) {
                const av = cleanEnum(def, p.name, ai[p.name]);
                if (av && (!prev || av !== p.default))
                    v = av;
            }
            if (v && v !== args[p.name])
                changed.push(p.name);
            if (v)
                args[p.name] = v;
            continue;
        }
        if (p.kind === 'turns') {
            if (typeof args[p.name] !== 'string')
                args[p.name] = p.default;
            continue;
        }
        if (p.kind === 'groups') {
            let v = readGroups(s, total);
            if (v === undefined && ai && typeof ai[p.name] === 'string' && /^\d+(-\d+)?(,\d+(-\d+)?)*(;\d+(-\d+)?(,\d+(-\d+)?)*)*$/.test(String(ai[p.name]).replace(/\s+/g, '')))
                v = String(ai[p.name]).replace(/\s+/g, '');
            if (v !== undefined && v !== args[p.name])
                changed.push(p.name);
            if (v !== undefined)
                args[p.name] = v;
            if (typeof args[p.name] !== 'string')
                args[p.name] = p.default;
            continue;
        }
        if (p.kind === 'sequence') {
            const n = files.filter(def.accepts).length;
            let v = readSequence(s, n, String(args[p.name] || ''));
            if (v === undefined && ai && typeof ai[p.name] === 'string') {
                const av = cleanSequence(ai[p.name], n);
                if (av)
                    v = av;
            }
            // a named order (reverse / by name / same order) replaces a custom one
            if (v === undefined && (changed.includes('order') || def.params.find(x => x.name === 'order')?.read?.(s)))
                v = '';
            if (v !== undefined && v !== args[p.name])
                changed.push(p.name);
            if (v !== undefined)
                args[p.name] = v;
            if (typeof args[p.name] !== 'string')
                args[p.name] = p.default;
            continue;
        }
        // pages ("page 2 nikalo" in Split PDF = take page 2 out as a PDF, not remove it)
        const pageText = def.id === 'split_pdf' ? text.replace(/\b(nikalo|nikal do|nikaal do|nikaalo|nikal lo|nikal ke|extract)\b/gi, 'chahiye') : text;
        let req = extractPageRequest(pageText, total);
        if (!req && ai && typeof ai[p.name] === 'string' && String(ai[p.name]).trim()) {
            const aiSpec = String(ai[p.name]).trim().toLowerCase();
            const aiMode = ai.pages_mode === 'add' || ai.pages_mode === 'remove' ? ai.pages_mode : 'replace';
            if (aiSpec === 'all') {
                if (!prev || RE_ALL.test(s))
                    req = { pages: 'all', mode: 'replace', outOfRange: [] };
            }
            else {
                const { pages, outOfRange } = parsePages(aiSpec, total);
                // Reject invented pages: each number must be written in the message, unless
                // the message is in a script the rules cannot read.
                const written = new Set(collectPages(s));
                const nonLatin = /[^\u0000-\u024f\u0900-\u097f\s\p{P}\p{S}\d]/u.test(text);
                const ok = pages.concat(outOfRange).every(n => written.has(n)) || (nonLatin && written.size === 0) || /\b(last|odd|even|first)\b/.test(s);
                if (ok && (pages.length || outOfRange.length))
                    req = { pages, mode: aiMode, outOfRange };
            }
        }
        if (req && req.pages !== 'all' && !req.pages.length && req.outOfRange.length) {
            return { changed, result: { kind: 'reply', source: 'rules', message: `This PDF has only ${total} page${total === 1 ? '' : 's'}. Please choose a page from 1 to ${total}.` } };
        }
        if (req && req.mode === 'remove' && req.pages !== 'all') {
            const before = parsePages(String(args[p.name]), total).pages;
            if (before.length && before.every(n => req.pages.includes(n))) {
                return { changed, result: { kind: 'reply', source: 'rules', message: 'That removes every page. Which pages to keep?' } };
            }
        }
        const next = applyPages(String(args[p.name]), req, total);
        if (next !== normalisePages(args[p.name], total))
            changed.push(p.name);
        args[p.name] = next;
        if (req)
            note = outOfRangeNote(req.outOfRange, total);
    }
    if (def.id === 'split_pdf') {
        const before = prev ? String(prev.pages ?? 'all') : 'all';
        if (changed.includes('groups') || args.mode === 'groups' && changed.includes('mode')) {
            args.mode = 'groups';
            args.pages = before; // "har 2 page" / "1-3 aur 4-6" are groups, not a page pick
            if (!args.groups)
                return { changed, result: { kind: 'reply', source: 'rules', message: 'Which page groups? Say "1-3 and 4-6 separate" or "every 2 pages".' } };
        }
        else if (changed.includes('pages') && !changed.includes('mode') && args.pages !== 'all') {
            args.mode = 'extract';
        }
        else if (args.mode === 'extract' && args.pages === 'all' && !changed.includes('pages')) {
            // "ek pdf me nikalo" with no pages yet: keep asking-free default of all pages
        }
        if (args.mode === 'each' && changed.includes('mode'))
            args.pages = 'all';
    }
    if (def.id === 'edit_pdf') {
        // a new action starts from all pages ("page 2 ghumao" then "page 3 delete karo")
        if (changed.includes('action') && prev) {
            const req = extractPageRequest(text, total);
            args.pages = req ? applyPages('all', req, total) : 'all';
        }
        // "sirf page 2 rakho baaki delete" = keep page 2
        if (args.action === 'delete' && /\b(rakho|rakh do|rakhna|keep|bachao|bacha do)\b/.test(s)) {
            const req = extractPageRequest(text.replace(/\b(delete|hatao|hata do|remove|baaki|baki|sab|bakí)\b/gi, ' '), total);
            if (req && req.pages !== 'all' && req.pages.length)
                args.pages = applyPages('all', { ...req, mode: 'replace' }, total);
        }
        if (args.action === 'numbers' || args.action === 'editor')
            args.pages = 'all';
        if (args.action === 'delete' && normalisePages(args.pages, total) === 'all' && (changed.includes('action') || changed.includes('pages'))) {
            return { changed, result: { kind: 'reply', source: 'rules', message: 'Which page to delete? Say "delete page 3".' } };
        }
    }
    return { changed, result: { kind: 'plan', source: 'rules', note, plan: { tool: def.id, args } } };
}
/* ---------------- tool selection ---------------- */
function toolScore(def, s) {
    let n = def.intentPatterns.reduce((acc, re) => acc + (re.test(s) ? 1 : 0), 0);
    if (def.aliases.some(a => s.includes(a)))
        n += 1;
    return n;
}
/* ---------------- corrections ---------------- */
const NUMS = String.raw `\d+(?:\s*(?:,|and|aur|or|ya|-|se|to|tak)\s*\d+)*`;
const RE_CORRECTION = new RegExp(String.raw `^(?:(?:no|nahi|nhi|arre|arey|sorry|oops|galti se|galat)\s+)*(?:page\s*|pages\s*)?(${NUMS})\s*(?:nahi|nhi|nahin|nai|not|no|mat|ki jagah|ke jagah|ki jaga|ke bajaye|ki bajaye|ke badle|ki badle|instead)\s*(?:balki|bulki|but|bas|,|sirf)?\s*(?:page\s*|pages\s*)?(${NUMS})\b\s*(.*)$`);
/** "1 nhi 2 hata do" -> { from: '1', to: '2', rest: 'hata do' } */
export function readCorrection(s) {
    const m = s.trim().match(RE_CORRECTION);
    if (!m)
        return null;
    const rest = m[3].replace(/^(ko|ka|ki|ke|wala|wali|page|pages)\s+/, '').trim();
    return { from: m[1].trim(), to: m[2].trim(), rest };
}
function replaceNumbers(text, from, to) {
    const esc = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*');
    const re = new RegExp(`(^|[^0-9])${esc}(?![0-9])`);
    return re.test(text) ? text.replace(re, `$1${to}`) : `${to} ${text}`;
}
/* ---------------- the local resolver ---------------- */
const RE_PDF_ONLY_WORDS = /\b(pages?|pg|pno|panna|panne|safha)\b/;
const RE_IMG_SETTING_WORDS = /\b(size|saiz|margin|border|order|kram|sequence)\b/;
const RE_SIZE_ONLY = /\b(page\s*(?:ka\s+)?size|size|saiz)\b/;
/** Spot a request whose tool doesn't fit the attached files, e.g. "page 2 as PNG" on a photo. */
export function fileMismatch(s, files, pageReq, scores) {
    if (!files.length)
        return null;
    const hasPdf = files.some(isPdfFile);
    const hasImg = files.some(isImageFile);
    const pdfTool = scores.get('pdf_to_image') || 0;
    const imgTool = scores.get('images_to_pdf') || 0;
    const n = files.length;
    // "page size same as image", "page order ulta", "pages landscape" = Images to PDF settings, not PDF pages
    const imgDef = getTool('images_to_pdf');
    const imgSetting = !!imgDef?.params.some(p => p.kind === 'enum' && p.read?.(s)) || RE_IMG_SETTING_WORDS.test(s);
    if (hasImg && !hasPdf && !(imgSetting && !/\bpdf\s*(?:2|to|->|→|se)\s*(images?|jpe?g|png|photos?)\b/.test(s))) {
        const many = n > 1;
        const what = many ? 'images, not a PDF' : 'an image, not a PDF';
        if (pageReq || RE_PDF_ONLY_WORDS.test(s)) {
            return {
                reason: 'image_has_no_pages',
                message: `This is ${many ? 'a photo set' : 'a photo'}, not a PDF. Please upload a PDF.${many ? ' To skip a photo, tap × on it.' : ''} Or say "make PDF".`,
            };
        }
        if (pdfTool > imgTool || /\bpdf\s*(?:2|to|->|→|se)\s*(images?|jpe?g|png|photos?)\b/.test(s)) {
            return {
                reason: 'image_for_pdf_tool',
                message: `This is ${many ? 'a photo set' : 'a photo'}, not a PDF. Please upload a PDF. Or say "make PDF".`,
            };
        }
    }
    // a tool asked for by name that none of these files can feed ("split" on photos), when no usable tool was asked for
    const usable = listTools().filter(t => files.some(t.accepts));
    const wanted = listTools().filter(t => !files.some(t.accepts)).map(t => ({ t, n: scores.get(t.id) || 0 })).sort((a, b) => b.n - a.n)[0];
    if (wanted && wanted.n > 0 && usable.every(t => (scores.get(t.id) || 0) === 0) && wanted.t.id !== 'pdf_to_image' && wanted.t.id !== 'images_to_pdf') {
        return { reason: 'wrong_file_for_tool', message: wanted.t.messages.wrongInput };
    }
    if (hasPdf && !hasImg && imgTool > pdfTool && !pageReq && !/\b(combine|merge|join)\b/.test(s)
        && /\b(images?|photos?|pics?|jpe?g|png)\s*(?:2|to|->|→|se|ki|ka|ko)\s*(an?\s+)?pdf\b/.test(s)) {
        return {
            reason: 'pdf_for_image_tool',
            message: `This is a PDF, not photos. Please upload photos (JPG, PNG). Or say "convert to images".`,
        };
    }
    // Generic mismatch check for newly registered tools (leaves legacy 2-tool behavior unchanged).
    const ranked = listTools()
        .filter(t => t.id !== 'pdf_to_image' && t.id !== 'images_to_pdf' && t.id !== 'merge_pdf' && t.id !== 'split_pdf' && t.status !== 'coming_soon')
        .map(t => ({ t, n: scores.get(t.id) || 0 }))
        .filter(x => x.n > 0)
        .sort((a, b) => b.n - a.n);
    if (ranked.length && ranked[0].n >= Math.max(pdfTool, imgTool) && !files.some(ranked[0].t.accepts)) {
        return {
            reason: `wrong_file_for_${ranked[0].t.id}`,
            message: ranked[0].t.messages.wrongInput,
        };
    }
    return null;
}
const RE_OR_WORD = /\b(auto|automatic|apne aap|khud se|portrait|vertical|khada|khadi|khade|khara|khari|lamba|lambi|potrait|portait|protrait|standing|seedha khada|landscape|horizontal|aada|aadi|aade|ada|adi|aara|aari|tircha|leta|leti|lete|letа|wide|chauda|chaudi|landscap|lanscape|landscpe|sideways|sleeping)\b/g;
const orientOf = (w) => (/^(auto|automatic|apne aap|khud se)$/.test(w) ? 'auto'
    : /^(portrait|vertical|khada|khadi|khade|khara|khari|lamba|lambi|potrait|portait|protrait|standing|seedha khada)$/.test(w) ? 'portrait' : 'landscape');
const ORD_IMG = { first: 1, pehli: 1, pahli: 1, pehla: 1, pahla: 1, second: 2, dusri: 2, doosri: 2, dusra: 2, doosra: 2, dusre: 2, third: 3, teesri: 3, tisri: 3, teesra: 3, tisra: 3, teesre: 3, fourth: 4, chauthi: 4, chautha: 4, chauthe: 4, fifth: 5, panchvi: 5, paanchvi: 5, last: -1 };
const RE_REST = /\b(baki|baaki|baki ke|baaki ke|bachi|bache|bache hue|rest|others?|remaining|dusre sab|baki sab|baaki sab|other pages|baki pages)\b/;
const RE_ALL_OR = /\b(all|sab|sabhi|saare|sare|saari|sari|every|har|pura|poora|puri|whole|entire)\b/;
const RE_NEG_OR = /^\s*(?:nahi|nhi|nahin|not|mat|na|no|nai|mat karo)\b/;
/** Page numbers a piece of text points at ("1 aur 3", "pehli photo", "2-4", "last", "odd"). */
function refsIn(seg, n) {
    let t = ' ' + seg.replace(/\ba4\b|\ba3\b/g, ' ') + ' ';
    const out = [];
    if (/\bodd\b/.test(t))
        for (let i = 1; i <= n; i += 2)
            out.push(i);
    if (/\beven\b/.test(t))
        for (let i = 2; i <= n; i += 2)
            out.push(i);
    t = t.replace(/\b(first|pehli|pahli|pehla|pahla|second|dusri|doosri|dusra|doosra|dusre|third|teesri|tisri|teesra|tisra|teesre|fourth|chauthi|chautha|chauthe|fifth|panchvi|paanchvi|last)\b/g, w => ` ${ORD_IMG[w] === -1 ? n : ORD_IMG[w]} `);
    // "3 photos" (a count) is not a page number
    t = t.replace(/\b(\d+)\s+(photos|images|pics|pages|files|tasveer)\b/g, (m, d) => (Number(d) === n ? ' all ' : m));
    return out.concat(collectPages(t));
}
/**
 * Read orientation instructions for Images to PDF. null when the message names no orientation.
 * global = every page, rest = pages not named, pages = page -> orientation.
 */
export function readPageOrientations(text, n) {
    let s = text;
    // "page 1 ko seedha rakho" = upright (portrait), unless it is about the order
    if (!/\b(order|kram|sequence|ulta|reverse)\b/.test(s) && /\d|\b(first|second|third|last|pehli|dusri|teesri)\b/.test(s))
        s = s.replace(/\b(seedha|sidha|seedhi|sidhi|seedhe|sidhe)\b/g, 'khada');
    const sO = s.replace(/(\d+)\s*(st|nd|rd|th)\b/g, '$1').replace(/(\d+)\s*(no|nu|number|nambar|num)\b\.?/g, '$1');
    const words = [];
    let m;
    const re = new RegExp(RE_OR_WORD.source, 'g');
    while ((m = re.exec(sO))) {
        if (RE_NEG_OR.test(sO.slice(m.index + m[0].length, m.index + m[0].length + 12)))
            continue; // "landscape nahi"
        words.push({ o: orientOf(m[1]), a: m.index, b: m.index + m[0].length });
    }
    if (!words.length)
        return null;
    const segBefore = (i) => sO.slice(i ? words[i - 1].b : 0, words[i].a);
    const segAfter = (i) => sO.slice(words[i].b, i + 1 < words.length ? words[i + 1].a : sO.length);
    // Hindi order "1 ko landscape" (page before the word) vs English "landscape for page 2" (page after)
    const following = !refsIn(segBefore(0), n).length && refsIn(segAfter(0), n).length > 0
        && !/(\d|\b(first|second|third|last|pehli|dusri|teesri)\b)\s*(?:ko|ka|ki|ke|wala|wali|wale|page|photo|image|pic|panna)?\s*$/.test(segBefore(words.length - 1));
    const res = { pages: new Map(), outOfRange: [] };
    let pending;
    words.forEach((w, i) => {
        let own = following ? segAfter(i) : segBefore(i);
        // the last word in Hindi order may still own what follows it ("landscape karo page 2", "portrait baki sab")
        if (!following && i === words.length - 1 && !refsIn(own, n).length && !RE_REST.test(own))
            own += ' ' + segAfter(i);
        const refs = refsIn(own.replace(RE_REST, ' '), n);
        if (refs.length) {
            for (const p of refs) {
                if (p > n) {
                    if (!res.outOfRange.includes(p))
                        res.outOfRange.push(p);
                }
                else
                    res.pages.set(p, w.o);
            }
        }
        else if (RE_REST.test(own))
            res.rest = w.o;
        else
            pending = w.o; // no page named -> the whole PDF (last one wins)
    });
    if (pending) {
        if (res.pages.size || res.outOfRange.length)
            res.rest ??= pending;
        else
            res.global = pending;
    }
    return res;
}
const reply = (message, offerButtons) => ({ kind: 'reply', source: 'rules', message, ...(offerButtons ? { offerButtons } : {}) });
const HELLO = () => {
    const names = joinNames(listTools().filter(t => t.status !== 'coming_soon').map(t => t.name));
    const full = `Hi! I can do ${names}. Attach a file with +.`;
    return full.length <= 160 ? full : `Hi! I can do ${listTools().filter(t => t.status !== 'coming_soon').length} PDF & image tools. Attach a file with +.`;
};
/**
 * Understand a message locally. Never calls the network.
 * Returns UNRESOLVED only when the engine genuinely could not read the request.
 */
export function resolveLocal(text, files, stateOrPlan) {
    const state = stateOrPlan && 'previousPlans' in stateOrPlan
        ? stateOrPlan
        : { ...createChatState(), plan: stateOrPlan || null };
    const previous = state.plan ? sanitizePlan(state.plan, files) : null;
    const s = normaliseText(text);
    const tools = listTools();
    const supportedFiles = files.filter(f => tools.some(t => t.accepts(f)));
    const R = (status, result, reason) => ({ status, result, reason });
    // greetings / help: answered locally
    const helpOnly = RE_HELP.test(s) && !tools.some(t => t.intentPatterns.some(re => re.test(s))) && !/\d/.test(s);
    if ((RE_GREETING.test(s) && s.split(' ').length <= 4) || helpOnly)
        return R('RESOLVED', reply(HELLO()), 'greeting_or_help');
    if (files.length && !supportedFiles.length) {
        return R('NEEDS_CLARIFICATION', reply(`This file type is coming soon. Please upload a PDF or photos.`), 'unsupported_file');
    }
    // undo / previous setting
    if (RE_UNDO.test(s)) {
        const back = state.previousPlans.length ? sanitizePlan(state.previousPlans[state.previousPlans.length - 1], files) : null;
        if (back)
            return R('RESOLVED', { kind: 'plan', source: 'rules', plan: back, note: 'Back to your previous settings.' }, 'undo');
        if (previous)
            return R('RESOLVED', { kind: 'plan', source: 'rules', plan: previous, note: 'Keeping your current settings.' }, 'keep');
        return R('NEEDS_CLARIFICATION', reply('No earlier setting yet. What do you want to convert?'), 'undo_empty');
    }
    // reset
    if (RE_RESET.test(s) && previous) {
        const def = getTool(previous.tool);
        const args = { ...previous.args };
        const onlyPages = /\b(selection|select|pages?|page)\b/.test(s) && def.params.some(p => p.kind === 'pages');
        for (const p of def.params)
            if (!onlyPages || p.kind === 'pages')
                args[p.name] = p.default;
        const plan = sanitizePlan({ tool: def.id, args }, files);
        return R('RESOLVED', { kind: 'plan', source: 'rules', plan, note: onlyPages ? 'Page selection reset to all pages.' : 'Settings reset to default.' }, 'reset');
    }
    // orientation: "landscape karo", "1 ko landscape", "pehli photo aadi", "1 landscape 2 portrait",
    // "1,2 landscape baki portrait", "landscape for page 2" -> Images to PDF, whole PDF or chosen pages
    const imgFiles = files.filter(isImageFile);
    const po = imgFiles.length && !files.some(isPdfFile) ? readPageOrientations(s, imgFiles.length) : null;
    if (po) {
        const prevArgs = previous?.tool === 'images_to_pdf' ? previous.args : null;
        const args = { ...DEFAULT_IMG_ARGS, turns: '', ...(prevArgs || {}) };
        if (/\b(fit|same size|original|image size|photo size)\b/.test(s))
            args.pageSize = 'fit';
        // orientation only applies to A4 pages
        if (args.pageSize !== 'a4')
            args.pageSize = 'a4';
        const n = imgFiles.length;
        const map = new Map((args.turns ? String(args.turns).split(',') : []).map((t) => [Number(t.split(':')[0]), t.split(':')[1]]));
        const base = po.global ?? po.rest;
        if (po.global)
            map.clear();
        if (base)
            args.orientation = base;
        for (const [pg, o] of po.pages) {
            if (o === 'auto')
                map.delete(pg);
            else
                map.set(pg, o === 'landscape' ? 'L' : 'P');
        }
        // a turn equal to the base orientation is not a turn
        for (const [pg, v] of [...map])
            if (pg > n || (args.orientation !== 'auto' && (v === 'L') === (args.orientation === 'landscape')))
                map.delete(pg);
        // every page set the same way -> whole PDF
        const vals = [...map.values()];
        if (map.size === n && n > 0 && vals.every(v => v === vals[0])) {
            args.orientation = vals[0] === 'L' ? 'landscape' : 'portrait';
            map.clear();
        }
        args.turns = [...map.entries()].sort((x, y) => x[0] - y[0]).map(([k, v]) => `${k}:${v}`).join(',');
        const word = (o) => (o === 'auto' ? 'auto (each page follows its photo)' : o);
        let note;
        if (!map.size)
            note = `All pages will be ${word(args.orientation)}.`;
        else {
            const byO = {};
            for (const [k, v] of [...map.entries()].sort((x, y) => x[0] - y[0]))
                (byO[v] ||= []).push(k);
            const parts = Object.entries(byO).map(([v, ks]) => `Page ${ks.join(', ')} will be ${v === 'L' ? 'landscape' : 'portrait'}`);
            note = `${parts.join('. ')}. Other pages stay ${args.orientation}.`;
        }
        if (!po.global && !po.rest && po.pages.size && [...po.pages.values()].every(o => o === 'auto'))
            note = `Page ${[...po.pages.keys()].join(', ')} will be ${args.orientation}, like the rest.`;
        if (po.outOfRange.length)
            note += ` Only ${n} photo${n === 1 ? '' : 's'}, so page ${po.outOfRange.join(', ')} skipped.`;
        if (!po.global && !po.rest && !po.pages.size) {
            return R('NEEDS_CLARIFICATION', reply(`Only ${n} photo${n === 1 ? '' : 's'}. Pick a page from 1 to ${n}.`), 'orientation_out_of_range');
        }
        if (/\b(hatao|hata do|hata|remove|delete|nikalo|nikal do|skip)\b/.test(s))
            note += ' To skip a photo, tap × on it.';
        const plan = sanitizePlan({ tool: 'images_to_pdf', args }, files);
        return R('RESOLVED', { kind: 'plan', source: 'rules', plan, note }, 'orientation');
    }
    // custom photo order: "photo 3 ko pehle", "2 aur 3 swap", "order 3 1 2", "3 ko last me"
    if (imgFiles.length > 1 && !files.some(isPdfFile)) {
        const prevArgs = previous?.tool === 'images_to_pdf' ? previous.args : null;
        const seq = readSequence(s, imgFiles.length, prevArgs?.sequence || '');
        if (seq !== undefined) {
            const args = { ...DEFAULT_IMG_ARGS, turns: '', ...(prevArgs || {}), order: 'as_uploaded', sequence: seq };
            const ps = readPageSize(s);
            if (ps)
                args.pageSize = ps;
            const plan = sanitizePlan({ tool: 'images_to_pdf', args }, files);
            const order = plan.args.sequence || Array.from({ length: imgFiles.length }, (_, i) => i + 1).join(',');
            return R('RESOLVED', { kind: 'plan', source: 'rules', plan, note: `New photo order: ${order.replace(/,/g, ', ')}.` }, 'sequence');
        }
    }
    // Merge PDF file order: "pdf 2 ko pehle", "dusri pdf last me", "order 3 1 2"
    const pdfFiles = files.filter(isPdfFile);
    if (pdfFiles.length > 1 && !imgFiles.length && (previous?.tool === 'merge_pdf' || toolScore(getTool('merge_pdf'), s) > 0)) {
        const prevArgs = previous?.tool === 'merge_pdf' ? previous.args : null;
        const seq = readSequence(s, pdfFiles.length, prevArgs?.sequence || '');
        if (seq !== undefined) {
            const plan = sanitizePlan({ tool: 'merge_pdf', args: { ...(prevArgs || {}), order: 'as_uploaded', sequence: seq } }, files);
            const order = plan.args.sequence || Array.from({ length: pdfFiles.length }, (_, i) => i + 1).join(',');
            return R('RESOLVED', { kind: 'plan', source: 'rules', plan, note: `New PDF order: ${order.replace(/,/g, ', ')}.` }, 'sequence');
        }
    }
    // rotating is not a tool yet, but a page can be turned landscape / portrait
    if (imgFiles.length && !files.some(isPdfFile) && /\b(rotate|rotation|ghumao|ghuma do|ghuma|ghumana|palto|palat do|ulta karo page|flip)\b/.test(s)) {
        return R('NEEDS_CLARIFICATION', reply('Rotate is coming soon. Try "page 2 landscape" or "page 2 portrait".'), 'rotate_images');
    }
    // photos can't be picked or dropped by number here: say how, locally (no AI)
    if (imgFiles.length && !files.some(isPdfFile) && /\d|\b(first|second|third|last|pehli|dusri|teesri)\b/.test(s)
        && /\b(hatao|hata do|hata|remove|delete|nikalo|nikal do|skip|chhod|chhodo|chhod ke|except|bina|sirf|only|bas|keval)\b/.test(s)
        && !/\b(reverse|ulta|order|a4|fit|size|jpe?g|png)\b/.test(s) && !RE_PDF_ONLY_WORDS.test(s)) {
        return R('NEEDS_CLARIFICATION', reply('To skip a photo, tap × on it. Then say "make PDF".'), 'image_select');
    }
    // correction: "1 nhi 2 hata do", "1 nahi balki 2", "3 ki jagah 4" -> redo the last change with the new pages
    const fix = readCorrection(s);
    if (fix && (state.plan || state.instructions.length)) {
        const lastText = state.instructions.length ? normaliseText(state.instructions[state.instructions.length - 1]) : '';
        const redo = fix.rest ? `${fix.to} ${fix.rest}` : lastText ? replaceNumbers(lastText, fix.from, fix.to) : fix.to;
        const lastChanged = state.previousPlans.length > 0 && replaceNumbers(lastText, fix.from, '#') !== `# ${lastText}`; // last turn was about those pages
        const base = lastChanged
            ? { ...state, plan: state.previousPlans[state.previousPlans.length - 1], previousPlans: state.previousPlans.slice(0, -1) }
            : state;
        if (redo !== s) {
            const out = resolveLocal(redo, files, base);
            if (out.result.kind === 'plan') {
                out.result = { ...out.result, note: out.result.note || `Got it: page ${fix.to} instead of ${fix.from}.` };
                return { ...out, reason: `correction:${out.reason}` };
            }
        }
    }
    const scores = new Map(tools.map(t => [t.id, toolScore(t, s)]));
    // If user asks to compress "video" / "audio" / "image", don't route to compress_pdf.
    if (/\b(video|mp4|mp3|audio|word|docx?|excel|xlsx?|zip)\b/.test(s))
        scores.set('compress_pdf', 0);
    // Disambiguate unlock vs protect (e.g. "password hatao" / "remove password" must never pick protect_pdf).
    if ((scores.get('unlock_pdf') || 0) > 0)
        scores.set('protect_pdf', 0);
    if (/\b(video|mp4|mp3|audio|word|docx?|excel|xlsx?|zip)\b/.test(s)) {
        scores.set('protect_pdf', 0);
        scores.set('unlock_pdf', 0);
    }
    const anyToolWord = tools.some(t => t.synonyms.test(s)) || [...scores.values()].some(v => v > 0);
    const pageReq = extractPageRequest(text, files.find(isPdfFile)?.pages);
    const anySetting = tools.some(t => t.params.some(p => p.kind === 'enum' && p.read?.(s)));
    const go = RE_GO.test(s) || !s;
    const unsupported = RE_UNSUPPORTED.test(s);
    const signals = anyToolWord || !!pageReq || anySetting || go;
    // "page size" with no value: ask locally (photos), or explain (PDF to Image keeps page size)
    const onlyImgs = imgFiles.length > 0 && !files.some(isPdfFile);
    if (RE_SIZE_ONLY.test(s) && !pageReq && !(scores.get('compress_pdf') || 0)) {
        if (onlyImgs && !readPageSize(s) && !readOrientation(s) && !readOrder(s))
            return R('NEEDS_CLARIFICATION', reply('Page size: say "A4" or "same as image".'), 'ask_page_size');
        if (!imgFiles.length && files.some(isPdfFile) && !getTool('pdf_to_image')?.params.some(p => p.kind === 'enum' && p.read?.(s))) {
            return R('RESOLVED', reply('PDF to Image keeps each page\'s own size. You can pick JPG or PNG and the quality.'), 'pdf_page_size');
        }
    }
    // Word / Excel / PPT -> PDF (the other direction) is not a tool yet
    if (/\b(word|docx?|excel|exel|xlsx?|ppt|pptx|powerpoint)\s*(?:file\s*)?(?:2|to|->|→|se|ko)\s*(?:an?\s+)?pdf\b/.test(s)) {
        return R('RESOLVED', reply('Word, Excel or PPT to PDF is coming soon. I can convert a PDF to Word, Excel or PowerPoint.', true), 'office_to_pdf');
    }
    const relevant = files.length ? tools.filter(t => files.some(t.accepts)) : tools;
    const relevantScore = Math.max(0, ...relevant.map(t => scores.get(t.id) || 0));
    if (unsupported && relevantScore === 0 && !pageReq && !anySetting) {
        const names = joinNames(tools.filter(t => t.status !== 'coming_soon').map(t => t.name));
        if (files.length && files.every(isImageFile) && !files.some(isPdfFile) && /\b(compress|shrink|size kam|reduce size)\b/.test(s) && !/\b(video|mp4|mp3|audio|word|excel|zip)\b/.test(s)) {
            return R('RESOLVED', reply(getTool('compress_pdf')?.messages.wrongInput || `That tool is coming soon. Right now I can do ${names}.`, true), 'unsupported_tool');
        }
        return R('RESOLVED', reply(`That tool is coming soon. Right now I can do ${names}.`, true), 'unsupported_tool');
    }
    // too little of the message was understood -> not safe to act
    if (!signals || (s.split(' ').length >= 3 && understoodShare(s) < 0.67)) {
        return R('UNRESOLVED', reply('Sorry, I did not get that. Try "PDF to JPG" or "photos to PDF".', true), 'not_understood');
    }
    if (!files.length) {
        const want = [...scores.entries()].sort((a, b) => b[1] - a[1])[0];
        const def = want && want[1] > 0 ? getTool(want[0]) : previous ? getTool(previous.tool) : undefined;
        return R('NEEDS_CLARIFICATION', reply(`Please attach ${def ? def.inputLabel : 'a PDF or photos'} with + first.`), 'no_files');
    }
    // the request clearly wants a tool these files can't feed -> explain the mix-up (no AI needed)
    const mismatch = fileMismatch(s, files, pageReq, scores);
    if (mismatch)
        return R('NEEDS_CLARIFICATION', reply(mismatch.message, true), mismatch.reason);
    // which tools can run on these files?
    // a tool needing more files than attached (Merge PDF with 1 PDF) only counts when asked for by name
    const candidates = tools.filter(t => files.some(t.accepts) && (files.filter(t.accepts).length >= t.input.min || (scores.get(t.id) || 0) > 0));
    let def;
    if (candidates.length === 1) {
        def = candidates[0];
    }
    else {
        const ranked = candidates.map(t => ({ t, n: scores.get(t.id) || 0 })).sort((a, b) => b.n - a.n);
        const hasQualityWord = /\b(quality|qulity|qualty|hd)\b/.test(s);
        const hasPdfImgSetting = !!(getTool('pdf_to_image')?.params.some(p => p.kind === 'enum' && p.read?.(s)));
        const hasCompressSetting = !!(getTool('compress_pdf')?.params.some(p => p.kind === 'enum' && p.read?.(s)));
        if (ranked[0].n > ranked[1].n) {
            def = ranked[0].t;
        }
        else if (previous && candidates.some(t => t.id === previous.tool)) {
            if (previous.tool === 'compress_pdf' && hasQualityWord && !hasCompressSetting)
                def = getTool('pdf_to_image');
            else if (previous.tool === 'compress_pdf' && pageReq && ranked[0].n === 0) {
                return R('NEEDS_CLARIFICATION', reply('Compress PDF works on the whole PDF. To extract one page as an image, say "page 2 as JPG".', true), 'compress_no_pages');
            }
            else
                def = getTool(previous.tool);
        }
        else if (pageReq || (hasQualityWord && !/\bsize\b/.test(s)) || hasPdfImgSetting) {
            def = getTool('pdf_to_image');
        }
        else {
            // still tied: the tool whose words appear ("3 images" -> PDF to Image), else PDF to Image for a PDF as before
            const tied = ranked.filter(r => r.n === ranked[0].n).map(r => r.t);
            def = tied.find(t => t.synonyms.test(s)) || (ranked[0].n === 0 && tied.some(t => t.id === 'pdf_to_image') && !tied.some(t => t.id === 'images_to_pdf') ? getTool('pdf_to_image') : undefined);
        }
    }
    if (!def)
        return R('NEEDS_CLARIFICATION', reply('Which tool do you want? Pick one below.', true), 'ambiguous_tool');
    // Compress works on the whole PDF: a page number means the user wants something else ("chhota page 2")
    if (def.id === 'compress_pdf' && pageReq && pageReq.pages !== 'all' && !(previous?.tool === 'compress_pdf' && /\b(all|sab|sabhi|pura|poora)\b/.test(s))) {
        return R('NEEDS_CLARIFICATION', reply('Compress PDF works on the whole PDF. To keep only some pages, say "page 2 ki pdf" (Split PDF), then compress it.', true), 'compress_no_pages');
    }
    // a tool that needs more files than attached (Merge PDF with one PDF)
    const fed = files.filter(def.accepts).length;
    if (fed < def.input.min) {
        return R('NEEDS_CLARIFICATION', reply(`${def.name} needs ${def.inputLabel}. You added ${fed}. Attach more with +.`), 'need_more_files');
    }
    // single-file tool with several matching files and no reference -> ask
    if (def.input.single) {
        const matching = files.filter(def.accepts);
        const ref = readFileReference(text, s, files, def);
        const prevOk = previous?.tool === def.id && files[Number(previous.args.fileIndex)] && def.accepts(files[Number(previous.args.fileIndex)]);
        if (matching.length > 1 && ref === undefined && !prevOk) {
            return R('NEEDS_CLARIFICATION', reply(`Which PDF? Say "file 1" to "file ${matching.length}".`), 'which_file');
        }
    }
    const { result } = mergeTool(def, text, files, previous);
    // landscape / portrait only exists for Images to PDF
    if (result.kind === 'plan' && def.id === 'pdf_to_image' && readOrientation(s)) {
        result.note = [result.note, 'Landscape and portrait are only for photos to PDF.'].filter(Boolean).join(' ');
    }
    return R(result.kind === 'plan' ? 'RESOLVED' : 'NEEDS_CLARIFICATION', result, result.kind === 'plan' ? `tool:${def.id}` : 'invalid_params');
}
const CMD_FILLER = new Set(['karo', 'kro', 'kar', 'kardo', 'krdo', 'kare', 'karen', 'karein', 'kijiye', 'do', 'de', 'dedo', 'dijiye', 'please', 'pls', 'plz', 'ji', 'bhai', 'yaar', 'yr', 'sir', 'ab', 'abhi', 'jaldi', 'fast', 'now', 'it', 'this', 'isko', 'ise', 'iske', 'to', 'the', 'hai', 'h', 'he', 'na', 'bas', 'just', 'ek', 'dum', 'ekdum', 'sab', 'theek', 'thik', 'thick', 'hai', 'chal', 'let', 's', 'lets', 'its', 'and', 'aur', 'phir', 'fir', 'then', 'with', 'ye', 'yeh', 'wo', 'woh', 'me', 'mein', 'it', 'conversion', 'process', 'kaam', 'shuru', 'chalu', 'bana', 'banao', 'banado', 'bnao', 'bnado', 'button', 'click', 'dabao', 'press']);
const CMD_CONFIRM = /^(start|strat|satrt|stat|go|ok|okk+|okay|okey|k|haan|haa+|han|ha|hn|hmm+|yes|yess+|yeah|yep|ya|yup|y|sure|done|confirm|proceed|chalo|chlo|run|ready|convert|shuru|chalu|banao|banado|bnao|bnado|kardo|krdo|karo|kro|process|theek|thik|perfect|sahi|right|correct|bilkul|zaroor|jarur)$/;
const CMD_CANCEL = /^(cancel|cancle|stop|ruko|ruk|rukho|rehne|rahne|rhne|chhodo|chodo|chhod|chod|abort|nahi|nhi|nahin|no|nope|mat|band|hatao|nako|skip)$/;
const CMD_EDIT = /^(change|chnage|badlo|badal|badlna|badalna|edit|modify|setting|settings|options?|customi[sz]e)$/;
/**
 * "start", "ha karo start", "ok kar do", "cancel", "rehne do", "change karo"...
 * Returns a command only when the message carries nothing else (no pages, tool or setting words).
 */
export function readCommand(text) {
    const s = normaliseText(text);
    const words = s.split(/[^a-z0-9]+/).filter(Boolean);
    if (!words.length || words.length > 8 || /\d/.test(s))
        return null;
    let confirm = 0, cancel = 0, edit = 0;
    for (const w of words) {
        if (CMD_CANCEL.test(w))
            cancel++;
        else if (CMD_EDIT.test(w))
            edit++;
        else if (CMD_CONFIRM.test(w))
            confirm++;
        else if (!CMD_FILLER.has(w))
            return null; // something else is being asked
    }
    if (cancel)
        return 'cancel';
    if (edit)
        return 'edit';
    return confirm ? 'confirm' : null;
}
/** Back-compat: rule-based intent with an optional previous plan. */
export function guessIntent(text, files, previous) {
    return resolveLocal(text, files, previous || null).result;
}
/** Back-compat wrappers. */
export const mergePdfPlan = (text, files, previous, ai) => mergeTool(getTool('pdf_to_image'), text, files, previous, ai).result;
export const mergeImagesPlan = (text, previous, ai) => mergeTool(getTool('images_to_pdf'), text, [], previous, ai).result;
/* ---------------- reply language ---------------- */
/** Bot replies are ALWAYS short, simple English, whatever language the user typed in. */
export const FALLBACK_REPLY = 'Sorry, I can only convert files here. Try "PDF to JPG" or "photos to PDF".';
const RE_NOT_ENGLISH = /[^\u0000-\u024f\u2000-\u206f\u20b9\u2190-\u21ff\u00d7\p{Emoji}\s]|\b(aap|apka|apki|aapka|aapki|kya|kaise|karo|kar do|kijiye|chahiye|hai|hain|nahi|nhi|sirf|bhi|mein|wala|wali|abhi|yahan|liye|kripya|dhanyavad|shukriya|theek|accha|achha|ji)\b/iu;
export function plainEnglish(raw) {
    let m = String(raw || '').replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim();
    if (!m)
        return '';
    if (RE_NOT_ENGLISH.test(m))
        return FALLBACK_REPLY;
    // at most 2 short sentences
    const parts = m.match(/[^.!?]+[.!?]?/g) || [m];
    m = parts.slice(0, 2).join(' ').replace(/\s+/g, ' ').trim();
    return m.length > 220 ? m.slice(0, 217).replace(/\s+\S*$/, '') + '...' : m;
}
/**
 * Validate a Gemini answer (fallback only). Rules win for anything they can read;
 * the AI only fills gaps. Returns a complete plan or a reply.
 */
export function validateAiAction(action, text, files, previous) {
    const def = getTool(action?.tool);
    const args = action?.args && typeof action.args === 'object' ? action.args : {};
    if (def) {
        if (!files.some(def.accepts)) {
            const other = files.length ? def.messages.wrongInput : def.messages.needInput;
            return { kind: 'reply', source: 'ai', message: other };
        }
        const prevClean = previous ? sanitizePlan(previous, files) : null;
        return { ...mergeTool(def, text, files, prevClean, args).result, source: 'ai' };
    }
    const msg = plainEnglish(String(args?.message || ''));
    if (!msg)
        return guessIntent(text, files, previous);
    return { kind: 'reply', source: 'ai', message: msg };
}
/** Code double-check of whatever plan we got (local, AI or the editor). */
export function checkPlan(plan, files) {
    const def = getTool(plan?.tool);
    const clean = sanitizePlan(plan, files);
    if (!def || !clean)
        return { kind: 'reply', source: 'rules', message: 'Pick a tool first.' };
    if (!files.some(def.accepts))
        return { kind: 'reply', source: 'rules', message: def.messages.needInput };
    if (files.filter(def.accepts).length < def.input.min)
        return { kind: 'reply', source: 'rules', message: def.messages.needInput };
    if (def.input.single) {
        const total = files[clean.args.fileIndex]?.pages;
        for (const p of def.params.filter(x => x.kind === 'pages')) {
            const raw = String(plan.args?.[p.name] ?? 'all').trim().toLowerCase();
            if (total && raw && raw !== 'all' && /\d/.test(raw) && !parsePages(raw, total).pages.length) {
                return { kind: 'reply', source: 'rules', message: `This PDF has only ${total} page${total === 1 ? '' : 's'}. Please choose a page from 1 to ${total}.` };
            }
        }
    }
    return { kind: 'plan', source: 'rules', plan: clean };
}
/** Badges for a plan card, from the registry. */
export function describePlan(plan) {
    const def = getTool(plan.tool);
    if (!def)
        return [String(plan.tool)];
    const a = plan.args;
    if (plan.tool === 'edit_pdf') {
        // only the badges that matter for the chosen action
        const act = String(a.action);
        const pages = String(a.pages ?? 'all');
        const parts = [def.name, def.params[0].label(act)];
        if (act === 'rotate')
            parts.push(def.params[1].label(String(a.angle)), pages === 'all' ? 'All pages' : `Pages ${pages}`);
        if (act === 'delete')
            parts.push(`Keep ${pages}`);
        return parts;
    }
    return [def.name, ...def.params.map(p => p.label(String(a[p.name] ?? p.default))).filter(Boolean)];
}
export { isImageFile, isPdfFile };
