/**
 * Client side of the AI tools helper: calls /api/tools/intent and, when the AI
 * is down / not configured / rate-limited, guesses the tool from file types and
 * simple keywords so the user is never stuck.
 */
export type ToolId = 'pdf_to_image' | 'images_to_pdf';

export interface PdfToImageArgs { format: 'jpeg' | 'png'; quality: 'normal' | 'high'; pages: string; fileIndex: number }
export interface ImagesToPdfArgs { pageSize: 'a4' | 'fit'; order: 'as_uploaded' | 'reverse' | 'by_name' }

export type ToolPlan =
  | { tool: 'pdf_to_image'; args: PdfToImageArgs }
  | { tool: 'images_to_pdf'; args: ImagesToPdfArgs };

export type IntentResult =
  | { kind: 'plan'; plan: ToolPlan; source: 'ai' | 'rules' }
  | { kind: 'reply'; message: string; source: 'ai' | 'rules'; offerButtons?: boolean };

export interface FileInfo { name: string; type: string; size: number; pages?: number }

export const isPdfFile = (f: { name: string; type: string }) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
export const isImageFile = (f: { name: string; type: string }) =>
  (f.type || '').startsWith('image/') || /\.(jpe?g|png|webp|gif|heic|heif|bmp)$/i.test(f.name);

/* ---------------- rule engine (works without AI) ---------------- */

const NUM_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20,
  ek: 1, do: 2, teen: 3, tin: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, che: 6, saat: 7, sat: 7, aath: 8, nau: 9, das: 10,
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  pehla: 1, pahla: 1, pehle: 1, pahle: 1, dusra: 2, doosra: 2, dusre: 2, teesra: 3, tisra: 3, teesre: 3, chautha: 4, chauthe: 4, paanchva: 5,
};
const DEV_DIGITS: Record<string, string> = { '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9' };

/** Lowercase, Hindi digits -> 0-9, Hindi words -> latin keywords, ordinals -> numbers. */
export function normaliseText(t: string): string {
  let s = (t || '').toLowerCase().replace(/[०-९]/g, d => DEV_DIGITS[d]);
  const dev: [RegExp, string][] = [
    [/पेज|पृष्ठ|पन्ना|पन्ने/g, ' page '], [/फोटो|फ़ोटो|तस्वीर|चित्र|इमेज|छवि/g, ' photo '], [/पीडीएफ/g, ' pdf '],
    [/उल्टा|उल्टे|उलटा/g, ' reverse '], [/सिर्फ|केवल/g, ' only '], [/और/g, ' and '], [/से/g, ' se '], [/तक/g, ' tak '],
    [/सभी|सारे|सब|पूरा|पूरी/g, ' all '], [/आखिरी|अंतिम|लास्ट/g, ' last '], [/पहला|पहले|पहली/g, ' first '], [/दूसरा|दूसरे|दूसरी/g, ' second '], [/तीसरा|तीसरे|तीसरी/g, ' third '],
    [/बनाओ|बना दो|बनाना|बदलो|कन्वर्ट/g, ' bana '], [/में|मे /g, ' me '],
  ];
  for (const [re, rep] of dev) s = s.replace(re, rep);
  s = s.replace(/\b(\d+)(st|nd|rd|th)\b/g, '$1');
  s = s.replace(/\b(1|one|ek)\s*(?:se|to)\s*/g, '1 to ');
  const ORD = 'first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|pehla|pahla|pehle|pahle|dusra|doosra|dusre|teesra|tisra|teesre|chautha|chauthe|paanchva';
  s = s.replace(new RegExp(`\\b(${ORD})\\b(?=\\s*(?:and|aur|,|or|&|pages?|pg|panna))`, 'g'), w => String(NUM_WORDS[w]));
  // number words only when next to page/pages or a range, to avoid "do" (=give) etc.
  s = s.replace(/\b([a-z]+)\s+(pages?|pg|panna|panne)\b/g, (m, w, pg) => (w in NUM_WORDS ? `${NUM_WORDS[w]} ${pg}` : m));
  s = s.replace(/\b(pages?|pg|panna)\s+(?:no\.?|number|num|#)?\s*([a-z]+)\b/g, (m, pg, w) => (w in NUM_WORDS && w !== 'do' ? `${pg} ${NUM_WORDS[w]}` : m));
  return s.replace(/\s+/g, ' ').trim();
}

function collectPages(text: string): string {
  const parts: string[] = [];
  const re = /(\d+)\s*(?:-|–|—|to|se|till|until|tak)\s*(\d+)|(\d+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m[1] && m[2]) parts.push(`${m[1]}-${m[2]}`);
    else if (m[3]) parts.push(m[3]);
  }
  return parts.length ? [...new Set(parts)].join(',') : 'all';
}

/** Page selection from free text. total = page count of the PDF when known. */
export function pagesFromText(t: string, total?: number): string {
  const s = normaliseText(t);
  const PG = '(?:pages?|pg|panna|panne)';
  if (new RegExp(`\\b(all|every|sab|sabhi|saare|sare|poora|pura|puri|full|whole|entire)\\b\\s*(?:the\\s*)?${PG}?`).test(s) && !/\d/.test(s)) return 'all';

  const odd = /\bodd\b/.test(s), even = /\beven\b/.test(s);
  if ((odd || even) && total) {
    const out: number[] = [];
    for (let i = 1; i <= total; i++) if ((odd && i % 2 === 1) || (even && i % 2 === 0)) out.push(i);
    if (out.length) return out.join(',');
  }
  let m = s.match(new RegExp(`\\blast\\s+(\\d+)\\s*${PG}`));
  if (m && total) { const n = Math.min(total, Number(m[1])); return n > 1 ? `${total - n + 1}-${total}` : String(total); }
  if (new RegExp(`\\blast\\s*${PG}\\b|\\b${PG}\\s*last\\b`).test(s) && total) return String(total);
  m = s.match(new RegExp(`\\bfirst\\s+(\\d+)\\s*${PG}`));
  if (m) return Number(m[1]) > 1 ? `1-${m[1]}` : '1';
  m = s.match(new RegExp(`\\bfrom\\s+${PG}?\\s*(\\d+)\\s*(?:to|-)\\s*(?:the\\s*)?(?:end|last)\\b|\\b(\\d+)\\s*(?:se|to)\\s*(?:end|last|aakhir|akhir)\\b`));
  if (m && total) return `${m[1] || m[2]}-${total}`;

  const before = s.match(new RegExp(`((?:\\d+\\s*(?:-|–|to|se|tak|,|and|aur|&|or)\\s*)*\\d+)\\s*(?:no\\.?\\s*)?${PG}\\b`));
  const kw = s.search(new RegExp(`\\b${PG}\\b`));
  let picked = 'all';
  if (kw >= 0) {
    // numbers after the first "page" word, stopping at words that start a new setting
    const tail = s.slice(kw).split(/\b(?:png|jpe?g|quality|high|normal|format|hd)\b/)[0];
    const after = collectPages(tail);
    const fromBefore = before ? collectPages(before[1]) : 'all';
    if (after !== 'all' && fromBefore !== 'all') picked = [...new Set([...fromBefore.split(','), ...after.split(',')])].join(',');
    else picked = after !== 'all' ? after : fromBefore;
  }
  if (picked === 'all') return 'all';
  if (total) {
    const valid = picked.split(',').filter(p => Number(p.split('-')[0]) <= total);
    return valid.length ? valid.join(',') : 'all';
  }
  return picked;
}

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

function score(res: RegExp[], s: string) { return res.reduce((n, re) => n + (re.test(s) ? 1 : 0), 0); }

/** Rule-based intent (no AI). Also used to apply follow-ups without AI. */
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
    if (!previous) {
      const what = toPdf > toImage ? 'photos' : toImage > toPdf ? 'a PDF' : 'a PDF or photos';
      return { kind: 'reply', source: 'rules', message: `Please attach ${what} with + first, then send your message again.` };
    }
  }
  if (files.length && unsupportedFiles.length === files.length) {
    return { kind: 'reply', source: 'rules', message: `${unsupportedFiles[0].name}: a tool for this file type is coming soon. Right now PDF and photos (JPG, PNG, WebP, GIF, HEIC) are supported.` };
  }
  if (RE_UNSUPPORTED.test(s) && toImage === 0 && toPdf === 0) {
    return { kind: 'reply', source: 'rules', offerButtons: true, message: 'That tool is coming soon. Right now I can do PDF to Image and Images to PDF.' };
  }

  // Decide the tool.
  let tool: ToolPlan['tool'] | null = null;
  const hasPdf = pdfIdx >= 0, hasImg = imgs.length > 0;
  if (hasPdf && !hasImg) tool = toPdf > toImage && toImage === 0 && /\b(combine|merge|join)\b/.test(s) ? null : 'pdf_to_image';
  else if (hasImg && !hasPdf) tool = 'images_to_pdf';
  else if (hasPdf && hasImg) tool = toImage > toPdf ? 'pdf_to_image' : toPdf > toImage ? 'images_to_pdf' : previous?.tool || null;
  else if (previous) tool = previous.tool; // follow-up with no new files

  if (!tool) {
    if (hasPdf && /\b(combine|merge|join)\b/.test(s)) return { kind: 'reply', source: 'rules', offerButtons: true, message: 'Merging PDFs is coming soon. Right now I can turn a PDF into images.' };
    return { kind: 'reply', source: 'rules', offerButtons: true, message: 'Which tool do you want? Pick one below.' };
  }

  if (tool === 'pdf_to_image') {
    const prev = previous?.tool === 'pdf_to_image' ? previous.args : undefined;
    const total = hasPdf ? files[pdfIdx].pages : undefined;
    const pages = pagesFromText(text, total);
    const saysAll = /\b(all|every|sab|sabhi|saare|sare|poora|pura|puri|full|whole|entire)\b/.test(s);
    return {
      kind: 'plan', source: 'rules',
      plan: {
        tool: 'pdf_to_image',
        args: {
          format: /\bpng\b/.test(s) ? 'png' : /\bjpe?g\b/.test(s) ? 'jpeg' : prev?.format || 'jpeg',
          quality: /\b(normal|low|small|less|kam|chhota|chota|light|fast|medium|compress)\b/.test(s) ? 'normal'
            : /\b(high|hd|best|clear|sharp|achha|acha|badhiya|bdhiya|full quality|print)\b/.test(s) ? 'high' : prev?.quality || 'high',
          pages: pages !== 'all' ? pages : saysAll ? 'all' : prev?.pages || 'all',
          fileIndex: pdfIdx,
        },
      },
    };
  }
  const prev = previous?.tool === 'images_to_pdf' ? previous.args : undefined;
  return {
    kind: 'plan', source: 'rules',
    plan: {
      tool: 'images_to_pdf',
      args: {
        pageSize: /\b(fit|same size|same as image|original|asli|image size|photo size|no margin|without margin|full page|full size)\b/.test(s) ? 'fit'
          : /\ba4\b/.test(s) ? 'a4' : prev?.pageSize || 'a4',
        order: /\b(reverse|reversed|ulta|ulte|ulti|opposite|backwards?|last to first|piche se|peeche se)\b/.test(s) ? 'reverse'
          : /\b(by name|name wise|naam se|naam ke|alphabetical|a to z|a-z|sort)\b/.test(s) ? 'by_name'
          : /\b(same order|as uploaded|jaise|wahi order)\b/.test(s) ? 'as_uploaded' : prev?.order || 'as_uploaded',
      },
    },
  };
}

/** Code double-check of whatever plan we got (AI or rules). */
export function checkPlan(plan: ToolPlan, files: FileInfo[]): IntentResult {
  if (plan.tool === 'pdf_to_image') {
    let idx = plan.args.fileIndex;
    if (!(idx >= 0 && idx < files.length && isPdfFile(files[idx]))) idx = files.findIndex(isPdfFile);
    if (idx < 0) return { kind: 'reply', source: 'rules', message: 'PDF to Image needs a PDF file. Attach one with +.' };
    return { kind: 'plan', source: 'rules', plan: { tool: 'pdf_to_image', args: { ...plan.args, fileIndex: idx } } };
  }
  if (!files.some(isImageFile)) return { kind: 'reply', source: 'rules', message: 'Images to PDF needs photos. Attach them with +.' };
  return { kind: 'plan', source: 'rules', plan };
}

export async function askIntent(text: string, files: FileInfo[], previous?: ToolPlan | null): Promise<IntentResult> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 18_000);
    const res = await fetch('/api/tools/intent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: text, files, context: previous || undefined }),
      signal: ctrl.signal,
    }).finally(() => clearTimeout(timer));
    const data = await res.json().catch(() => null);
    if (!data?.success || !data.action) return guessIntent(text, files, previous);
    const { tool, args } = data.action;
    if (tool === 'reply') return { kind: 'reply', source: 'ai', message: String(args?.message || '') };
    if (tool === 'pdf_to_image' || tool === 'images_to_pdf') {
      const checked = checkPlan({ tool, args } as ToolPlan, files);
      return checked.kind === 'plan' ? { ...checked, source: 'ai' } : checked;
    }
    return guessIntent(text, files, previous);
  } catch {
    return guessIntent(text, files, previous);
  }
}

export function describePlan(plan: ToolPlan): string[] {
  if (plan.tool === 'pdf_to_image') {
    const a = plan.args;
    return ['PDF to Image', a.format === 'png' ? 'PNG' : 'JPG', a.quality === 'high' ? 'High' : 'Normal', a.pages === 'all' ? 'All pages' : `Page ${a.pages}`];
  }
  const a = plan.args;
  return ['Images to PDF', a.pageSize === 'a4' ? 'A4' : 'Same as image', a.order === 'reverse' ? 'Reverse order' : a.order === 'by_name' ? 'By name' : 'Same order'];
}

export interface AiTestResult { success: boolean; model?: string; ms?: number; status?: number; code?: string; detail?: string; reply?: string }

/** Runs the server's raw Gemini health check (typed "ai-test" in the chat). */
export async function runAiTest(): Promise<AiTestResult> {
  try {
    const res = await fetch('/api/tools/ai-test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const data = await res.json().catch(() => null);
    if (!data) return { success: false, code: 'BAD_RESPONSE', detail: `Server answered ${res.status} without JSON (old build deployed?).` };
    return data;
  } catch (e: any) {
    return { success: false, code: 'NETWORK', detail: String(e?.message || e) };
  }
}

export function formatAiTest(r: AiTestResult): string {
  const head = r.success ? '✅ AI test passed' : '❌ AI test failed';
  const lines = [head, `Model: ${r.model || 'unknown'}`];
  if (r.ms !== undefined) lines.push(`Time: ${r.ms} ms`);
  if (r.status !== undefined) lines.push(`HTTP status: ${r.status}`);
  if (r.success) lines.push(`Reply: ${r.reply || '(empty)'}`);
  else lines.push(`Error: ${r.code || 'unknown'}`, `Detail: ${r.detail || '-'}`);
  return lines.join('\n');
}
