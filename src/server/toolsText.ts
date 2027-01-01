/**
 * Text + page-selection helpers of the /tools local engine. Shared, dependency-free core of the /tools AI helper. Used by BOTH the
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

export type ToolId = 'pdf_to_image' | 'images_to_pdf' | 'merge_pdf' | 'split_pdf' | 'compress_pdf' | 'pdf_to_office' | 'protect_pdf' | 'unlock_pdf' | 'edit_pdf';
export interface PdfToImageArgs { format: 'jpeg' | 'png'; quality: 'normal' | 'high'; pages: string; fileIndex: number }
export interface ImagesToPdfArgs { pageSize: 'a4' | 'fit'; orientation: 'auto' | 'portrait' | 'landscape'; turns?: string; order: 'as_uploaded' | 'reverse' | 'by_name'; sequence?: string }
/** each = every page its own PDF; extract = chosen pages as ONE PDF; groups = "1-3;4-6" each group its own PDF. */
export interface SplitPdfArgs { mode: 'each' | 'extract' | 'groups'; pages: string; groups: string; fileIndex: number }
export interface PdfToOfficeArgs { target: 'docx' | 'xlsx' | 'pptx' | 'txt'; pages: string; fileIndex: number }
export interface MergePdfArgs { order: 'as_uploaded' | 'reverse' | 'by_name'; sequence?: string }
export interface CompressPdfArgs { level: 'low' | 'medium' | 'high'; fileIndex: number }
export interface ProtectPdfArgs { fileIndex: number }
export interface UnlockPdfArgs { fileIndex: number }
/** rotate = turn `pages`; delete = keep only `pages` (the rest are deleted); numbers = add page numbers; editor = open the full Edit PDF page. */
export interface EditPdfArgs { action: 'rotate' | 'delete' | 'numbers' | 'editor'; angle: 'right' | 'left' | '180'; pages: string; fileIndex: number }
export type ToolPlan =
  | { tool: 'pdf_to_image'; args: PdfToImageArgs }
  | { tool: 'images_to_pdf'; args: ImagesToPdfArgs }
  | { tool: 'merge_pdf'; args: MergePdfArgs }
  | { tool: 'split_pdf'; args: SplitPdfArgs }
  | { tool: 'compress_pdf'; args: CompressPdfArgs }
  | { tool: 'pdf_to_office'; args: PdfToOfficeArgs }
  | { tool: 'protect_pdf'; args: ProtectPdfArgs }
  | { tool: 'unlock_pdf'; args: UnlockPdfArgs }
  | { tool: 'edit_pdf'; args: EditPdfArgs };
export type AnyToolPlan = { tool: ToolId; args: Record<string, string | number> };
export type IntentResult =
  | { kind: 'plan'; plan: ToolPlan; source: 'ai' | 'rules'; note?: string }
  | { kind: 'reply'; message: string; source: 'ai' | 'rules'; offerButtons?: boolean };
export interface FileInfo { name: string; type: string; size: number; pages?: number; id?: string }
export type FileOrigin = 'upload' | 'output';
export interface FileCatalogEntry {
  id: string;
  name: string;
  type: string;
  size: number;
  pages?: number;
  origin: FileOrigin;
  parentIds: string[];
  operation?: string;
  createdAt: number;
  batchId?: string;
}
export interface TimelineSnapshotMeta {
  id: string;
  fileIds: string[];
  label: string;
  kind: 'upload' | 'operation' | 'switch';
  tool?: ToolId;
  createdAt: number;
}
export interface AgentIntentContext {
  catalog: FileCatalogEntry[];
  activeFileIds: string[];
  originalFileIds: string[];
  timeline: TimelineSnapshotMeta[];
  cursor: number;
  pendingPlan?: ToolPlan | null;
  pendingFileIds?: string[];
}
export type AgentDecision =
  | { kind: 'plan'; plan: ToolPlan; fileIds: string[]; source: 'ai' | 'rules'; note?: string; rebind?: boolean }
  | { kind: 'select_files'; fileIds: string[]; source: 'ai' | 'rules'; note: string; rebindPending?: boolean }
  | { kind: 'undo'; steps?: number; source: 'ai' | 'rules'; note?: string }
  | { kind: 'redo'; steps?: number; source: 'ai' | 'rules'; note?: string }
  | { kind: 'reject'; cancelPending?: boolean; rollback?: boolean; plan?: ToolPlan; fileIds?: string[]; source: 'ai' | 'rules'; note: string }
  | { kind: 'reply'; message: string; source: 'ai' | 'rules'; offerButtons?: boolean };
export type PagesMode = 'replace' | 'add' | 'remove';

export const isPdfFile = (f: { name: string; type: string }) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
export const isImageFile = (f: { name: string; type: string }) =>
  (f.type || '').startsWith('image/') || /\.(jpe?g|png|webp|gif|heic|heif|bmp)$/i.test(f.name);

export const DEFAULT_PDF_ARGS: Omit<PdfToImageArgs, 'fileIndex'> = { format: 'jpeg', quality: 'high', pages: 'all' };
export const DEFAULT_IMG_ARGS: ImagesToPdfArgs = { pageSize: 'a4', orientation: 'auto', order: 'as_uploaded' };
export const DEFAULT_COMPRESS_ARGS: Omit<CompressPdfArgs, 'fileIndex'> = { level: 'medium' };

/* ---------------- text normalisation (English / Hinglish / Hindi) ---------------- */

export const NUM_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20,
  ek: 1, do: 2, teen: 3, tin: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, che: 6, saat: 7, sat: 7, aath: 8, nau: 9, das: 10,
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  pehla: 1, pahla: 1, pehle: 1, pahle: 1, pehli: 1, pahli: 1, dusri: 2, doosri: 2, teesri: 3, tisri: 3, chauthi: 4, dusra: 2, doosra: 2, dusre: 2, teesra: 3, tisra: 3, teesre: 3, chautha: 4, chauthe: 4, paanchva: 5,
};
const DEV_DIGITS: Record<string, string> = { '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9' };

/** Lowercase, Hindi digits -> 0-9, Hindi words -> latin keywords, ordinals/number words -> digits. */
/** Words the engine understands. Used for typo correction and to judge how much of a message was understood. */
export const VOCAB = new Set<string>([
  'pdf', 'pdfs', 'page', 'pages', 'image', 'images', 'photo', 'photos', 'picture', 'pictures', 'jpg', 'jpeg', 'png', 'convert', 'conversion',
  'quality', 'high', 'normal', 'reverse', 'order', 'only', 'sirf', 'chahiye', 'hatao', 'remove', 'except', 'delete', 'combine', 'merge',
  'all', 'sabhi', 'every', 'first', 'second', 'third', 'last', 'odd', 'even', 'also', 'bhi', 'add', 'include', 'reset', 'previous', 'undo',
  'selection', 'setting', 'settings', 'format', 'size', 'same', 'original', 'name', 'banao', 'bana', 'karo', 'kardo', 'please', 'start',
  'image', 'make', 'create', 'together', 'clear', 'select', 'pehle', 'wali', 'wala', 'rakho', 'wapas', 'chhod', 'alag', 'mein', 'change',
  'pehli', 'pahli', 'pehla', 'pahla', 'dusri', 'doosri', 'dusra', 'doosra', 'teesri', 'teesra', 'tisri', 'chauthi', 'chautha', 'aakhri', 'akhri', 'balki', 'bulki',
  'landscape', 'portrait', 'horizontal', 'vertical', 'khada', 'khadi', 'khade', 'aadi', 'aada', 'aade', 'orientation', 'rotate',
  'margin', 'border', 'paper',
  'compress', 'reduce', 'shrink', 'smaller', 'small', 'chhota', 'chota', 'chhoti', 'choti', 'ghata', 'ghatao', 'kam', 'halka', 'halki',
  'light', 'medium', 'balanced', 'beech', 'zyada', 'jyada', 'bahut', 'sabse', 'strong', 'thoda', 'sa', 'low', 'max', 'smallest', 'under', 'badi', 'bada', 'upload', 'form', 'bharna',
  'kb', 'mb', 'kharab', 'karna', 'karni', 'hain', 'nahi', 'nahin', 'nhi', 'mat', 'aur', 'minimum',
  'protect', 'lock', 'encrypt', 'secure', 'password', 'unlock', 'decrypt', 'unprotect', 'lagao', 'daalo', 'kholo',
  'edit', 'editor', 'rotate', 'ghumao', 'ghuma', 'left', 'right', 'clockwise', 'anticlockwise', 'delete', 'number', 'numbers', 'numbering',
  'text', 'likho', 'sign', 'signature', 'watermark', 'highlight', 'whiteout', 'karo', 'kar',
  'want', 'need', 'give', 'thanks', 'hello', 'namaste', 'help', 'file', 'files', 'download', 'export', 'extract', 'save', 'tools', 'tool',
]);
/** Common misspellings that edit distance alone would miss or get wrong. */
const TYPO_MAP: Record<string, string> = {
  pej: 'page', paje: 'page', pege: 'page', pagr: 'page', pgs: 'pages', pejes: 'pages', pdfe: 'pdf', pfd: 'pdf', pdg: 'pdf', pnd: 'png', pgn: 'png',
  jgp: 'jpg', jpj: 'jpg', imgae: 'image', imgaes: 'images', fotu: 'photo', foto: 'photo', fotos: 'photos', phto: 'photo', convet: 'convert',
  cnvrt: 'convert', convrt: 'convert', kro: 'karo', krdo: 'kardo', krna: 'karna', chaiye: 'chahiye', chahie: 'chahiye', chaahiye: 'chahiye', chiye: 'chahiye',
  hatado: 'hata do', htao: 'hatao', hta: 'hata', srf: 'sirf', sirff: 'sirf', bhe: 'bhi', bhii: 'bhi', qulity: 'quality', qualty: 'quality', quailty: 'quality',
  hight: 'high', hig: 'high', revers: 'reverse', ulta: 'ulta', sbhi: 'sabhi', saari: 'saare', rest: 'reset', resset: 'reset', setings: 'settings', seting: 'setting',
  compres: 'compress', compresss: 'compress', kompress: 'compress', kompres: 'compress', comprs: 'compress', saiz: 'size', sise: 'size', saze: 'size',
  chota: 'chhota', choti: 'chhoti', ghatao: 'ghatao', hlka: 'halka', hlki: 'halki', jyada: 'zyada', jada: 'zyada', mediam: 'medium',
  unlok: 'unlock', unloc: 'unlock', rotat: 'rotate', roatate: 'rotate', rotete: 'rotate', edt: 'edit', eidt: 'edit', delet: 'delete', dlete: 'delete', signatur: 'signature', watermak: 'watermark', protct: 'protect', protekt: 'protect', lok: 'lock', passwrd: 'password', pasword: 'password', passwrod: 'password', pswrd: 'password', pwd: 'password', encryp: 'encrypt',
};
function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]; dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}
/** Fix typing mistakes word by word (latin words only; short words are left alone). */
export function fixTypos(s: string): string {
  return s.replace(/[a-z]+/g, w => {
    if (TYPO_MAP[w]) return TYPO_MAP[w];
    if (w.length < 5 || VOCAB.has(w)) return w;
    let best = w, bestD = (w.length >= 8 ? 2 : 1) + 1;
    for (const v of VOCAB) {
      if (v.length < 4) continue;
      const d = editDistance(w, v);
      if (d < bestD) { best = v; bestD = d; }
    }
    return best;
  });
}

export function normaliseText(t: string): string {
  let s = fixTypos((t || '').toLowerCase().replace(/[०-९]/g, d => DEV_DIGITS[d]));
  const dev: [RegExp, string][] = [
    [/पेज|पृष्ठ|पन्ना|पन्ने/g, ' page '], [/फोटो|फ़ोटो|तस्वीर|चित्र|इमेज|छवि/g, ' photo '], [/पीडीएफ/g, ' pdf '],
    [/फाइल|फ़ाइल/g, ' file '],
    [/कंप्रेस|कम्प्रेस|कॉम्प्रेस/g, ' compress '], [/साइज|साइज़|साइज़|आकार/g, ' size '],
    [/एडिट/g, ' edit '], [/घुमाओ|घुमा दो|घुमाना|रोटेट/g, ' ghumao '], [/डिलीट/g, ' delete '], [/नंबर|नम्बर/g, ' number '], [/पृष्ठ संख्या/g, ' page number '], [/सिग्नेचर|हस्ताक्षर/g, ' signature '],
    [/अनलॉक|अनलोक/g, ' unlock '], [/लॉक|लोक/g, ' lock '], [/पासवर्ड/g, ' password '],
    [/लगाओ|लगा दो|डालो|डाल दो|रखो/g, ' lagao '], [/खोलो|खोल दो/g, ' kholo '],
    [/छोटी|छोटा|छोटे/g, ' chhota '], [/घटाओ|घटा दो|घटाना/g, ' ghatao '], [/कम/g, ' kam '],
    [/हल्का|हल्की|हल्के/g, ' halka '], [/ज्यादा|ज़्यादा|अधिक|बहुत/g, ' zyada '], [/थोड़ा|थोड़ी|कम से कम/g, ' thoda '],
    [/उल्टा|उल्टे|उलटा/g, ' reverse '], [/सिर्फ|सिर्फ़|केवल|बस/g, ' only '], [/भी/g, ' bhi '], [/और/g, ' and '], [/से/g, ' se '], [/तक/g, ' tak '],
    [/हटाओ|हटा दो|हटाना|निकालो|निकाल दो/g, ' hatao '], [/छोड़कर|छोड़ कर|छोडकर|के अलावा|के सिवा|सिवाय|बिना/g, ' except '],
    [/नहीं|नही/g, ' nahi '], [/मत/g, ' mat '], [/जोड़ो|जोड़ दो|जोडो/g, ' add '],
    [/सभी|सारे|सब|पूरा|पूरी/g, ' all '], [/आखिरी|अंतिम|लास्ट/g, ' last '], [/पहला|पहले|पहली/g, ' first '], [/दूसरा|दूसरे|दूसरी/g, ' second '], [/तीसरा|तीसरे|तीसरी/g, ' third '],
    [/बनाओ|बना दो|बनाना|बदलो|कन्वर्ट/g, ' bana '], [/में|मे /g, ' me '], [/का|की|के/g, ' ka '], [/करो|कर दो|करना/g, ' karo '],
  ];
  for (const [re, rep] of dev) s = s.replace(re, rep);
  // Keep "500kb" / "1mb" separated so word-boundary regexes match reliably.
  s = s.replace(/(\d+(?:\.\d+)?)\s*(kb|mb)\b/g, '$1 $2');
  s = s.replace(/\b(\d+)(st|nd|rd|th)\b/g, '$1');
  // "aakhri page" = last page; "7 number page" / "7 no page" = page 7; "pehle 3 page" = first 3 pages
  s = s.replace(/\b(aakhri|akhri|aakhiri|akhiri|antim|aakhir wala|aakhri wala)\b/g, 'last');
  s = s.replace(/\b(\d+)\s*(?:number|no\.?|nambar|nmbr|num|nam)\s+(pages?|pg|panna|panne)\b/g, '$1 $2');
  s = s.replace(/\b(?:pehle|pahle|shuru ke|shuru ki|starting|initial|top)\s+(\d+)\s+(pages?|pg|panne|panna)\b/g, 'first $1 $2');
  s = s.replace(/\b(1|one|ek)\s*(?:se|to)\s*/g, '1 to ');
  const ORD = 'first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|pehla|pahla|pehle|pahle|pehli|pahli|dusra|doosra|dusre|dusri|doosri|teesra|tisra|teesre|teesri|tisri|chautha|chauthe|chauthi|paanchva';
  s = s.replace(new RegExp(`\\b(${ORD})\\b(?=\\s*(?:and|aur|,|or|&|pages?|pg|panna))`, 'g'), w => String(NUM_WORDS[w]));
  // English number words anywhere a page is meant ("pages two and three", "five bhi"); "one" stays (one pdf)
  s = s.replace(/\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty)\b/g, w => String(NUM_WORDS[w]));
  // Hindi number words after a page word ("page teen aur paanch"); never "do" (= give) or "sat"
  s = s.replace(/\b(pages?|pg|panna|panne)\b(.*)$/, (m, pg, rest) => pg + rest.replace(/\b(ek|teen|tin|char|chaar|paanch|panch|chhe|saat|aath|nau|das)\b/g, (w: string) => String(NUM_WORDS[w])));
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

export function collectPages(text: string): number[] {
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

export const PG = '(?:pages?|pg|panna|panne)';
export const RE_ALL = /\b(all|every|sab|sabhi|saare|sare|poora|pura|puri|full|whole|entire)\b/;
export const RE_ADD = /\b(bhi|also|add|plus|include|including|saath|sath|aur bhi|as well|extra|additionally|jodo|jod do)\b/;
export const RE_REMOVE = /\b(hatao|hata do|hatado|hata|remove|delete|except|excluding|exclude|without|minus|chhod|chhodo|chhod ke|chhodkar|chod|chodo|chodkar|nikalo|nikal do|alawa|siwa|siva|bina|skip|mat)\b/;
export const RE_REPLACE = /\b(only|sirf|sirif|keval|kewal|bas|just|instead|change to|badle|ke jagah|ki jagah)\b/;

export interface PageRequest { pages: number[] | 'all'; mode: PagesMode; outOfRange: number[] }

/**
 * What this message says about pages, or null when it says nothing.
 * total = page count of the PDF when known (needed for last/odd/even/"to end").
 */
export function extractPageRequest(t: string, total?: number): PageRequest | null {
  const s = normaliseText(t)
    // settings words never count as page words ("full quality" is not "all pages")
    .replace(/\b(full quality|full size|full page|high quality|same size)\b/g, ' ')
    // in a PDF each page becomes a photo: "photo 2 hata do", "image no 3", "pic 4 chahiye" = page N
    .replace(/\b(?:photos?|images?|pics?|imgs?|tasveer|tasvir|jpgs?|pngs?)\s*(?:no\.?|number|nambar|num)?\s*(\d+)\b(?!\s*(?:photos?|images?|pics?|pages?))/g, 'page $1')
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
  // "page 5 se aage", "5 onwards", "page 5 ke baad" (after 5), "upto page 6", "page 6 tak"
  m = s.match(new RegExp(`\\b${PG}?\\s*(\\d+)\\s*(?:se\\s*)?(aage|onwards?|aur aage|ke baad|ke bad|after|se last tak|se end tak|se aakhir tak)\\b`));
  if (m && total && !/\b(hatao|hata|remove|except|chhod|bina)\b/.test(s)) { const a = Number(m[1]) + (/baad|bad|after/.test(m[2]) ? 1 : 0); return finish(range(a, total)); }
  if (!/\d+\s*(?:-|to|se|till)\s*(?:page\s*)?\d+/.test(s)) {
    m = s.match(new RegExp(`\\b(?:upto|up to|till|until)\\s+${PG}?\\s*(\\d+)\\b|\\b${PG}\\s*(\\d+)\\s*tak\\b`));
    if (m) return finish(range(1, Number(m[1] || m[2])));
  }
  m = s.match(new RegExp(`\\bfrom\\s+${PG}?\\s*(\\d+)\\s*(?:to|-)\\s*(?:the\\s*)?(?:end|last)\\b|\\b(\\d+)\\s*(?:se|to)\\s*(?:end|last|aakhir|akhir)\\b`));
  if (m && total) return finish(range(Number(m[1] || m[2]), total));

  if (!hasPageWord) {
    // bare numbers count as pages only in a pure page follow-up: "sirf 7 aur 8", "5 bhi", "3 hatao"
    const bare = s.match(/^(?:(?:ab|ek|aur|only|sirf|just|bas|keval|and|also|plus|add|remove|hatao|except|page)\s+)*((?:\d+\s*(?:-|to|se|tak|,|and|aur|&|or)?\s*)+)(?:\s*(?:bhi|hatao|hata do|remove|only|chahiye|do|dedo|de do|please|pls|karo|kar do|ko chhod ke|chhod ke|chhodkar|nahi|nhi|nahin|mat|nahi chahiye|bhi chahiye|bhi do|bhi add karo))*$/);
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
export function pickLast<T extends string>(s: string, options: [RegExp, T][]): T | undefined {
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
  [/\b(fit|same size|size same|same as (?:the )?(?:images?|photos?|pics?|pictures?)|original|asli|(?:images?|photos?|pics?|tasveer)\s*(?:(?:ke|ki|ka)\s+)?(?:jaisa|jaisi|jaise|jitna|jitni|jitne|barabar|size|saiz|naap)|no margin|without margin|bina margin|no border|bina border|(?:white\s+|safed\s+)?(?:margin|border|kinara|space)\s+(?:mat|nahi|nhi|na|nai|no|hatao|hata do|hata|remove|nikalo|nikal do|khatam)|full page|full size)\b/, 'fit'],
  [/\ba4\b/, 'a4'],
]);
export const readOrientation = (s: string) => pickLast<'auto' | 'portrait' | 'landscape'>(s, [
  [/\b(auto|automatic|apne aap|khud se)\b/, 'auto'],
  [/\b(portrait|vertical|khada|khadi|khade|lamba|lambi|potrait|portait)\b/, 'portrait'],
  [/\b(landscape|horizontal|aada|aadi|aade|ada|adi|leta|leti|wide|chauda|chaudi|landscap|lanscape)\b/, 'landscape'],
]);
export const readOrder = (s: string) => pickLast<'as_uploaded' | 'reverse' | 'by_name'>(s, [
  [/\b(reverse|reversed|ulta|ulte|ulti|opposite|backwards?|last to first|piche se|peeche se)\b/, 'reverse'],
  [/\b(by name|name wise|naam se|naam ke|name ke|naam ke hisa+b se|according to name|alphabetical|a to z|a-z|sort)\b/, 'by_name'],
  [/\b(same order|as uploaded|jaise|wahi order|original order|seedha|sidha)\b/, 'as_uploaded'],
]);

/* ---------------- Split PDF ---------------- */

export const RE_SPLIT = /\b(split|splt|spilt|seperate|separate|alag|alg|tod|todo|tod do|todna|tukde|tukdo|divide|break|baant|bant|baanto|banto|hisse|hissa|parts?)\b/;
const RE_EACH = /\b(har page|har ek page|each page|every page|all pages? (?:separate|alag)|sab pages? alag|sabhi pages? alag|page by page|single pages?|har page ki|1 1 page|ek ek page)\b/;
const RE_EXTRACT = /\b(extract|nikalo|nikal do|nikaal|alag se ek|ek pdf|one pdf|single pdf|new pdf|nayi pdf|naya pdf|(?:ki|ka|ke|as|into|in)\s+(?:ek\s+|one\s+|new\s+|nayi\s+)?pdf)\b/;

/** Which split: each page / chosen pages as one PDF / groups. undefined when not said. */
export const readSplitMode = (s: string): 'each' | 'extract' | 'groups' | undefined => {
  if (RE_EACH.test(s)) return 'each';
  if (/\b(har|every|each)\s+\d+\s+pages?\b|\b\d+\s+(parts?|hisse|hisso|tukde|pdfs|files)\b/.test(s)) return 'groups';
  return undefined;
};

/**
 * Groups for "groups" mode, as "1-3;4-6". "har 2 page" / "every 3 pages" / "3 parts" need the page total;
 * "1-3 aur 4-6 alag" lists ranges. undefined when the message names no groups.
 */
export function readGroups(s: string, total?: number): string | undefined {
  const every = s.match(/\b(?:har|every|each)\s+(\d+)\s+pages?\b/);
  if (every && total) {
    const k = Math.max(1, Number(every[1])); const out: string[] = [];
    for (let a = 1; a <= total; a += k) { const b = Math.min(total, a + k - 1); out.push(a === b ? `${a}` : `${a}-${b}`); }
    return out.join(';');
  }
  const parts = s.match(/\b(\d+)\s+(?:parts?|hisse|hisso|tukde|pdfs|files)\b/);
  if (parts && total) {
    const n = Math.min(total, Math.max(1, Number(parts[1]))); const size = Math.ceil(total / n); const out: string[] = [];
    for (let a = 1; a <= total; a += size) { const b = Math.min(total, a + size - 1); out.push(a === b ? `${a}` : `${a}-${b}`); }
    return out.join(';');
  }
  // "1-3 aur 4-6 alag", "1 to 3, 4 to 6 separate"
  const ranges = [...s.matchAll(/(\d+)\s*(?:-|to|se|till|tak)\s*(\d+)|\b(\d+)\b/g)].map(m => (m[1] ? `${Math.min(+m[1], +m[2])}-${Math.max(+m[1], +m[2])}` : m[3]));
  const rangeCount = [...s.matchAll(/(\d+)\s*(?:-|to|se|till|tak)\s*(\d+)/g)].length;
  if (ranges.length >= 2 && rangeCount >= 1 && RE_SPLIT.test(s)) {
    const clean = ranges.filter(r => !total || Number(r.split('-')[0]) <= total).map(r => {
      if (!total || !r.includes('-')) return r; const [a, b] = r.split('-').map(Number); return `${a}-${Math.min(b, total)}`;
    });
    return clean.length >= 2 ? clean.join(';') : undefined;
  }
  return undefined;
}

/** "1-3;4-6" -> [[1,2,3],[4,5,6]] */
export function groupsToPages(groups: string, total?: number): number[][] {
  return String(groups || '').split(';').map(g => g.trim()).filter(g => /\d/.test(g)).map(g => parsePages(g, total).pages).filter(g => g.length);
}

/** Read compression level from normalised text, including KB/MB target size hints. */
export function readEditAction(s: string): 'rotate' | 'delete' | 'numbers' | 'editor' | undefined {
  if (/\bpage\s*(numbers?|no\.?|numbering)\b(?![\s.:-]*\d)|\bnumbering\b|\bnumbers?\s+(lagao|laga do|daalo|dalo|add|likho|do|chahiye)\b|\bpagination\b/.test(s)) return 'numbers';
  if (/\b(rotate|rotation|ghumao|ghuma|ghumana|ghuma do|palat do|palto|clockwise|anticlockwise|anti clockwise|seedha karo|sidha karo)\b/.test(s)) return 'rotate';
  if (/\b(?:90|180|270)\s*(?:deg|degree|degrees|°)\b|\b(?:90|180|270)\s*(?:deg|degree|degrees|°)?\s*(?:left|right|baaye|bayen|baen|daaye|dayen|daen|clockwise|anticlockwise)\b|\b(?:left|right)\s+(?:90|180|270)\b|\bturn\s+(?:left|right|180)\b/.test(s)) return 'rotate';
  if (/\b(delete|del|hatao|hata do|hatado|remove|nikal do|nikalo)\b/.test(s)) return 'delete';
  if (/\b(edit|editor|text|likho|likhna|sign|signature|watermark|highlight|whiteout|draw|stamp|open)\b/.test(s)) return 'editor';
  return undefined;
}
export function readAngle(s: string): 'right' | 'left' | '180' | undefined {
  if (/\b(180|upside down|ulta kar|ulta karo|ulti)\b/.test(s)) return '180';
  if (/\b(left|baaye|bayen|baen|anti\s*clock\s*wise|anticlockwise|counter\s*clockwise|ulti disha)\b/.test(s)) return 'left';
  if (/\b(right|daaye|dayen|daen|clockwise|90)\b/.test(s)) return 'right';
  return undefined;
}

export function readLevel(s: string): 'low' | 'medium' | 'high' | undefined {
  const target = s.match(/\b(\d+(?:\.\d+)?)\s*(kb|mb)\b/);
  if (target) {
    const val = Number(target[1]);
    const kb = target[2] === 'mb' ? val * 1024 : val;
    if (kb > 0 && kb < 300) return 'high';
    if (kb >= 300 && kb <= 1024) return 'medium';
    if (kb > 1024) return 'low';
  }
  if (/\b(quality\s+(?:mat|kharab|loose|lose|down)|kharab\s+mat|best\s+quality)\b/.test(s)) return 'low';
  if (/\b(zyada|jyada|bahut|max|maximum|strong|sabse\s+chhota|sabse\s+chhoti|kam\s+se\s+kam\s+size|smallest|aur\s+chhota)\b/.test(s)) return 'high';
  if (/\b(thoda\s*(?:sa|kam)?|halka|halki|light|low|less\s+compress)\b/.test(s)) return 'low';
  if (/\bhigh\b/.test(s)) return 'high';
  if (/\b(medium|normal|beech|balanced)\b/.test(s)) return 'medium';
  return undefined;
}

/* ---------------- PDF to Word / Excel / PowerPoint / Text ---------------- */
export const readOfficeTarget = (s: string) => pickLast<'docx' | 'xlsx' | 'pptx' | 'txt'>(s, [
  [/\b(word|words|docx?|ms word|wrd|vord)\b/, 'docx'],
  [/\b(excel|xlsx?|xl|exel|excell|spreadsheet|sheet|table|tabel)\b/, 'xlsx'],
  [/\b(powerpoint|power point|ppt|pptx|presentation|slides?|slide show)\b/, 'pptx'],
  [/\b(txt|text file|plain text|notepad|text me|text)\b/, 'txt'],
]);
