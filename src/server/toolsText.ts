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

export type ToolId = 'pdf_to_image' | 'images_to_pdf' | 'merge_pdf' | 'split_pdf' | 'compress_pdf' | 'pdf_to_office' | 'protect_pdf' | 'unlock_pdf' | 'edit_pdf' | 'edit_image' | 'image_converter';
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
/**
 * Edit Image plan args. Every field is a plain string | number so sanitizePlan can clamp it.
 * Empty string / 0 = "not asked". ops is a comma list of what was asked (for chips + toasts).
 */
export interface EditImageArgs {
  action?: 'editor' | 'run' | '';
  ops?: string;
  rotate?: 'left' | 'right' | '180' | '';
  flip?: 'h' | 'v' | '';
  width?: number; height?: number;
  preset?: 'passport' | 'photo-200' | 'sign' | 'ssc-photo' | 'insta' | '';
  maxKB?: number;
  format?: 'jpeg' | 'png' | 'webp' | '';
  filter?: 'vivid' | 'warm' | 'cool' | 'vintage' | 'sepia' | 'fade' | 'dramatic' | 'noir' | 'summer' | '';
  gray?: 0 | 1; bw?: 0 | 1;
  brightness?: number; contrast?: number; saturation?: number;
  blur?: number; pixelate?: number;
  bgRemove?: 0 | 1;
  bgKey?: string;
  bgFill?: string;
  wmText?: string; wmPos?: 'center' | 'tl' | 'tr' | 'bl' | 'br' | 'tile' | '';
  text?: string; textPos?: 'top' | 'center' | 'bottom' | '';
  border?: number; padding?: number; radius?: number;
  fileIndex?: number;
}
export type ImageConvertFormat = 'jpeg' | 'png' | 'webp' | 'avif' | 'ico';
export interface ImageConverterArgs {
  format: ImageConvertFormat;
  quality: 'low' | 'medium' | 'high';
  bg: 'white' | 'black' | 'transparent';
  icoSize: 'multi' | '32' | '64' | '128' | '256';
}
export type ToolPlan =
  | { tool: 'pdf_to_image'; args: PdfToImageArgs }
  | { tool: 'images_to_pdf'; args: ImagesToPdfArgs }
  | { tool: 'merge_pdf'; args: MergePdfArgs }
  | { tool: 'split_pdf'; args: SplitPdfArgs }
  | { tool: 'compress_pdf'; args: CompressPdfArgs }
  | { tool: 'pdf_to_office'; args: PdfToOfficeArgs }
  | { tool: 'protect_pdf'; args: ProtectPdfArgs }
  | { tool: 'unlock_pdf'; args: UnlockPdfArgs }
  | { tool: 'edit_pdf'; args: EditPdfArgs }
  | { tool: 'edit_image'; args: EditImageArgs }
  | { tool: 'image_converter'; args: ImageConverterArgs };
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
  (f.type || '').startsWith('image/') || /\.(jpe?g|png|webp|avif|svg|gif|heic|heif|bmp|ico)$/i.test(f.name);
/** Browser-native image formats supported by Image Converter (excludes HEIC/TIFF). */
export const isConvertibleImageFile = (f: { name: string; type: string }) => {
  const t = (f.type || '').toLowerCase();
  const n = (f.name || '').toLowerCase();
  if (/\.(heic|heif|tiff?)$/.test(n) || /^image\/(heic|heif|tiff)/.test(t)) return false;
  return /^image\/(jpe?g|png|webp|avif|svg\+xml|gif|bmp|x-ms-bmp|x-icon|vnd\.microsoft\.icon)$/.test(t)
    || /\.(jpe?g|png|webp|avif|svg|gif|bmp|ico)$/.test(n);
};

export const DEFAULT_PDF_ARGS: Omit<PdfToImageArgs, 'fileIndex'> = { format: 'jpeg', quality: 'high', pages: 'all' };
export const DEFAULT_IMG_ARGS: ImagesToPdfArgs = { pageSize: 'a4', orientation: 'auto', order: 'as_uploaded' };
export const DEFAULT_COMPRESS_ARGS: Omit<CompressPdfArgs, 'fileIndex'> = { level: 'medium' };
export const DEFAULT_CONVERT_IMG_ARGS: ImageConverterArgs = { format: 'png', quality: 'high', bg: 'white', icoSize: 'multi' };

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
  'background', 'backgrounds', 'white', 'black', 'safed', 'gray', 'grey', 'grayscale', 'greyscale', 'mirror', 'flip', 'blur', 'pixelate',
  'bright', 'brightness', 'dark', 'contrast', 'saturation', 'colour', 'color', 'vintage', 'sepia', 'vivid', 'warm', 'cool', 'dramatic', 'noir', 'summer',
  'filter', 'passport', 'crop', 'resize', 'round', 'corner', 'corners', 'padding', 'webp', 'avif', 'svg', 'gif', 'bmp', 'ico', 'icon', 'icons', 'favicon', 'converter', 'heic', 'tiff', 'blue', 'green', 'yellow', 'orange', 'purple', 'pink', 'transparent',
  'want', 'need', 'give', 'thanks', 'hello', 'namaste', 'help', 'file', 'files', 'download', 'export', 'extract', 'save', 'tools', 'tool',
]);
/** Common misspellings that edit distance alone would miss or get wrong. */
const TYPO_MAP: Record<string, string> = {
  pej: 'page', paje: 'page', pege: 'page', pagr: 'page', pgs: 'pages', pejes: 'pages', pdfe: 'pdf', pfd: 'pdf', pdg: 'pdf', pnd: 'png', pgn: 'png',
  jgp: 'jpg', jpj: 'jpg', wepb: 'webp', wbep: 'webp', avf: 'avif', avfi: 'avif', favico: 'ico', favcon: 'ico', convter: 'converter', conveter: 'converter', imgae: 'image', imgaes: 'images', fotu: 'photo', foto: 'photo', fotos: 'photos', phto: 'photo', convet: 'convert',
  cnvrt: 'convert', convrt: 'convert', kro: 'karo', krdo: 'kardo', krna: 'karna', chaiye: 'chahiye', chahie: 'chahiye', chaahiye: 'chahiye', chiye: 'chahiye',
  hatado: 'hata do', htao: 'hatao', hta: 'hata', srf: 'sirf', sirff: 'sirf', bhe: 'bhi', bhii: 'bhi', qulity: 'quality', qualty: 'quality', quailty: 'quality',
  hight: 'high', hig: 'high', revers: 'reverse', ulta: 'ulta', sbhi: 'sabhi', saari: 'saare', rest: 'reset', resset: 'reset', setings: 'settings', seting: 'setting',
  compres: 'compress', compresss: 'compress', kompress: 'compress', kompres: 'compress', comprs: 'compress', saiz: 'size', sise: 'size', saze: 'size',
  chota: 'chhota', choti: 'chhoti', ghatao: 'ghatao', hlka: 'halka', hlki: 'halki', jyada: 'zyada', jada: 'zyada', mediam: 'medium',
  bakground: 'background', bakgraund: 'background', baikgraund: 'background', backgraund: 'background', bckground: 'background', backgroud: 'background',
  wotermark: 'watermark', watrmark: 'watermark', watermrk: 'watermark', pasport: 'passport', passpot: 'passport', blak: 'black', whit: 'white', gryscale: 'grayscale',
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
    // image words first ("पृष्ठभूमि" must not become "page")
    [/बैकग्राउंड|बेकग्राउंड|पृष्ठभूमि/g, ' background '], [/वॉटरमार्क|वाटरमार्क/g, ' watermark '], [/पासपोर्ट/g, ' passport '],
    [/केबी/g, ' kb '], [/एमबी/g, ' mb '], [/सफेद|सफ़ेद/g, ' white '], [/श्वेत श्याम|ब्लैक एंड व्हाइट|ब्लैक व्हाइट/g, ' black and white '],
    [/नीला|नीले|नीली/g, ' blue '], [/लिखो|लिख दो/g, ' likho '],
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

/* ---------------- Edit Image (photo) ---------------- */
// All readers take normalised text (normaliseText) unless noted. Raw text is needed where the user's own
// words are copied (watermark / text), so those take the ORIGINAL message.

const BG = '(?:bg|background|backgrounds|baikgraund|bakground)';
const RM = '(?:hatao|hata do|hata|hatado|remove|removed|nikal do|nikalo|nikal|saaf|saf|delete|erase|mita do|mitao|clear|cut)';
export const RE_IMG_COLORS: Record<string, string> = {
  white: '#FFFFFF', safed: '#FFFFFF', black: '#000000', kala: '#000000', kaala: '#000000', blue: '#1E63D6', neela: '#1E63D6', nila: '#1E63D6',
  red: '#E53935', laal: '#E53935', lal: '#E53935', green: '#2E7D32', hara: '#2E7D32', yellow: '#FDD835', peela: '#FDD835', pila: '#FDD835',
  orange: '#FB8C00', purple: '#7B1FA2', pink: '#EC407A', gray: '#9E9E9E', grey: '#9E9E9E', 'sky blue': '#4FC3F7', 'light blue': '#90CAF9',
};
const COLOR_WORDS = Object.keys(RE_IMG_COLORS).sort((a, b) => b.length - a.length).join('|');
const RE_COLOR = new RegExp(`(#[0-9a-f]{6}\\b|#[0-9a-f]{3}\\b|\\b(?:${COLOR_WORDS})\\b)`);
const colorHex = (c: string) => (c.startsWith('#') ? c.toUpperCase() : RE_IMG_COLORS[c] || '');

/** "bg hatao", "background remove karo", "remove background", "white part hata do". */
export function readBgRemove(s: string): boolean {
  if (new RegExp(`\\b${BG}\\b[^.]{0,25}?\\b${RM}\\b`).test(s)) return true;
  if (new RegExp(`\\b${RM}\\b[^.]{0,12}?\\b${BG}\\b`).test(s)) return true;
  if (/\b(white|safed)\s*(part|hissa|hisse|area|jagah|portion|bg|background|wala|wali|rang|colou?r)\b[^.]{0,40}?\b(hatao|hata do|hata|remove|nikal|nikalo|saaf|delete|transparent)\b/.test(s)) return true;
  if (/\b(transparent|png cutout|cut out|cutout)\b/.test(s) && !/\bwatermark\b/.test(s)) return true;
  return false;
}
/** Key colour for bg removal: white when the user names the white part, else auto. */
export function readBgKey(s: string): string | undefined {
  if (/\b(white|safed)\s*(part|hissa|hisse|area|jagah|portion|wala|wali|rang|colou?r)\b/.test(s)) return 'white';
  if (/\b(white|safed)\s*(bg|background)\b[^.]{0,25}?\b(hatao|hata|remove|nikal|nikalo|saaf|delete)\b/.test(s)) return 'white';
  return readBgRemove(s) ? 'auto' : undefined;
}
/** New background colour: "background blue karo", "bg ko white kar do", "blue background lagao", "transparent bg". */
export function readBgFill(s: string): string | undefined {
  if (/\btransparent\b/.test(s) && new RegExp(`\\b${BG}\\b`).test(s)) return 'transparent';
  const after = s.match(new RegExp(`\\b${BG}\\b\\s*(?:ko|ka|ki|me|mein|color|colour|rang)?\\s*(?:ko\\s+)?${RE_COLOR.source}\\s*(?:karo|kar do|kardo|kar|lagao|laga do|chahiye|bana|banao|make|rakho|me|mein|do)?`));
  if (after && !new RegExp(`\\b${RM}\\b`).test(s.slice((after.index || 0) + after[0].length, (after.index || 0) + after[0].length + 10))) return colorHex(after[1]);
  const before = s.match(new RegExp(`${RE_COLOR.source}\\s*(?:colou?r\\s+(?:ka|ki|wala)?\\s*|rang\\s+(?:ka|ki)?\\s*)?${BG}\\b\\s*(?!\\s*${RM})(?:karo|kar do|lagao|laga do|chahiye|bana|banao|do|add|rakho|me|mein|$)`));
  if (before && !/\b(white|safed)\b/.test(before[1]) ) return colorHex(before[1]);
  if (before && /\b(white|safed)\b/.test(before[1]) && /\b(lagao|laga do|chahiye|bana|banao|rakho|karo|kar do)\b/.test(s) && !new RegExp(`\\b${RM}\\b`).test(s)) return '#FFFFFF';
  return undefined;
}

/** Watermark text: 'watermark "ICC"', "watermark add karo India Cyber Cafe", "is photo par watermark India Cyber Cafe lagao". */
export function readWatermark(raw: string): string | undefined {
  const r = String(raw || '');
  if (!/watermark|वॉटरमार्क|वाटरमार्क|wotermark|watermak/i.test(r)) return undefined;
  const q = r.match(/["“”'‘’]([^"“”'‘’]{1,60})["“”'‘’]/);
  if (q) return q[1].trim();
  // "watermark India Cyber Cafe lagao" / "watermark lagao India Cyber Cafe" / "watermark add karo ICC"
  const m = r.match(/(?:watermark|वॉटरमार्क|वाटरमार्क|wotermark|watermak)\s+(.+)$/i);
  if (!m) return '';
  let t = m[1];
  t = t.replace(/^\s*(?:add|lagao|laga do|lagaa do|daalo|dalo|daal do|karo|kar do|lagana hai|chahiye|me|mein|par|pe|of|with|text|:|-)(?:\s+(?:karo|kar do|do|hai))?\s*/i, '');
  t = t.replace(/\s*\b(?:lagao|laga do|lagaa do|daalo|dalo|daal do|add karo|add kar do|add|karo|kar do|chahiye|please|plz|pls|lagana hai|(?:neeche|niche|upar|bottom|top|center|beech)\s*(?:right|left|daaye|baaye|me|mein)?(?:\s+(?:me|mein))?)\s*$/i, '');
  t = t.replace(/\s*\b(?:lagao|laga do|daalo|add|karo|kar do)\s*$/i, '').trim();
  if (!t || /^(lagao|laga do|daalo|add|karo|kar do|chahiye|hai)$/i.test(t)) return '';
  return t.slice(0, 60);
}
/** Watermark position. */
export function readWmPos(s: string): 'center' | 'tl' | 'tr' | 'bl' | 'br' | 'tile' | undefined {
  const down = /\b(neeche|niche|bottom|nichle|lower)\b/.test(s); const up = /\b(upar|top|upper)\b/.test(s);
  const right = /\b(right|daaye|dayen|daen|daayi)\b/.test(s); const left = /\b(left|baaye|bayen|baen|baayi)\b/.test(s);
  if (/\b(tile|tiled|repeat|poore|pure|all over|har jagah|sab jagah|full photo)\b/.test(s)) return 'tile';
  if (down && right) return 'br'; if (down && left) return 'bl'; if (up && right) return 'tr'; if (up && left) return 'tl';
  if (/\b(center|centre|beech|bich|middle)\b/.test(s)) return 'center';
  if (down) return 'br';
  return undefined;
}
/** Text to write on the photo: "upar likho Happy Birthday", "is par likho ...", 'text add karo "Hello"'. RAW message. */
export function readPhotoText(raw: string): string | undefined {
  const r = String(raw || '');
  if (/watermark/i.test(r)) return undefined;
  const q = r.match(/["“”‘’]([^"“”‘’]{1,80})["“”‘’]/);
  if (q && /\b(likho|likh do|likhna|text|write|caption|लिखो|लिख दो)\b/i.test(r)) return q[1].trim();
  const m = r.match(/(?:likho|likh do|likhna hai|लिखो|लिख दो|write|caption)\s*[:\-]?\s+(.+)$/i)
    || r.match(/\btext\s+(?:add\s+)?(?:karo|kar do|lagao|daalo|likho)\s*[:\-]?\s+(.+)$/i);
  if (m) {
    const t = m[1].replace(/\s*\b(please|plz|pls|karo|kar do|likho)\s*$/i, '').trim();
    return t ? t.slice(0, 80) : undefined;
  }
  const pre = r.match(/^(.+?)\s+(?:likho|likh do|लिखो|लिख दो)\s*$/i);
  if (pre) {
    const t = pre[1].replace(/^(?:photo|image|is|isme|is par|is pe|iske|upar|neeche|niche|beech|me|mein|par|pe|top|bottom|center|\s)+/i, '').trim();
    return t ? t.slice(0, 80) : undefined;
  }
  return undefined;
}
export function readTextPos(s: string): 'top' | 'center' | 'bottom' | undefined {
  if (/\b(upar|top|upper)\b/.test(s)) return 'top';
  if (/\b(neeche|niche|bottom|lower)\b/.test(s)) return 'bottom';
  if (/\b(beech|bich|center|centre|middle)\b/.test(s)) return 'center';
  return undefined;
}
/** Target file size: "50 kb", "1 mb" -> 1024, "2.5mb". */
export function readKB(s: string): number | undefined {
  const m = s.match(/\b(\d+(?:\.\d+)?)\s*(kb|mb)\b/);
  if (!m) return undefined;
  const v = Number(m[1]); const kb = Math.round(m[2] === 'mb' ? v * 1024 : v);
  return kb > 0 && kb <= 50 * 1024 ? kb : undefined;
}
/** "200x230", "200 × 230", "200*230 px". */
export function readSize(s: string): { width: number; height: number } | undefined {
  const m = s.match(/\b(\d{2,5})\s*(?:x|×|\*|by)\s*(\d{2,5})\b/);
  if (!m) return undefined;
  const w = Number(m[1]); const h = Number(m[2]);
  return w > 0 && h > 0 && w <= 12000 && h <= 12000 ? { width: w, height: h } : undefined;
}
export function readPreset(s: string): 'passport' | 'photo-200' | 'sign' | 'ssc-photo' | 'insta' | undefined {
  if (/\b(passport|pasport|passpot)\b/.test(s)) return 'passport';
  if (/\bssc\b/.test(s) && /\b(photo|pic|image)\b/.test(s)) return 'ssc-photo';
  if (/\b(signature|sign|hastakshar|dastakhat)\b/.test(s) && /\b(size|resize|bana|banao|form|chota|chhota|kb)\b/.test(s)) return 'sign';
  if (/\bform\s*(photo|pic|size)\b/.test(s)) return 'photo-200';
  if (/\b(insta|instagram)\b/.test(s)) return 'insta';
  return undefined;
}
export function readImgRotate(s: string): 'left' | 'right' | '180' | undefined {
  if (/\b(seedha|sidha)\s*(karo|kar do|kardo)\b/.test(s)) return undefined; // needs the editor (unknown angle)
  const rot = /\b(rotate|rotation|ghumao|ghuma|ghumana|ghuma do|palto|palat do|turn|clockwise|anticlockwise|anti clockwise)\b/.test(s);
  if (/\b(ulta|ulti|upside down)\s*(karo|kar do|kardo|kar)\b/.test(s) && !/\b(left right|mirror|side)\b/.test(s)) return '180';
  if (!rot && !/\b(90|180|270)\s*(deg|degree|degrees|°)\b/.test(s)) return undefined;
  if (/\b(180|upside down|ulta|ulti)\b/.test(s)) return '180';
  if (/\b(left|baaye|bayen|baen|anticlockwise|anti clockwise|counter\s*clockwise|270)\b/.test(s)) return 'left';
  return 'right';
}
export function readFlip(s: string): 'h' | 'v' | undefined {
  if (/\b(mirror|mirrored|mirror image|flip horizontal|horizontal flip|ulta left right|left right ulta|side badlo|flip)\b/.test(s)) {
    return /\b(vertical|upar neeche|upside|top bottom)\b/.test(s) ? 'v' : 'h';
  }
  return undefined;
}
export function readBW(s: string): boolean {
  return /\b(black\s*(?:and|&|n|aur|or)?\s*white|b\s*&\s*w|b\s*and\s*w|bnw|bw|blak\s*(?:and|&)?\s*white|shwet shyam)\b/.test(s)
    || /b&w/.test(s);
}
export function readGray(s: string): boolean {
  return /\b(gray|grey|grayscale|greyscale|gryscale|monochrome)\b/.test(s) && !/\b(gray|grey)\s*(bg|background)\b/.test(s) && !/\b(bg|background)\s*(?:ko\s+)?(gray|grey)\b/.test(s);
}
export function readImgFilter(s: string) {
  return pickLast<'vivid' | 'warm' | 'cool' | 'vintage' | 'sepia' | 'dramatic' | 'noir' | 'summer'>(s, [
    [/\bvintage\b|\bpurana look\b|\bold look\b|\bretro\b/, 'vintage'], [/\bsepia\b/, 'sepia'], [/\bwarm\b/, 'warm'], [/\bcool\b/, 'cool'],
    [/\bvivid\b/, 'vivid'], [/\bdramatic\b/, 'dramatic'], [/\bnoir\b/, 'noir'], [/\bsummer\b/, 'summer'],
  ]);
}
/** brightness / contrast / saturation nudges (+-30, "zyada" +-50). */
export function readAdjust(s: string): { brightness?: number; contrast?: number; saturation?: number } {
  const out: { brightness?: number; contrast?: number; saturation?: number } = {};
  const amt = /\b(zyada|jyada|bahut|very|much|more|aur)\b/.test(s) ? 50 : 30;
  const UP = '(?:badhao|badha do|badhaao|increase|up|zyada|jyada|tez|karo|kar do|kardo|more|high)';
  const DOWN = '(?:kam|ghatao|ghata do|decrease|down|low|less|halka)';
  if (/\b(roshni|brightness|bright|light|ujala|roshan)\b/.test(s)) {
    if (new RegExp(`\\b(?:roshni|brightness|bright|light|ujala)\\b\\s*${DOWN}\\b`).test(s)) out.brightness = -amt;
    else if (/\b(bright|roshni|brightness|ujala|roshan)\b/.test(s)) out.brightness = amt;
  } else if (/\b(dark|andhera|kala karo|dim)\b/.test(s) && !/\b(bg|background)\b/.test(s)) out.brightness = -amt;
  if (/\bcontrast\b/.test(s)) out.contrast = new RegExp(`\\bcontrast\\b\\s*${DOWN}\\b`).test(s) ? -amt : amt;
  if (/\b(saturation|colou?rs?\s+(?:tez|badhao|zyada|bright|vivid|gehra)|rang\s+(?:tez|badhao|gehra))\b/.test(s)) {
    out.saturation = new RegExp(`\\b(?:saturation|colou?rs?|rang)\\b\\s*${DOWN}\\b`).test(s) ? -amt : amt;
  }
  void UP;
  return out;
}
/** Blur: whole-photo blur amount, or 'face' (needs editor box). */
export function readImgBlur(s: string): 'face' | 'all' | undefined {
  if (/\b(chehra|chehre|face|muh|number plate|naam)\b[^.]{0,20}\b(chhupao|chupao|hide|blur|dhundhla)\b|\b(blur|hide)\b[^.]{0,10}\b(face|chehra)\b/.test(s)) return 'face';
  if (/\b(blur|dhundhla|dhundla|dhundhli|dhundli|blurry)\b/.test(s)) return 'all';
  return undefined;
}
export function readImgPixelate(s: string): boolean { return /\b(pixelate|pixel|mosaic)\b/.test(s); }
export function readBorder(s: string): { border?: number; padding?: number; radius?: number } {
  const out: { border?: number; padding?: number; radius?: number } = {};
  const neg = /\b(bina|without|no|mat|nahi|nhi|hatao|hata do|hata|remove|nikalo|khatam)\b/.test(s);
  if (/\b(border|frame)\b/.test(s) && /\b(lagao|laga do|add|daalo|dalo|chahiye|karo|kar do|do|banao|bana do)\b/.test(s) && !neg) out.border = 3;
  if (/\b(round|rounded|gol)\s*(corners?|kone|kinare)?\b/.test(s) && /\b(corners?|kone|kinare|round karo|rounded)\b/.test(s)) out.radius = 12;
  if (/\b(padding)\b/.test(s) && /\b(do|add|lagao|chahiye|karo)\b/.test(s) && !neg) out.padding = 5;
  return out;
}
export const readImgFormat = (s: string) => pickLast<'jpeg' | 'png' | 'webp'>(s, [[/\bpng\b/, 'png'], [/\bjpe?g\b/, 'jpeg'], [/\bwebp\b/, 'webp']]);
/** "editor kholo", "crop karna hai", "edit karna hai", "haath se" -> open the editor instead of running. */
export function readImgEditor(s: string): boolean {
  return /\b(editor|edit karna|edit karni|edit karo|khud edit|haath se|manually|crop|kaat|kaato|cut karo|draw|sticker|seedha karo|sidha karo|straighten)\b/.test(s)
    || readImgBlur(s) === 'face';
}

/** Everything the message says about a photo edit, as plan args (only the keys it mentions). */
export function readEditImage(raw: string, s?: string): EditImageArgs {
  const n = s ?? normaliseText(raw);
  const a: EditImageArgs = {}; const ops: string[] = [];
  const bgRm = readBgRemove(n);
  if (bgRm) { a.bgRemove = 1; a.bgKey = readBgKey(n) || 'auto'; ops.push('bg_remove'); }
  const fill = readBgFill(n);
  if (fill && !(bgRm && fill === '#FFFFFF' && a.bgKey === 'white')) { a.bgFill = fill; ops.push('bg_fill'); }
  const wm = readWatermark(raw);
  if (wm !== undefined) { a.wmText = wm; const p = readWmPos(n); if (p) a.wmPos = p; ops.push('watermark'); }
  const tx = wm === undefined ? readPhotoText(raw) : undefined;
  if (tx) { a.text = tx; a.textPos = readTextPos(n) || 'bottom'; ops.push('text'); }
  const kb = readKB(n) || (/\b(compress|shrink|reduce|size\s+(?:kam|chhota|ghatao)|chhota karo|chhoti karo)\b/.test(n) ? 200 : 0);
  if (kb) { a.maxKB = kb; ops.push('max_kb'); }
  const preset = readPreset(n); if (preset) { a.preset = preset; ops.push('preset'); }
  const size = readSize(n); if (size) { a.width = size.width; a.height = size.height; ops.push('resize'); }
  const rot = readImgRotate(n); if (rot) { a.rotate = rot; ops.push('rotate'); }
  const flip = readFlip(n); if (flip) { a.flip = flip; ops.push('flip'); }
  if (readBW(n)) { a.bw = 1; ops.push('bw'); } else if (readGray(n)) { a.gray = 1; ops.push('gray'); }
  const f = readImgFilter(n); if (f) { a.filter = f; ops.push('filter'); }
  const adj = readAdjust(n); if (Object.keys(adj).length) { Object.assign(a, adj); ops.push('adjust'); }
  const bl = readImgBlur(n); if (bl === 'all') { a.blur = 30; ops.push('blur'); }
  if (readImgPixelate(n)) { a.pixelate = 30; ops.push('pixelate'); }
  const bd = readBorder(n); if (Object.keys(bd).length) { Object.assign(a, bd); ops.push('border'); }
  const fmt = readImgFormat(n); if (fmt) a.format = fmt;
  if (readImgEditor(n)) a.action = 'editor';
  else if (ops.length || fmt) a.action = 'run';
  if (ops.length) a.ops = ops.join(',');
  return a;
}

const IMG_ENUMS: Record<string, readonly string[]> = {
  action: ['editor', 'run'], rotate: ['left', 'right', '180'], flip: ['h', 'v'],
  preset: ['passport', 'photo-200', 'sign', 'ssc-photo', 'insta'], format: ['jpeg', 'png', 'webp'],
  filter: ['vivid', 'warm', 'cool', 'vintage', 'sepia', 'fade', 'dramatic', 'noir', 'summer'],
  wmPos: ['center', 'tl', 'tr', 'bl', 'br', 'tile'], textPos: ['top', 'center', 'bottom'],
};
const IMG_NUMS: Record<string, [number, number]> = {
  width: [0, 12000], height: [0, 12000], maxKB: [0, 51200], brightness: [-100, 100], contrast: [-100, 100], saturation: [-100, 100],
  blur: [0, 100], pixelate: [0, 100], border: [0, 50], padding: [0, 50], radius: [0, 50], gray: [0, 1], bw: [0, 1], bgRemove: [0, 1],
};
const IMG_OPS = new Set(['bg_remove', 'bg_fill', 'watermark', 'text', 'max_kb', 'preset', 'resize', 'rotate', 'flip', 'bw', 'gray', 'filter', 'adjust', 'blur', 'pixelate', 'border']);
/** Clamp any (AI / client) edit_image args to safe values; unknown keys and bad values are dropped. */
export function sanitizeEditImageArgs(raw: unknown): EditImageArgs {
  const a = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out: Record<string, string | number> = {};
  for (const [k, vals] of Object.entries(IMG_ENUMS)) if (typeof a[k] === 'string' && vals.includes(a[k] as string)) out[k] = a[k] as string;
  for (const [k, [lo, hi]] of Object.entries(IMG_NUMS)) {
    if (a[k] === undefined || a[k] === '' || a[k] === null) continue;
    const n = Number(a[k]); if (Number.isFinite(n)) out[k] = Math.min(hi, Math.max(lo, Math.round(n)));
  }
  const key = String(a.bgKey ?? '').trim().toLowerCase();
  if (key === 'auto' || key === 'white' || /^#[0-9a-f]{6}$/.test(key)) out.bgKey = key.startsWith('#') ? key.toUpperCase() : key;
  const fill = String(a.bgFill ?? '').trim().toLowerCase();
  if (fill === 'transparent') out.bgFill = fill;
  else if (/^#[0-9a-f]{6}$/.test(fill)) out.bgFill = fill.toUpperCase();
  else if (RE_IMG_COLORS[fill]) out.bgFill = RE_IMG_COLORS[fill];
  const clean = (v: unknown, n: number) => String(v).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);
  if (typeof a.wmText === 'string') out.wmText = clean(a.wmText, 60);
  if (typeof a.text === 'string' && a.text.trim()) out.text = clean(a.text, 80);
  if (typeof a.ops === 'string') { const ops = a.ops.split(',').map(x => x.trim()).filter(x => IMG_OPS.has(x)); if (ops.length) out.ops = [...new Set(ops)].join(','); }
  if (Number.isInteger(a.fileIndex) && Number(a.fileIndex) >= 0) out.fileIndex = Number(a.fileIndex);
  if (!out.ops) {
    // AI args often skip ops: infer them from the fields that are set
    const inf: string[] = [];
    if (out.bgRemove === 1) inf.push('bg_remove'); if (out.bgFill) inf.push('bg_fill'); if (out.wmText !== undefined) inf.push('watermark');
    if (out.text) inf.push('text'); if (out.maxKB) inf.push('max_kb'); if (out.preset) inf.push('preset'); if (out.width && out.height) inf.push('resize');
    if (out.rotate) inf.push('rotate'); if (out.flip) inf.push('flip'); if (out.bw === 1) inf.push('bw'); else if (out.gray === 1) inf.push('gray');
    if (out.filter) inf.push('filter'); if (out.brightness || out.contrast || out.saturation) inf.push('adjust');
    if (out.blur) inf.push('blur'); if (out.pixelate) inf.push('pixelate'); if (out.border || out.padding || out.radius) inf.push('border');
    if (inf.length) out.ops = inf.join(',');
  }
  return out as EditImageArgs;
}

/**
 * Merge a follow-up message into the previous edit_image args (multi-turn):
 * "ab blue karo" after bg remove -> bgFill; "neeche right" after a watermark -> wmPos;
 * "nahi, vintage" after B&W -> filter only; "50 kb me" -> adds maxKB.
 */
export function mergeEditImage(prev: EditImageArgs | undefined, raw: string, s?: string): { args: EditImageArgs; changed: string[] } {
  const n = s ?? normaliseText(raw);
  const base = sanitizeEditImageArgs(prev || {});
  const next = readEditImage(raw, n);
  const prevOps = String(base.ops || '').split(',').filter(Boolean);
  const ops = new Set(prevOps);
  const out: EditImageArgs = { ...base };
  const changed: string[] = [];
  const no = /^\s*(?:no|nahi|nhi|nahin|nai|na|not|galat|arre)\b/.test(n);
  // follow-ups that only make sense with the previous ops
  if (prev && !next.bgFill && ops.has('bg_remove')) {
    const c = n.match(new RegExp(`(#[0-9a-f]{6}\\b|\\b(?:${Object.keys(RE_IMG_COLORS).join('|')})\\b)`));
    if (c && !/\b(watermark|text|likho|border)\b/.test(n)) next.bgFill = c[1].startsWith('#') ? c[1].toUpperCase() : RE_IMG_COLORS[c[1]];
  }
  if (prev && ops.has('watermark') && next.wmText === undefined) { const p = readWmPos(n); if (p) next.wmPos = p; }
  if (prev && ops.has('text') && !next.text) { const p = readTextPos(n); if (p) next.textPos = p; }
  if (no && (next.filter || next.gray || next.bw)) {
    // "nahi, vintage" replaces the earlier colour look
    for (const k of ['bw', 'gray', 'filter'] as const) { delete (out as any)[k]; ops.delete(k); }
  }
  const newOps = String(next.ops || '').split(',').filter(Boolean);
  for (const [k, v] of Object.entries(next)) {
    if (k === 'ops' || k === 'action') continue;
    if ((out as any)[k] !== v) changed.push(k);
    (out as any)[k] = v;
  }
  if (next.bgFill && !newOps.includes('bg_fill')) newOps.push('bg_fill');
  if (next.wmPos && !newOps.includes('watermark') && ops.has('watermark')) changed.push('wmPos');
  if (next.bw) { delete out.gray; ops.delete('gray'); }
  if (next.gray) { delete out.bw; ops.delete('bw'); }
  for (const o of newOps) ops.add(o);
  if (ops.size) out.ops = [...ops].join(',');
  out.action = next.action === 'editor' ? 'editor' : (base.action && !newOps.length && !changed.length ? base.action : 'run');
  return { args: sanitizeEditImageArgs(out), changed: [...new Set(changed)] };
}

/* ---------------- Image Converter ---------------- */

const IMG_SRC_FMT = '(?:jpe?g|png|webp|avif|svg|gif|bmp|ico|icon|favicon)';
const IMG_DST_FMT = '(?:jpe?g|png|webp|avif|ico|icon|favicon)';
const IMG_CONV_ONLY_FMT = '(?:webp|avif|ico|icon|favicon)';
const RE_IMG_PAIR = new RegExp(`\\b${IMG_SRC_FMT}\\s*(?:2|to|->|→|into|in|se|ko|me|mein)\\s*(?:an?\\s+)?${IMG_DST_FMT}\\b`);
const RE_IMG_CONVERT_CMD = new RegExp(`\\b(?:convert|conversion|badlo|badal|change|save|export|banao|bana|turn)\\b.{0,30}\\b(?:${IMG_DST_FMT}|format)\\b`);
const RE_IMG_TARGET_SHORT = new RegExp(`\\b${IMG_CONV_ONLY_FMT}\\s+(?:me|mein|format|convert|banao|bana|karo|kardo|chahiye)\\b`);
const RE_IMG_FORMAT_ASK = /\b(?:image|photo|pic|picture)s?\s+(?:converter|format\s+(?:badlo|badal|change|convert))\b/;

export const readConvertFormat = (s: string): ImageConvertFormat | undefined =>
  pickLast<ImageConvertFormat>(s, [
    [/\bpng\b/, 'png'],
    [/\bjpe?g\b/, 'jpeg'],
    [/\bwebp\b/, 'webp'],
    [/\bavif\b/, 'avif'],
    [/\b(ico|icon|icons|favicon)\b/, 'ico'],
  ]);

export const readConvertQuality = (s: string): 'low' | 'medium' | 'high' | undefined =>
  pickLast<'low' | 'medium' | 'high'>(s, [
    [/\b(low|small|less|kam|light|chhota|chota)\b/, 'low'],
    [/\b(medium|normal|balanced|beech)\b/, 'medium'],
    [/\b(high|hd|best|clear|sharp|full quality|achha|badhiya)\b/, 'high'],
  ]);

export const readConvertBg = (s: string): 'white' | 'black' | 'transparent' | undefined =>
  pickLast<'white' | 'black' | 'transparent'>(s, [
    [/\b(?:white|safed)\s*(?:bg|background|matte)?\b/, 'white'],
    [/\b(?:black|kala)\s*(?:bg|background|matte)?\b/, 'black'],
    [/\btransparent\b/, 'transparent'],
  ]);

export const readIcoSize = (s: string): 'multi' | '32' | '64' | '128' | '256' | undefined => {
  if (/\b(multi|all sizes?|sab size)\b/.test(s)) return 'multi';
  const m = s.match(/\b(32|64|128|256)\s*(?:px|x\1)?\b/);
  return m ? (m[1] as '32' | '64' | '128' | '256') : undefined;
};

/** True when a message explicitly asks to convert image file formats (excluding PDF/edit-image tasks). */
export function isImageFormatConversion(s: string): boolean {
  return RE_IMG_PAIR.test(s) || RE_IMG_CONVERT_CMD.test(s) || RE_IMG_TARGET_SHORT.test(s) || RE_IMG_FORMAT_ASK.test(s)
    || /\b(format\s+(?:badlo|badal|change|convert))\b/.test(s);
}

