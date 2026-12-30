/**
 * Shared, dependency-free core of the /tools AI helper. Used by BOTH the
 * browser (rule engine + follow-up merge) and the server (validating and
 * merging Gemini's answer). Keep it free of Node and DOM APIs.
 *
 * Follow-up model: every turn produces a COMPLETE plan by merging
 *   previous plan  +  what this message explicitly asks to change.
 * Settings the message does not mention are carried over unchanged.
 * Page selections are merged with a mode:
 *   replace  "only page 7 and 8", "sirf 7 aur 8", "page 5"      -> exactly these
 *   add      "page 5 bhi", "also page 5", "add 9"               -> previous + these
 *   remove   "page 3 hatao", "except 3", "3 ko chhod ke"        -> previous - these
 */

export type ToolId = 'pdf_to_image' | 'images_to_pdf';
export interface PdfToImageArgs { format: 'jpeg' | 'png'; quality: 'normal' | 'high'; pages: string; fileIndex: number }
export interface ImagesToPdfArgs { pageSize: 'a4' | 'fit'; order: 'as_uploaded' | 'reverse' | 'by_name' }
export type ToolPlan =
  | { tool: 'pdf_to_image'; args: PdfToImageArgs }
  | { tool: 'images_to_pdf'; args: ImagesToPdfArgs };
export type IntentResult =
  | { kind: 'plan'; plan: ToolPlan; source: 'ai' | 'rules'; note?: string }
  | { kind: 'reply'; message: string; source: 'ai' | 'rules'; offerButtons?: boolean };
export interface FileInfo { name: string; type: string; size: number; pages?: number }
export type PagesMode = 'replace' | 'add' | 'remove';

export const isPdfFile = (f: { name: string; type: string }) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
export const isImageFile = (f: { name: string; type: string }) =>
  (f.type || '').startsWith('image/') || /\.(jpe?g|png|webp|gif|heic|heif|bmp)$/i.test(f.name);

export const DEFAULT_PDF_ARGS: Omit<PdfToImageArgs, 'fileIndex'> = { format: 'jpeg', quality: 'high', pages: 'all' };
export const DEFAULT_IMG_ARGS: ImagesToPdfArgs = { pageSize: 'a4', order: 'as_uploaded' };

/* ---------------- text normalisation (English / Hinglish / Hindi) ---------------- */

const NUM_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20,
  ek: 1, do: 2, teen: 3, tin: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, che: 6, saat: 7, sat: 7, aath: 8, nau: 9, das: 10,
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  pehla: 1, pahla: 1, pehle: 1, pahle: 1, dusra: 2, doosra: 2, dusre: 2, teesra: 3, tisra: 3, teesre: 3, chautha: 4, chauthe: 4, paanchva: 5,
};
const DEV_DIGITS: Record<string, string> = { '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9' };

/** Lowercase, Hindi digits -> 0-9, Hindi words -> latin keywords, ordinals/number words -> digits. */
export function normaliseText(t: string): string {
  let s = (t || '').toLowerCase().replace(/[०-९]/g, d => DEV_DIGITS[d]);
  const dev: [RegExp, string][] = [
    [/पेज|पृष्ठ|पन्ना|पन्ने/g, ' page '], [/फोटो|फ़ोटो|तस्वीर|चित्र|इमेज|छवि/g, ' photo '], [/पीडीएफ/g, ' pdf '],
    [/उल्टा|उल्टे|उलटा/g, ' reverse '], [/सिर्फ|सिर्फ़|केवल|बस/g, ' only '], [/भी/g, ' bhi '], [/और/g, ' and '], [/से/g, ' se '], [/तक/g, ' tak '],
    [/हटाओ|हटा दो|हटाना|निकालो|निकाल दो/g, ' hatao '], [/छोड़कर|छोड़ कर|छोडकर|के अलावा|के सिवा|सिवाय|बिना/g, ' except '],
    [/नहीं|नही/g, ' nahi '], [/मत/g, ' mat '], [/जोड़ो|जोड़ दो|जोडो/g, ' add '],
    [/सभी|सारे|सब|पूरा|पूरी/g, ' all '], [/आखिरी|अंतिम|लास्ट/g, ' last '], [/पहला|पहले|पहली/g, ' first '], [/दूसरा|दूसरे|दूसरी/g, ' second '], [/तीसरा|तीसरे|तीसरी/g, ' third '],
    [/बनाओ|बना दो|बनाना|बदलो|कन्वर्ट/g, ' bana '], [/में|मे /g, ' me '],
  ];
  for (const [re, rep] of dev) s = s.replace(re, rep);
  s = s.replace(/\b(\d+)(st|nd|rd|th)\b/g, '$1');
  s = s.replace(/\b(1|one|ek)\s*(?:se|to)\s*/g, '1 to ');
  const ORD = 'first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|pehla|pahla|pehle|pahle|dusra|doosra|dusre|teesra|tisra|teesre|chautha|chauthe|paanchva';
  s = s.replace(new RegExp(`\\b(${ORD})\\b(?=\\s*(?:and|aur|,|or|&|pages?|pg|panna))`, 'g'), w => String(NUM_WORDS[w]));
  // number words only when next to page/pages, to avoid "do" (= give) etc.
  s = s.replace(/\b([a-z]+)\s+(pages?|pg|panna|panne)\b/g, (m, w, pg) => (w in NUM_WORDS ? `${NUM_WORDS[w]} ${pg}` : m));
  s = s.replace(/\b(pages?|pg|panna)\s+(?:no\.?|number|num|#)?\s*([a-z]+)\b/g, (m, pg, w) => (w in NUM_WORDS && w !== 'do' ? `${pg} ${NUM_WORDS[w]}` : m));
  return s.replace(/\s+/g, ' ').trim();
}

/* ---------------- page sets ---------------- */

const MAX_EXPAND = 5000;

/** Parse "1-3,5" into sorted unique page numbers. Reversed ranges are fixed; 0 and junk dropped. */
export function parsePages(spec: string, total?: number): { pages: number[]; outOfRange: number[] } {
  const s = String(spec ?? '').trim().toLowerCase().replace(/\s+/g, '').replace(/[–—]/g, '-');
  if (!s || s === 'all') {
    return { pages: total ? Array.from({ length: total }, (_, i) => i + 1) : [], outOfRange: [] };
  }
  const set = new Set<number>();
  const bad = new Set<number>();
  for (const part of s.split(',')) {
    const m = part.match(/^(\d+)(?:-(\d+))?$/);
    if (!m) continue;
    let a = Number(m[1]);
    let b = m[2] ? Number(m[2]) : a;
    if (a > b) [a, b] = [b, a];
    a = Math.max(1, a);
    if (b - a > MAX_EXPAND) b = a + MAX_EXPAND;
    for (let i = a; i <= b; i++) {
      if (total && i > total) { bad.add(i); if (bad.size > 50) break; continue; }
      set.add(i);
    }
  }
  return { pages: [...set].sort((x, y) => x - y), outOfRange: [...bad].sort((x, y) => x - y) };
}

/** [1,2,3,5,7,8] -> "1-3,5,7-8"; every page of the PDF -> "all". */
export function formatPages(pages: number[], total?: number): string {
  const list = [...new Set(pages.filter(n => Number.isInteger(n) && n >= 1))].sort((a, b) => a - b);
  if (!list.length) return 'all';
  if (total && list.length === total && list[0] === 1 && list[list.length - 1] === total) return 'all';
  const out: string[] = [];
  let start = list[0], prev = list[0];
  for (let i = 1; i <= list.length; i++) {
    const n = list[i];
    if (n === prev + 1) { prev = n; continue; }
    out.push(start === prev ? String(start) : `${start}-${prev}`);
    start = prev = n;
  }
  return out.join(',');
}

/** Clean any page spec (from AI, context or the editor) into canonical form. */
export function normalisePages(raw: unknown, total?: number): string {
  const s = String(raw ?? 'all').trim().toLowerCase();
  if (!s || ['all', 'sab', 'sabhi', 'every', 'full'].includes(s)) return 'all';
  const { pages } = parsePages(s, total);
  return formatPages(pages, total);
}

function collectPages(text: string): number[] {
  const out: number[] = [];
  const re = /(\d+)\s*(?:-|–|—|to|se|till|until|tak)\s*(\d+)|(\d+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m[1] && m[2]) {
      let a = Number(m[1]), b = Number(m[2]);
      if (a > b) [a, b] = [b, a];
      for (let i = a; i <= Math.min(b, a + MAX_EXPAND); i++) out.push(i);
    } else if (m[3]) out.push(Number(m[3]));
  }
  return out;
}

const PG = '(?:pages?|pg|panna|panne)';
const RE_ALL = /\b(all|every|sab|sabhi|saare|sare|poora|pura|puri|full|whole|entire)\b/;
const RE_ADD = /\b(bhi|also|add|plus|include|including|saath|sath|aur bhi|as well|extra|additionally|jodo|jod do)\b/;
const RE_REMOVE = /\b(hatao|hata do|hatado|hata|remove|delete|except|excluding|exclude|without|minus|chhod|chhodo|chhod ke|chhodkar|chod|chodo|chodkar|nikalo|nikal do|alawa|siwa|siva|bina|skip|mat)\b/;
const RE_REPLACE = /\b(only|sirf|sirif|keval|kewal|bas|just|instead|change to|badle|ke jagah|ki jagah)\b/;

export interface PageRequest { pages: number[] | 'all'; mode: PagesMode; outOfRange: number[] }

/**
 * What this message says about pages, or null when it says nothing.
 * total = page count of the PDF when known (needed for last/odd/even/"to end").
 */
export function extractPageRequest(t: string, total?: number): PageRequest | null {
  const s = normaliseText(t)
    // settings words never count as page words ("full quality" is not "all pages")
    .replace(/\b(full quality|full size|full page|high quality|same size)\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
  const hasPageWord = new RegExp(`\\b${PG}\\b`).test(s);
  // a negation that belongs to a format/quality/order word ("png nahi", "not jpg") is not about pages
  const forMode = s.replace(/\b(?:not|no|na|mat)\s+(?:png|jpe?g|a4|fit|hd|high|normal|reverse|ulta)\b|\b(?:png|jpe?g|a4|fit|hd|high|normal|reverse|ulta|quality)\s+(?:nahi|nhi|nahin|not|mat|na|no|nai)\b/g, ' ');
  const mode: PagesMode = (RE_REMOVE.test(forMode) || (!RE_REPLACE.test(forMode) && /\b(nahi|nhi|nahin|not)\b/.test(forMode) && /\d/.test(forMode))) ? 'remove'
    : (RE_ADD.test(forMode) || /^(and|aur|plus)\b/.test(forMode)) && !RE_REPLACE.test(forMode) ? 'add' : 'replace';
  const finish = (nums: number[]): PageRequest | null => {
    const set = [...new Set(nums.filter(n => n >= 1))].sort((a, b) => a - b);
    if (!set.length) return null;
    const outOfRange = total ? set.filter(n => n > total) : [];
    return { pages: total ? set.filter(n => n <= total) : set, mode, outOfRange };
  };
  const range = (a: number, b: number) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i);

  const odd = /\bodd\b|\bvishum\b|\bvisham\b/.test(s), even = /\beven\b|\bsam\b/.test(s) && hasPageWord;
  if ((odd || even) && total) {
    return finish(range(1, total).filter(i => (odd && i % 2 === 1) || (even && i % 2 === 0)));
  }
  let m = s.match(new RegExp(`\\blast\\s+(\\d+)\\s*${PG}`));
  if (m && total) { const n = Math.min(total, Number(m[1])); return finish(range(total - n + 1, total)); }
  if (new RegExp(`\\blast\\s*${PG}\\b|\\b${PG}\\s*last\\b`).test(s) && total) {
    // "last page" can be combined with numbers: "page 1 and last page"
    const extra = collectPages(s.replace(/\blast\b/g, ' '));
    return finish([...extra, total]);
  }
  m = s.match(new RegExp(`\\bfirst\\s+(\\d+)\\s*${PG}`));
  if (m) return finish(range(1, Number(m[1])));
  m = s.match(new RegExp(`\\bfrom\\s+${PG}?\\s*(\\d+)\\s*(?:to|-)\\s*(?:the\\s*)?(?:end|last)\\b|\\b(\\d+)\\s*(?:se|to)\\s*(?:end|last|aakhir|akhir)\\b`));
  if (m && total) return finish(range(Number(m[1] || m[2]), total));

  if (!hasPageWord) {
    // bare numbers count as pages only in a pure page follow-up: "sirf 7 aur 8", "5 bhi", "3 hatao"
    const bare = s.match(/^(?:(?:only|sirf|just|bas|keval|and|aur|also|plus|add|remove|hatao|except)\s+)*((?:\d+\s*(?:-|to|se|tak|,|and|aur|&|or)?\s*)+)(?:\s*(?:bhi|hatao|hata do|remove|only|chahiye|do|dedo|de do|please|pls|karo|kar do|ko chhod ke|chhod ke|chhodkar|nahi|nhi|nahin|mat|nahi chahiye|bhi chahiye|bhi do|bhi add karo))*$/);
    if (bare) return finish(collectPages(bare[1]));
    if (RE_ALL.test(s) && !/\d/.test(s) && mode === 'replace') return { pages: 'all', mode: 'replace', outOfRange: [] };
    return null;
  }
  if (RE_ALL.test(s) && !/\d/.test(s)) return { pages: 'all', mode: 'replace', outOfRange: [] };

  const before = s.match(new RegExp(`((?:\\d+\\s*(?:-|–|to|se|tak|,|and|aur|&|or)\\s*)*\\d+)\\s*(?:no\\.?\\s*)?${PG}\\b`));
  const kw = s.search(new RegExp(`\\b${PG}\\b`));
  // numbers after the first "page" word, stopping at words that start another setting
  const tail = s.slice(kw).split(/\b(?:png|jpe?g|quality|high|normal|format|hd|a4|fit|order|reverse|dpi|mb|kb)\b/)[0];
  const nums = [...(before ? collectPages(before[1]) : []), ...collectPages(tail)];
  if (!nums.length) {
    if (RE_ALL.test(s)) return { pages: 'all', mode: 'replace', outOfRange: [] };
    return null;
  }
  return finish(nums);
}

/** Merge a page request into the previous selection. */
export function applyPages(prev: string, req: PageRequest | null, total?: number): string {
  if (!req) return normalisePages(prev, total);
  if (req.pages === 'all') return 'all';
  if (req.mode === 'replace') return req.pages.length ? formatPages(req.pages, total) : normalisePages(prev, total);
  const prevSpec = normalisePages(prev, total);
  if (req.mode === 'add') {
    if (prevSpec === 'all') return 'all';
    return formatPages([...parsePages(prevSpec, total).pages, ...req.pages], total);
  }
  // remove
  if (prevSpec === 'all' && !total) return 'all'; // cannot subtract without page count
  const base = parsePages(prevSpec, total).pages;
  const left = base.filter(n => !(req.pages as number[]).includes(n));
  return left.length ? formatPages(left, total) : prevSpec; // never remove everything
}

/** Back-compat: page selection from free text alone (replace semantics). */
export function pagesFromText(t: string, total?: number): string {
  const r = extractPageRequest(t, total);
  if (!r || r.pages === 'all') return 'all';
  if (r.mode === 'remove') return applyPages('all', r, total);
  return r.pages.length ? formatPages(r.pages, total) : 'all';
}

/* ---------------- settings with conflict handling ---------------- */

const NEG_AFTER = /^\s*(?:nahi|nhi|nahin|not|mat|na|no|nai|band)\b/;
const NEG_BEFORE = /\b(?:not|no|na|mat|without|bina)\s*$/;

/** Last option the user asked FOR (negated mentions like "png nahi" are ignored). */
function pickLast<T extends string>(s: string, options: [RegExp, T][]): T | undefined {
  let best: { i: number; v: T } | undefined;
  const negated: T[] = [];
  for (const [re, v] of options) {
    const g = new RegExp(re.source, 'g');
    let m: RegExpExecArray | null;
    while ((m = g.exec(s))) {
      const after = s.slice(m.index + m[0].length, m.index + m[0].length + 12);
      const before = s.slice(Math.max(0, m.index - 10), m.index);
      if (NEG_AFTER.test(after) || NEG_BEFORE.test(before)) { negated.push(v); continue; }
      if (!best || m.index > best.i) best = { i: m.index, v };
    }
  }
  if (best) return best.v;
  // "png nahi chahiye" with two options -> the other one
  if (negated.length === 1 && options.length === 2) return options.find(([, v]) => v !== negated[0])?.[1];
  return undefined;
}

export const readFormat = (s: string) => pickLast<'jpeg' | 'png'>(s, [[/\bpng\b/, 'png'], [/\bjpe?g\b/, 'jpeg']]);
export const readQuality = (s: string) => pickLast<'normal' | 'high'>(s, [
  [/\b(normal|low|small|less|kam|chhota|chota|light|fast|medium)\b/, 'normal'],
  [/\b(high|hd|best|clear|sharp|achha|acha|badhiya|bdhiya|full quality|print)\b/, 'high'],
]);
export const readPageSize = (s: string) => pickLast<'a4' | 'fit'>(s, [
  [/\b(fit|same size|same as image|original|asli|image size|photo size|no margin|without margin|full page|full size)\b/, 'fit'],
  [/\ba4\b/, 'a4'],
]);
export const readOrder = (s: string) => pickLast<'as_uploaded' | 'reverse' | 'by_name'>(s, [
  [/\b(reverse|reversed|ulta|ulte|ulti|opposite|backwards?|last to first|piche se|peeche se)\b/, 'reverse'],
  [/\b(by name|name wise|naam se|naam ke|alphabetical|a to z|a-z|sort)\b/, 'by_name'],
  [/\b(same order|as uploaded|jaise|wahi order|original order|seedha|sidha)\b/, 'as_uploaded'],
]);

/* ---------------- plan sanitising ---------------- */

/** Turn anything (client context, AI output, editor state) into a safe plan, or null. */
export function sanitizePlan(raw: any, files: FileInfo[] = []): ToolPlan | null {
  if (!raw || typeof raw !== 'object') return null;
  const a = raw.args && typeof raw.args === 'object' ? raw.args : {};
  if (raw.tool === 'pdf_to_image') {
    let fileIndex = Number.isInteger(a.fileIndex) ? Number(a.fileIndex) : -1;
    if (files.length && (fileIndex < 0 || fileIndex >= files.length || !isPdfFile(files[fileIndex]))) fileIndex = files.findIndex(isPdfFile);
    const total = fileIndex >= 0 ? files[fileIndex]?.pages : undefined;
    return {
      tool: 'pdf_to_image',
      args: {
        format: a.format === 'png' ? 'png' : 'jpeg',
        quality: a.quality === 'normal' ? 'normal' : 'high',
        pages: normalisePages(a.pages, total),
        fileIndex: Math.max(0, fileIndex),
      },
    };
  }
  if (raw.tool === 'images_to_pdf') {
    return {
      tool: 'images_to_pdf',
      args: {
        pageSize: a.pageSize === 'fit' ? 'fit' : 'a4',
        order: a.order === 'reverse' || a.order === 'by_name' ? a.order : 'as_uploaded',
      },
    };
  }
  return null;
}

/* ---------------- intent rules ---------------- */

const RE_IMAGE_WORD = /\b(images?|img|imgs|photos?|pics?|pictures?|picture|jpe?g|png|tasveer|tasvir|chitra|snaps?|screenshots?)\b/;
const RE_TO_IMAGE = [
  /\b(to|into|in|as|me|mein|main|ko)\s+(an?\s+)?(images?|img|photos?|pics?|pictures?|jpe?g|png)\b/,
  /\b(images?|photos?|pics?|jpe?g|png)\s+(bana|banao|banado|bana do|banaiye|bnao|bna|kar|karo|kardo|kar do|chahiye|chaiye|de|do|dedo|me|mein)\b/,
  /\bpdf\s*(?:2|to|->|→)\s*(images?|jpe?g|png|photos?)\b/,
  /\b(extract|save|export|download)\b.*\b(images?|photos?|pages?)\b/,
  /\b(pdf|page|pages)\s+(ko|ka|ke)?\s*(photo|image|jpg|png)\b/,
];
const RE_TO_PDF = [
  /\b(to|into|in|as|me|mein|main|ko|ek|one|single)\s+(an?\s+|ek\s+|one\s+|single\s+)?pdf\b/,
  /\bpdf\s+(bana|banao|banado|bana do|banaiye|bnao|bna|create|make|generate|chahiye|chaiye|de|do|dedo|kar|karo|kardo)\b/,
  /\b(make|create|generate|build|prepare)\b.*\bpdf\b/,
  /\b(combine|merge|join|jod|jodo|milao|mila do|ek saath|ek sath|together)\b/,
  /\b(images?|photos?|pics?|jpe?g|png)\s*(?:2|to|->|→)\s*pdf\b/,
];
const RE_UNSUPPORTED = /\b(compress|reduce size|size kam|chhota karo|split|alag karo|word|docx?|excel|xlsx?|csv|ppt|pptx|powerpoint|zip|rar|video|mp4|mp3|audio|ocr|text nikalo|extract text|edit|rotate|ghumao|watermark|password|unlock|protect|sign|signature|crop|resize|background remove|bg remove|translate)\b/;
const RE_GREETING = /^(hi+|hello|hey|hii+|namaste|namaskar|helo|yo|good (morning|evening|afternoon))\b/;
const RE_HELP = /\b(help|madad|kya kar sakte|what can you do|kaise|how to|how do i|guide)\b/;
const score = (res: RegExp[], s: string) => res.reduce((n, re) => n + (re.test(s) ? 1 : 0), 0);

function outOfRangeNote(out: number[], total?: number): string | undefined {
  if (!out.length || !total) return undefined;
  return `This PDF has only ${total} page${total === 1 ? '' : 's'}, so page ${out.slice(0, 5).join(', ')}${out.length > 5 ? '…' : ''} was skipped.`;
}

/** Build the full pdf_to_image plan for this message on top of the previous one. */
export function mergePdfPlan(text: string, files: FileInfo[], previous: ToolPlan | null | undefined, ai?: Partial<Record<string, unknown>>): IntentResult {
  const s = normaliseText(text);
  const pdfIdx = files.findIndex(isPdfFile);
  const total = pdfIdx >= 0 ? files[pdfIdx].pages : undefined;
  const prev = previous?.tool === 'pdf_to_image' ? previous.args : undefined;
  const base = { ...DEFAULT_PDF_ARGS, ...(prev ? { format: prev.format, quality: prev.quality, pages: prev.pages } : {}) };

  let format = readFormat(s);
  let quality = readQuality(s);
  let req = extractPageRequest(text, total);

  // AI fills only what the rules could not read, and never "forgets" a setting
  // by echoing the default when the previous turn had something else.
  if (ai) {
    if (!format && (ai.format === 'png' || ai.format === 'jpeg') && (!prev || ai.format !== DEFAULT_PDF_ARGS.format)) format = ai.format;
    if (!quality && (ai.quality === 'normal' || ai.quality === 'high') && (!prev || ai.quality !== DEFAULT_PDF_ARGS.quality)) quality = ai.quality;
    if (!req && typeof ai.pages === 'string' && ai.pages.trim()) {
      const aiSpec = ai.pages.trim().toLowerCase();
      const aiMode: PagesMode = ai.pages_mode === 'add' || ai.pages_mode === 'remove' ? ai.pages_mode : 'replace';
      if (aiSpec === 'all') {
        if (!prev || RE_ALL.test(s)) req = { pages: 'all', mode: 'replace', outOfRange: [] };
      } else {
        const { pages, outOfRange } = parsePages(aiSpec, total);
        // Reject invented pages: every number must be written in the message (digits),
        // unless the message is in a script our rules cannot read.
        const written = new Set(collectPages(s));
        const nonLatin = /[^\u0000-\u024f\u0900-\u097f\s\p{P}\p{S}\d]/u.test(text);
        const ok = pages.concat(outOfRange).every(n => written.has(n)) || (nonLatin && written.size === 0) || /\b(last|odd|even|first)\b/.test(s);
        if (ok && (pages.length || outOfRange.length)) req = { pages, mode: aiMode, outOfRange };
      }
    }
  }

  if (req && req.pages !== 'all' && !req.pages.length && req.outOfRange.length) {
    return { kind: 'reply', source: 'rules', message: `This PDF has only ${total} page${total === 1 ? '' : 's'}. Please choose a page from 1 to ${total}.` };
  }
  const pages = applyPages(base.pages, req, total);
  const note = req ? outOfRangeNote(req.outOfRange, total) : undefined;
  return {
    kind: 'plan', source: 'rules', note,
    plan: { tool: 'pdf_to_image', args: { format: format || base.format, quality: quality || base.quality, pages, fileIndex: Math.max(0, pdfIdx) } },
  };
}

export function mergeImagesPlan(text: string, previous: ToolPlan | null | undefined, ai?: Partial<Record<string, unknown>>): IntentResult {
  const s = normaliseText(text);
  const prev = previous?.tool === 'images_to_pdf' ? previous.args : undefined;
  const base = prev || DEFAULT_IMG_ARGS;
  let pageSize = readPageSize(s);
  let order = readOrder(s);
  if (ai) {
    if (!pageSize && (ai.pageSize === 'a4' || ai.pageSize === 'fit') && (!prev || ai.pageSize !== DEFAULT_IMG_ARGS.pageSize)) pageSize = ai.pageSize;
    if (!order && (ai.order === 'reverse' || ai.order === 'by_name' || ai.order === 'as_uploaded') && (!prev || ai.order !== DEFAULT_IMG_ARGS.order)) order = ai.order;
  }
  return { kind: 'plan', source: 'rules', plan: { tool: 'images_to_pdf', args: { pageSize: pageSize || base.pageSize, order: order || base.order } } };
}

/** Rule-based intent (no AI). Also applies follow-ups on top of `previous`. */
export function guessIntent(text: string, files: FileInfo[], previous?: ToolPlan | null): IntentResult {
  const s = normaliseText(text);
  const pdfIdx = files.findIndex(isPdfFile);
  const imgs = files.filter(isImageFile);
  const unsupportedFiles = files.filter(f => !isPdfFile(f) && !isImageFile(f));
  const toImage = score(RE_TO_IMAGE, s) + (RE_IMAGE_WORD.test(s) && !/\bpdf\b/.test(s) ? 0.5 : 0);
  const toPdf = score(RE_TO_PDF, s);

  if (!files.length) {
    if (RE_GREETING.test(s) || RE_HELP.test(s) || !s) {
      return { kind: 'reply', source: 'rules', message: 'Hi! I can convert a PDF to images (JPG/PNG) and combine photos into one PDF. Attach a file with + and tell me what you need.' };
    }
    const what = toPdf > toImage ? 'photos' : toImage > toPdf ? 'a PDF' : previous?.tool === 'images_to_pdf' ? 'photos' : 'a PDF or photos';
    return { kind: 'reply', source: 'rules', message: `Please attach ${what} with + first, then send your message again.` };
  }
  if (unsupportedFiles.length === files.length) {
    return { kind: 'reply', source: 'rules', message: `${unsupportedFiles[0].name}: a tool for this file type is coming soon. Right now PDF and photos (JPG, PNG, WebP, GIF, HEIC) are supported.` };
  }
  if (RE_UNSUPPORTED.test(s) && toImage === 0 && toPdf === 0 && !extractPageRequest(text, files[pdfIdx]?.pages)) {
    return { kind: 'reply', source: 'rules', offerButtons: true, message: 'That tool is coming soon. Right now I can do PDF to Image and Images to PDF.' };
  }

  let tool: ToolId | null = null;
  const hasPdf = pdfIdx >= 0, hasImg = imgs.length > 0;
  if (hasPdf && !hasImg) tool = toPdf > toImage && toImage === 0 && /\b(combine|merge|join)\b/.test(s) ? null : 'pdf_to_image';
  else if (hasImg && !hasPdf) tool = 'images_to_pdf';
  else if (hasPdf && hasImg) tool = toImage > toPdf ? 'pdf_to_image' : toPdf > toImage ? 'images_to_pdf' : previous?.tool || null;

  if (!tool) {
    if (hasPdf && /\b(combine|merge|join)\b/.test(s)) return { kind: 'reply', source: 'rules', offerButtons: true, message: 'Merging PDFs is coming soon. Right now I can turn a PDF into images.' };
    return { kind: 'reply', source: 'rules', offerButtons: true, message: 'Which tool do you want? Pick one below.' };
  }
  return tool === 'pdf_to_image' ? mergePdfPlan(text, files, previous) : mergeImagesPlan(text, previous);
}

/**
 * Validate an AI answer against the files, the message and the previous plan.
 * Deterministic rules win over the AI for anything they can read; the AI only
 * fills gaps. Returns a complete plan or a reply.
 */
export function validateAiAction(
  action: { tool?: unknown; args?: any } | null | undefined,
  text: string,
  files: FileInfo[],
  previous?: ToolPlan | null,
): IntentResult {
  const pdfs = files.filter(isPdfFile);
  const imgs = files.filter(isImageFile);
  const tool = action?.tool;
  const args = (action?.args && typeof action.args === 'object') ? action.args : {};
  if (tool === 'pdf_to_image') {
    if (!pdfs.length) {
      return { kind: 'reply', source: 'ai', message: imgs.length ? 'These are photos, not a PDF. To combine them into a PDF, type "make PDF".' : 'First attach a PDF file with +.' };
    }
    const r = mergePdfPlan(text, files, previous, args);
    return { ...r, source: 'ai' } as IntentResult;
  }
  if (tool === 'images_to_pdf') {
    if (!imgs.length) {
      return { kind: 'reply', source: 'ai', message: pdfs.length ? 'This is a PDF, not a photo. To turn it into images, type "convert to images".' : 'First attach photos with +.' };
    }
    return { ...mergeImagesPlan(text, previous, args), source: 'ai' } as IntentResult;
  }
  const msg = String(args?.message || '').replace(/\s+/g, ' ').trim().slice(0, 400);
  if (!msg) return guessIntent(text, files, previous);
  return { kind: 'reply', source: 'ai', message: msg };
}

/** Code double-check of whatever plan we got (AI, rules or the editor). */
export function checkPlan(plan: ToolPlan, files: FileInfo[]): IntentResult {
  const clean = sanitizePlan(plan, files);
  if (!clean) return { kind: 'reply', source: 'rules', message: 'Pick a tool first.' };
  if (clean.tool === 'pdf_to_image') {
    if (!files.some(isPdfFile)) return { kind: 'reply', source: 'rules', message: 'PDF to Image needs a PDF file. Attach one with +.' };
    const total = files[clean.args.fileIndex]?.pages;
    const raw = String((plan as any).args?.pages ?? 'all').trim().toLowerCase();
    if (total && raw && raw !== 'all' && /\d/.test(raw) && !parsePages(raw, total).pages.length) {
      return { kind: 'reply', source: 'rules', message: `This PDF has only ${total} page${total === 1 ? '' : 's'}. Please choose a page from 1 to ${total}.` };
    }
    return { kind: 'plan', source: 'rules', plan: clean };
  }
  if (!files.some(isImageFile)) return { kind: 'reply', source: 'rules', message: 'Images to PDF needs photos. Attach them with +.' };
  return { kind: 'plan', source: 'rules', plan: clean };
}
