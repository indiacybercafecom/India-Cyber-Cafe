/**
 * Local multilingual mind + typed iLoveAPI client + IndexedDB vault for /extention.
 * Zero Gemini calls and zero local browser conversion libraries.
 */

export type IloveGroup = 'pdf' | 'img';

export interface IloveToolSpec {
  group: IloveGroup;
  label: string;
  minFiles: number;
  allowUrl?: boolean;
  needsPassword?: boolean;
  needsEmail?: boolean;
}

export interface VaultFileRecord {
  id: string;
  file: File;
  name: string;
  type: string;
  size: number;
  origin: 'upload' | 'output';
  parentIds: string[];
  operation?: string;
  createdAt: number;
}

export interface TimelineEntry {
  id: string;
  fileIds: string[];
  label: string;
  kind: 'upload' | 'output' | 'select';
}

export interface ExtImageItem {
  name: string;
  mime: string;
  size: number;
  blob: Blob;
  url: string;
}

export type ExtMsg =
  | { id: string; role: 'user'; text: string; files: string[] }
  | { id: string; role: 'bot'; text: string }
  | { id: string; role: 'progress'; text: string }
  | { id: string; role: 'pdf'; blob: Blob; name: string }
  | { id: string; role: 'images'; items: ExtImageItem[]; ext: string; base: string }
  | { id: string; role: 'file'; blob: Blob; name: string; meta: string };

export interface ExtDraftFile {
  id: string;
  file: File;
}

export interface ExtVaultState {
  records: Map<string, VaultFileRecord>;
  originalIds: string[];
  timeline: TimelineEntry[];
  cursor: number;
}

export interface ExtSnapshot {
  msgs: ExtMsg[];
  draftFiles: ExtDraftFile[];
  records: VaultFileRecord[];
  originalIds: string[];
  timeline: TimelineEntry[];
  cursor: number;
}

export type LocalMindDecision =
  | { kind: 'test' }
  | { kind: 'help' }
  | { kind: 'undo' }
  | { kind: 'redo' }
  | { kind: 'cancel' }
  | { kind: 'reply'; message: string }
  | { kind: 'select'; fileIds: string[]; message: string }
  | {
      kind: 'run';
      tool: string;
      group: IloveGroup;
      label: string;
      params: Record<string, unknown>;
      fileIds: string[];
      note: string;
    };

export interface IloveOutputItem {
  name: string;
  mime: string;
  size: number;
  blob: Blob;
}

export interface IloveRunPayload {
  tool: string;
  group: IloveGroup;
  label: string;
  downloadName: string;
  isZip: boolean;
  zipBlob?: Blob;
  message?: string;
  outputs: IloveOutputItem[];
}

export const SLASH_COMMANDS = [
  { cmd: '/ilovepdf', desc: 'All 20 PDF + 11 Image + Signature API tools' },
];

export const HINTS = [
  'High quality',
  '/ilovepdf compress pdf',
  '/ilovepdf remove background',
  '/ilovepdf word to pdf',
  '/ilovepdf pdf to jpg',
  '/ilovepdf merge pdf',
  '/ilovepdf split 1-3',
  '/ilovepdf short summary hindi me',
  '/ilovepdf translate to hindi',
  '/ilovepdf pdf to markdown',
  '/ilovepdf resize 800x600',
  '/ilovepdf upscale 4x',
  '/ilovepdf blur face',
  '/ilovepdf repair image',
  '/ilovepdf html to pdf https://example.com',
  '/ilovepdf protect password 1234',
  '/ilovepdf sign name@gmail.com name Rahul',
];

export const SUGGESTIONS = [
  '/ilovepdf pdf to jpg',
  '/ilovepdf compress pdf',
  '/ilovepdf protect pdf password 1234',
  '/ilovepdf unlock pdf password 1234',
  '/ilovepdf remove background',
  '/ilovepdf merge pdf',
  '/ilovepdf split pdf 1-3',
  '/ilovepdf short summary hindi me',
  '/ilovepdf translate to hindi',
  '/ilovepdf pdf to markdown',
  '/ilovepdf upscale 4x',
  '/ilovepdf repair image',
];

/** All 32 iLoveAPI tools (20 PDF + 11 Image + 1 Signature). */
export const ILOVE_TOOLS: Record<string, IloveToolSpec> = {
  // 20 PDF tools
  compress: { group: 'pdf', label: 'Compress PDF', minFiles: 1 },
  merge: { group: 'pdf', label: 'Merge PDF', minFiles: 2 },
  split: { group: 'pdf', label: 'Split PDF', minFiles: 1 },
  officepdf: { group: 'pdf', label: 'Office to PDF', minFiles: 1 },
  pdfjpg: { group: 'pdf', label: 'PDF to JPG', minFiles: 1 },
  imagepdf: { group: 'pdf', label: 'Images to PDF', minFiles: 1 },
  pdfocr: { group: 'pdf', label: 'OCR PDF', minFiles: 1 },
  pdfmarkdown: { group: 'pdf', label: 'PDF to Markdown', minFiles: 1 },
  extract: { group: 'pdf', label: 'Extract Text', minFiles: 1 },
  summarize: { group: 'pdf', label: 'AI Summarize', minFiles: 1 },
  translate: { group: 'pdf', label: 'Translate PDF', minFiles: 1 },
  watermark: { group: 'pdf', label: 'Watermark PDF', minFiles: 1 },
  pagenumber: { group: 'pdf', label: 'Add Page Numbers', minFiles: 1 },
  rotate: { group: 'pdf', label: 'Rotate PDF', minFiles: 1 },
  protect: { group: 'pdf', label: 'Protect PDF', minFiles: 1, needsPassword: true },
  unlock: { group: 'pdf', label: 'Unlock PDF', minFiles: 1 },
  repair: { group: 'pdf', label: 'Repair PDF', minFiles: 1 },
  pdfa: { group: 'pdf', label: 'PDF to PDF/A', minFiles: 1 },
  validatepdfa: { group: 'pdf', label: 'Validate PDF/A', minFiles: 1 },
  htmlpdf: { group: 'pdf', label: 'HTML to PDF', minFiles: 0, allowUrl: true },
  // 11 Image tools
  compressimage: { group: 'img', label: 'Compress Image', minFiles: 1 },
  resizeimage: { group: 'img', label: 'Resize Image', minFiles: 1 },
  cropimage: { group: 'img', label: 'Crop Image', minFiles: 1 },
  convertimage: { group: 'img', label: 'Convert Image', minFiles: 1 },
  rotateimage: { group: 'img', label: 'Rotate Image', minFiles: 1 },
  watermarkimage: { group: 'img', label: 'Watermark Image', minFiles: 1 },
  removebackgroundimage: { group: 'img', label: 'Remove Background', minFiles: 1 },
  upscaleimage: { group: 'img', label: 'Upscale Image', minFiles: 1 },
  blurfaceimage: { group: 'img', label: 'Blur Faces', minFiles: 1 },
  repairimage: { group: 'img', label: 'Repair Image', minFiles: 1 },
  htmlimage: { group: 'img', label: 'HTML to Image', minFiles: 0, allowUrl: true },
  // 1 Signature API
  sign: { group: 'pdf', label: 'Signature Request', minFiles: 1, needsEmail: true },
};

const LANG_MAP: Array<[RegExp, string, string]> = [
  [/\b(hindi|hinglish|hndi)\b|हिंदी|हिन्दी/i, 'hi', 'hin'],
  [/\b(english|eng|angrezi|angreji|inglish)\b|अंग्रेजी|इंग्लिश/i, 'en', 'eng'],
  [/\b(marathi|mr)\b|मराठी/i, 'mr', 'mar'],
  [/\b(gujarati|gujrati|gu)\b|गुजराती/i, 'gu', 'guj'],
  [/\b(tamil|ta)\b|तमिल/i, 'ta', 'tam'],
  [/\b(telugu|te)\b|तेलुगु/i, 'te', 'tel'],
  [/\b(bengali|bangla|bn)\b|बंगाली/i, 'bn', 'ben'],
  [/\b(punjabi|pa)\b|पंजाबी/i, 'pa', 'pan'],
  [/\b(urdu|ur)\b|उर्दू/i, 'ur', 'urd'],
  [/\b(kannada|kn)\b|कन्नड़/i, 'kn', 'kan'],
  [/\b(malayalam|ml)\b|मलयालम/i, 'ml', 'mal'],
  [/\b(spanish|espanol|es)\b/i, 'es', 'spa'],
  [/\b(french|francais|fr)\b/i, 'fr', 'fra'],
  [/\b(german|deutsch|de)\b/i, 'de', 'deu'],
  [/\b(arabic|ar)\b/i, 'ar', 'ara'],
  [/\b(chinese|zh)\b/i, 'zh', 'chi_sim'],
  [/\b(japanese|ja)\b/i, 'ja', 'jpn'],
  [/\b(russian|ru)\b/i, 'ru', 'rus'],
];

export const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
export const baseName = (n: string) => String(n || 'file').replace(/\.[^.]+$/, '') || 'file';

export function fmtSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const isPdfFile = (f: File) =>
  f.type === 'application/pdf' || /\.pdf$/i.test(f.name || '');

export const isImageFile = (f: File) =>
  (f.type || '').startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp|tiff?|heic)$/i.test(f.name || '');

export const isOfficeFile = (f: File) =>
  /\.(docx?|xlsx?|pptx?|odt|ods|odp|rtf)$/i.test(f.name || '');

export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name || 'download';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function base64ToBlob(b64: string, mime: string): Blob {
  const bin = atob(b64 || '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime || 'application/octet-stream' });
}

/* ================= Vault Helpers ================= */

export function createEmptyVault(): ExtVaultState {
  return { records: new Map(), originalIds: [], timeline: [], cursor: -1 };
}

export function currentActiveIds(v: ExtVaultState): string[] {
  const cur = v.timeline[v.cursor];
  if (cur?.fileIds.length) {
    const valid = cur.fileIds.filter(id => v.records.has(id));
    if (valid.length) return valid;
  }
  const all = Array.from(v.records.keys());
  return all.length ? [all[all.length - 1]] : [];
}

export function hydrateRecords(v: ExtVaultState, ids: string[]): VaultFileRecord[] {
  return ids.map(id => v.records.get(id)).filter((r): r is VaultFileRecord => Boolean(r));
}

function pushTimeline(v: ExtVaultState, fileIds: string[], label: string, kind: TimelineEntry['kind']) {
  const next = v.timeline.slice(0, Math.max(0, v.cursor + 1));
  next.push({ id: uid(), fileIds: fileIds.slice(), label, kind });
  v.timeline = next;
  v.cursor = next.length - 1;
}

export function registerUploads(v: ExtVaultState, items: ExtDraftFile[]): string[] {
  const ids: string[] = [];
  const now = Date.now();
  for (const a of items) {
    if (!v.records.has(a.id)) {
      v.records.set(a.id, {
        id: a.id,
        file: a.file,
        name: a.file.name,
        type: a.file.type || '',
        size: a.file.size || 0,
        origin: 'upload',
        parentIds: [],
        createdAt: now,
      });
    }
    ids.push(a.id);
  }
  v.originalIds = Array.from(new Set([...v.originalIds, ...ids]));
  pushTimeline(
    v,
    ids,
    items.length === 1 ? `Uploaded ${items[0].file.name}` : `Uploaded ${items.length} files`,
    'upload',
  );
  return ids;
}

export function registerOutputs(
  v: ExtVaultState,
  files: File[],
  parentIds: string[],
  opLabel: string,
): string[] {
  if (!files.length) return [];
  const ids: string[] = [];
  const now = Date.now();
  for (const f of files) {
    const id = uid();
    v.records.set(id, {
      id,
      file: f,
      name: f.name,
      type: f.type || '',
      size: f.size || 0,
      origin: 'output',
      parentIds: parentIds.slice(),
      operation: opLabel,
      createdAt: now,
    });
    ids.push(id);
  }
  pushTimeline(v, ids, opLabel, 'output');
  return ids;
}

export function selectTimelineIds(v: ExtVaultState, fileIds: string[], label: string): void {
  pushTimeline(v, fileIds, label, 'select');
}

function latestUploadIds(v: ExtVaultState): string[] {
  const ups = Array.from(v.records.values()).filter(r => r.origin === 'upload');
  if (!ups.length) return [];
  const latestAt = ups[ups.length - 1].createdAt;
  return ups.filter(r => r.createdAt === latestAt).map(r => r.id);
}

function previousOutputIds(v: ExtVaultState): string[] {
  for (let i = v.cursor - 1; i >= 0; i--) {
    const step = v.timeline[i];
    if (step?.fileIds.length) {
      const valid = step.fileIds.filter(id => v.records.has(id));
      if (valid.length) return valid;
    }
  }
  return [];
}

/* ================= Local Multilingual Mind (Zero Gemini) ================= */

export function stripSlashPrefix(raw: string): { hadSlash: boolean; body: string } {
  const m = String(raw || '').trim().match(/^\/ilovepdf(?:\s+([\s\S]*))?$/i);
  return m ? { hadSlash: true, body: (m[1] || '').trim() } : { hadSlash: false, body: String(raw || '').trim() };
}

function normalizeText(s: string): string {
  return String(s || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\bcompres+\b|\bcomprs\b|\bkompres\b/gi, 'compress')
    .replace(/\bmarg[ea]\b|\bmerj\b/gi, 'merge')
    .replace(/\bsplit+e?\b|\bsplti\b/gi, 'split')
    .replace(/\bprotact\b|\bprotec\b|\bprotekt\b/gi, 'protect')
    .replace(/\bunlok\b|\bunloc\b/gi, 'unlock')
    .replace(/\brotat\b|\brotet\b/gi, 'rotate')
    .replace(/\bwatrmark\b|\bwatermrk\b/gi, 'watermark')
    .replace(/\bresiz\b|\brisize\b/gi, 'resize')
    .replace(/\bupcale\b|\bupscal\b|\bupskel\b/gi, 'upscale')
    .replace(/\bbackgrond\b|\bbackgound\b|\bbakground\b/gi, 'background')
    .replace(/\bremuv\b|\bremov\b|\bremve\b/gi, 'remove')
    .replace(/\bsumary\b|\bsummery\b|\bsummriz\b/gi, 'summary')
    .replace(/\btranslat\b|\btranslet\b/gi, 'translate')
    .replace(/\bmarkdwn\b|\bmarkdon\b/gi, 'markdown')
    .replace(/\brepar\b|\bripair\b/gi, 'repair')
    .replace(/\bsignatur\b|\bsignatue\b/gi, 'signature')
    .replace(/\bpasswrd\b|\bpasword\b|\bpaswrd\b/gi, 'password')
    .replace(/\bpichh?l[ia]\b/gi, 'previous')
    .replace(/\bpuran[ia]\b|\bpahl[ae]\b|\bpehl[ae]\b|\boriganal\b|\borignal\b/gi, 'original');
}

function detectLang(raw: string): { iso2: string; iso3: string } | null {
  for (const [re, iso2, iso3] of LANG_MAP) {
    if (re.test(raw)) return { iso2, iso3 };
  }
  return null;
}

function parseUrl(raw: string): string {
  const full = raw.match(/https?:\/\/[^\s"'<>]+/i);
  if (full) return full[0];
  const bare = raw.match(/\b((?:[a-z0-9-]+\.)+(?:com|in|org|net|io|co|ai|gov|edu|dev|app|me|xyz|info)(?:\/[^\s"'<>]*)?)\b/i);
  if (bare) {
    const idx = raw.indexOf(bare[1]);
    if (!/@/.test(raw.slice(Math.max(0, idx - 10), idx + bare[1].length))) {
      return `https://${bare[1]}`;
    }
  }
  return '';
}

export function parseLocalMind(rawInput: string, activeIds: string[], vault: ExtVaultState): LocalMindDecision {
  const { hadSlash, body } = stripSlashPrefix(rawInput);
  const trimmed = body.trim();
  const compact = trimmed.toLowerCase().replace(/\s+/g, '');

  if (compact === 'ilovepdf-test' || (!hadSlash && compact === 'test')) {
    return { kind: 'test' };
  }
  if (!trimmed) return { kind: 'help' };

  const q = normalizeText(trimmed);

  if (/^(undo|undo karo|wapas jao|piche jao|go back|revert|ye nahi karna tha|don't do that|galat|undo it)\b|वापस जाओ|पीछे जाओ|गलत/i.test(q)) {
    return { kind: 'undo' };
  }
  if (/^(redo|redo karo|aage jao|go forward)\b|आगे जाओ/i.test(q)) {
    return { kind: 'redo' };
  }
  if (/^(cancel|ruko|stop|band karo|mat karo)\b|रुको|बंद करो/i.test(q)) {
    return { kind: 'cancel' };
  }
  if (/^(hi|hello|hey|namaste|hlo|help|kya kar sakte ho|commands|tools)\b|नमस्ते|मदद/i.test(q)) {
    return { kind: 'help' };
  }

  let targetIds = activeIds;
  let note = '';
  if (/\b(original|uploaded|first)\b|पहले|ओरिजिनल|पुरानी|जो मैंने अपलोड/i.test(q)) {
    const orig = latestUploadIds(vault);
    if (orig.length) {
      targetIds = orig;
      note = 'Using your original uploaded file.';
    }
  } else if (/\b(previous|earlier|back)\b|पिछली|पिछला/i.test(q)) {
    const prev = previousOutputIds(vault);
    if (prev.length) {
      targetIds = prev;
      note = 'Using the previous file from chat history.';
    }
  }

  const recs = hydrateRecords(vault, targetIds);
  const allRecs = Array.from(vault.records.values());
  const hasImg = recs.some(r => isImageFile(r.file));
  const hasPdf = recs.some(r => isPdfFile(r.file));
  const hasOffice = recs.some(r => isOfficeFile(r.file));
  const url = parseUrl(trimmed);
  const emailMatch = trimmed.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  const lang = detectLang(trimmed);

  if (
    note &&
    !/\b(compress|merge|split|pdf|jpg|png|webp|gif|ocr|markdown|summary|summarize|translate|watermark|page\s*number|rotate|protect|unlock|repair|html|resize|crop|convert|remove|background|upscale|blur|face|sign|extract|office|word|excel|ppt)\b/i.test(q)
  ) {
    return { kind: 'select', fileIds: targetIds, message: `${note} Tell me what to do next.` };
  }

  const makeRun = (tool: string, params: Record<string, unknown> = {}, fileIds = targetIds): LocalMindDecision => ({
    kind: 'run',
    tool,
    group: ILOVE_TOOLS[tool].group,
    label: ILOVE_TOOLS[tool].label,
    params,
    fileIds,
    note,
  });

  // 1. Signature API
  if (/\b(sign|signature|esign|e-sign)\b|साइन|हस्ताक्षर/i.test(q)) {
    const p: Record<string, unknown> = {};
    if (emailMatch) p.signer_email = emailMatch[0];
    const nm = trimmed.match(/\bname\s+([A-Za-z][A-Za-z .]{1,40}?)(?=\s+(?:email|page|pages|pos|position|subject|right|left|center|top|bottom)|$)/i);
    if (nm?.[1]) p.signer_name = nm[1].trim();
    const pg = trimmed.match(/\bpages?\s+(\d+(?:-\d+)?(?:,\d+)*)\b/i);
    if (pg?.[1]) p.pages = pg[1];
    const pos = trimmed.match(/\b(right\s+bottom|bottom\s+right|left\s+bottom|bottom\s+left|right\s+top|top\s+right|left\s+top|top\s+left|center)\b/i);
    if (pos?.[1]) p.position = pos[1].toLowerCase().replace(/\s+/g, ' ');
    const sb = trimmed.match(/\bsubject\s+["']?([^"']{2,100})["']?$/i);
    if (sb?.[1]) p.subject = sb[1].trim();
    return makeRun('sign', p);
  }

  // 2. HTML to Image / HTML to PDF
  if (/\bhtml\s*(?:to|2|se)\s*(?:img|image|jpg|jpeg|png|photo)\b|\bweb(?:page|site)?\s*(?:to|2)\s*(?:img|image|jpg|png|screenshot)\b|\bscreenshot\b/i.test(q)) {
    return makeRun('htmlimage', url ? { url } : {}, []);
  }
  if (/\bhtml\s*(?:to|2|se)\s*pdf\b|\bweb(?:page|site)?\s*(?:to|2)\s*pdf\b|\bwebsite\s*pdf\b/i.test(q)) {
    return makeRun('htmlpdf', url ? { url } : {}, []);
  }

  // 3. AI Summarize / Translate / PDF to Markdown
  if (/\b(summarize|summarise|summary|saar|saransh|short\s*kar|brief)\b|सारांश|समरी/i.test(q)) {
    const p: Record<string, unknown> = {};
    if (lang) p.language = lang.iso2;
    if (/\b(short|chhoti|chota|brief|concise)\b|छोटी/i.test(q)) p.length = 'short';
    else if (/\b(long|detail|detailed|badi|vistar)\b|विस्तार/i.test(q)) p.length = 'long';
    else if (/\bmedium\b/i.test(q)) p.length = 'medium';
    return makeRun('summarize', p);
  }
  if (/\b(translate|translation|anuvad|bhasha\s*badlo)\b|अनुवाद|ट्रांसलेट/i.test(q)) {
    return makeRun('translate', lang ? { language: lang.iso2 } : {});
  }
  if (/\b(markdown|\.md\b|md\s*me|md\s*mein|to\s*md)\b|मार्कडाउन/i.test(q)) {
    return makeRun('pdfmarkdown');
  }

  // 4. Image tools
  if (/\b(remove\s*(?:bg|background)|bg\s*(?:remove|hatao|hatado|clear|saaf)|background\s*(?:remove|hatao|hatado|saaf|hata|nikalo)|transparent)\b|बैकग्राउंड\s*हटा|बैकग्राउंड\s*साफ/i.test(q)) {
    return makeRun('removebackgroundimage');
  }
  if (/\b(upscale|enhance|hd\s*karo|hd\s*banao|quality\s*badhao|resolution\s*badhao|clear\s*karo|2\s*x|4\s*x)\b|क्वालिटी\s*बढ़ा|एचडी/i.test(q)) {
    return makeRun('upscaleimage', { multiplier: /\b4\s*x\b|\b4\s*times\b|\b4\s*guna\b/i.test(q) ? 4 : 2 });
  }
  if (/\b(blur\s*faces?|face\s*blur|chehra\s*(?:blur|chhupao|hide)|faces?\s*(?:hide|chhupao|blur))\b|चेहरा\s*ब्लर|चेहरे\s*छुपा/i.test(q)) {
    return makeRun('blurfaceimage');
  }
  if (/\b(repair|fix|theek\s*karo|thik\s*karo|sahi\s*karo|corrupt|damaged)\b|रिपेयर|ठीक\s*करो/i.test(q)) {
    if (/\b(img|image|photo|pic|jpg|jpeg|png|webp)\b|फोटो|इमेज/i.test(q) || (hasImg && !hasPdf)) {
      return makeRun('repairimage');
    }
    return makeRun('repair');
  }
  if (/\b(resize|dimension|pixels?|px)\b|साइज\s*बदलो|रिसाइज/i.test(q)) {
    const wh = trimmed.match(/\b(\d{2,4})\s*[x×*]\s*(\d{2,4})\b/i);
    const pct = trimmed.match(/\b(\d{1,3})\s*%/);
    if (wh) return makeRun('resizeimage', { resize_mode: 'pixels', pixels_width: Number(wh[1]), pixels_height: Number(wh[2]) });
    if (pct) return makeRun('resizeimage', { resize_mode: 'percentage', percentage: Number(pct[1]) });
    return { kind: 'reply', message: 'Please tell the target size for Resize Image, e.g. "/ilovepdf resize 800x600" or "/ilovepdf resize 50%".' };
  }
  if (/\b(crop|kaato|kato|trim)\b|क्रॉप|काटो/i.test(q)) {
    const p: Record<string, unknown> = {};
    const w = trimmed.match(/\bw(?:idth)?\s*[:=]?\s*(\d{1,4})\b/i);
    const h = trimmed.match(/\bh(?:eight)?\s*[:=]?\s*(\d{1,4})\b/i);
    const x = trimmed.match(/\bx\s*[:=]?\s*(\d{1,4})\b/i);
    const y = trimmed.match(/\by\s*[:=]?\s*(\d{1,4})\b/i);
    if (w) p.width = Number(w[1]);
    if (h) p.height = Number(h[1]);
    if (x) p.x = Number(x[1]);
    if (y) p.y = Number(y[1]);
    if (!Object.keys(p).length) {
      return { kind: 'reply', message: 'Please include crop dimensions, e.g. "/ilovepdf crop x 0 y 0 width 500 height 500".' };
    }
    return makeRun('cropimage', p);
  }
  if ((hasImg && !hasPdf) || /\b(png|jpg|jpeg|webp|gif)\s*(?:to|2|se)\s*(png|jpg|jpeg|webp|gif)\b/i.test(q)) {
    const toM = trimmed.match(/\b(?:to|2|in|into|me|mein|banao)\s*(jpg|jpeg|png|webp|gif)\b|\b(jpg|jpeg|png|webp|gif)\s*(?:me|mein|banao|karo)\b/i);
    const fmt = (toM?.[1] || toM?.[2] || '').toLowerCase();
    if (fmt && !/\bpdf\b/i.test(q)) {
      return makeRun('convertimage', { to: fmt === 'jpeg' ? 'jpg' : fmt });
    }
  }

  // 5. PDF <-> Image / Office / OCR / PDF/A / Extract
  if (/\b(pdf\s*(?:to|2|se)\s*(?:jpg|jpeg|img|image|images|photo|photos)|images?\s*nikalo|photo\s*banao|jpg\s*banao|page\s*photo)\b|पीडीएफ\s*से\s*(?:फोटो|इमेज)/i.test(q)) {
    return makeRun('pdfjpg', { pdfjpg_mode: /\bextract\b/i.test(q) ? 'extract' : 'pages' });
  }
  if (/\b((?:jpg|jpeg|png|img|image|images|photo|photos)\s*(?:to|2|se)\s*pdf)\b|फोटो\s*से\s*पीडीएफ|इमेज\s*से\s*पीडीएफ/i.test(q)) {
    const p: Record<string, unknown> = {};
    if (/\blandscape\b/i.test(q)) p.orientation = 'landscape';
    else if (/\bportrait\b/i.test(q)) p.orientation = 'portrait';
    if (/\ba4\b/i.test(q)) p.pagesize = 'A4';
    else if (/\bletter\b/i.test(q)) p.pagesize = 'letter';
    else if (/\bfit\b/i.test(q)) p.pagesize = 'fit';
    return makeRun('imagepdf', p);
  }
  if (/\b((?:word|doc|docx|excel|xls|xlsx|ppt|pptx|powerpoint|office)\s*(?:to|2|se)\s*pdf)\b/i.test(q) || (hasOffice && /\bto\s*pdf|pdf\s*banao\b/i.test(q))) {
    return makeRun('officepdf');
  }
  if (/\b(ocr|searchable|scan\s*(?:to\s*text|text))\b|ओसीआर/i.test(q)) {
    const langs = LANG_MAP.filter(([re]) => re.test(trimmed)).map(x => x[2]);
    return makeRun('pdfocr', langs.length ? { ocr_languages: langs } : {});
  }
  if (/\b(validate\s*pdf\/?a|check\s*pdf\/?a|verify\s*pdf\/?a)\b/i.test(q)) {
    return makeRun('validatepdfa');
  }
  if (/\bpdf\s*\/?\s*a\b/i.test(q)) {
    return makeRun('pdfa');
  }
  if (/\b(extract\s*text|text\s*(?:nikalo|extract|padho|read)|get\s*text|read\s*text)\b|टेक्स्ट\s*निकाल/i.test(q)) {
    return makeRun('extract');
  }

  // 6. Merge / Split
  if (/\b(merge|combine|jodo|jod\s*do|ek\s*sath|mila\s*do|attach\s*karo|join)\b|मर्ज|जोड़ो|एक\s*साथ/i.test(q)) {
    const mergeIds = recs.length >= 2 ? targetIds : allRecs.slice(-2).map(r => r.id);
    return makeRun('merge', {}, mergeIds);
  }
  if (/\b(split|alag\s*karo|tod\s*do|divide|separate|kat\s*do|cut)\b|स्प्लिट|अलग\s*करो|तोड़ो/i.test(q)) {
    const fixed = trimmed.match(/\bevery\s+(\d+)\s*pages?\b/i);
    const range = trimmed.match(/\b(\d+\s*-\s*\d+(?:\s*,\s*\d+(?:\s*-\s*\d+)?)*)\b/);
    const p: Record<string, unknown> = {};
    if (fixed) {
      p.split_mode = 'fixed_range';
      p.fixed_range = Number(fixed[1]);
    } else if (range) {
      p.split_mode = 'ranges';
      p.ranges = range[1].replace(/\s+/g, '');
    }
    return makeRun('split', p);
  }

  // 7. Unlock / Protect
  if (/\b(unlock|password\s*(?:hatao|hatado|remove|kholo|hata|nikalo)|remove\s*password|decrypt|open\s*lock)\b|अनलॉक|पासवर्ड\s*हटा|ताला\s*खोल/i.test(q)) {
    const pw = trimmed.match(/\b(?:password|pass|pw|pwd|pin|code)\s*[:=]?\s*([^\s]+)/i);
    return makeRun('unlock', pw?.[1] ? { password: pw[1] } : {});
  }
  if (/\b(protect|lock|encrypt|password\s*(?:lagao|laga\s*do|set|add|daalo|rakh))\b|लॉक|पासवर्ड\s*लगा|सुरक्षित/i.test(q)) {
    const pw = trimmed.match(/\b(?:password|pass|pw|pwd|pin|code)\s*[:=]?\s*([^\s]+)/i);
    return makeRun('protect', pw?.[1] ? { password: pw[1] } : {});
  }

  // 8. Page numbers / Watermark
  if (/\b(page\s*numbers?|numbering|pg\s*no|page\s*no|number\s*lagao)\b|पेज\s*नंबर/i.test(q)) {
    const p: Record<string, unknown> = {};
    if (/\btop\b|ऊपर/i.test(q)) p.vertical_position = 'top';
    else if (/\bbottom\b|नीचे/i.test(q)) p.vertical_position = 'bottom';
    if (/\bleft\b|बाएं/i.test(q)) p.horizontal_position = 'left';
    else if (/\bright\b|दाएं/i.test(q)) p.horizontal_position = 'right';
    else if (/\b(center|middle|beech)\b|बीच/i.test(q)) p.horizontal_position = 'center';
    return makeRun('pagenumber', p);
  }
  if (/\bwatermark\b|वॉटरमार्क/i.test(q)) {
    const quoted = trimmed.match(/["']([^"']{1,80})["']/);
    const afterWm = trimmed.match(/\bwatermark\s+(?:text\s+|lagao\s+|add\s+)?(.{1,60})$/i);
    const txt = (quoted?.[1] || afterWm?.[1] || '').trim();
    return makeRun(hasImg && !hasPdf ? 'watermarkimage' : 'watermark', txt ? { text: txt } : {});
  }

  // 9. Rotate
  if (/\b(rotate|turn|ghumao|ghuma\s*do|seedha|sidha|ulta|tilt)\b|घुमाओ|रोटेट|सीधा|उल्टा/i.test(q)) {
    let angle = 90;
    if (/\b180\b|\bulta\b|upside\s*down|उल्टा/i.test(q)) angle = 180;
    else if (/\b270\b|\bleft\b|anticlockwise|बाएं/i.test(q)) angle = 270;
    const isImgTarget = (hasImg && !hasPdf) || /\b(img|image|photo|pic)\b|फोटो|इमेज/i.test(q);
    return makeRun(isImgTarget ? 'rotateimage' : 'rotate', { rotate: angle });
  }

  // 10. Compress
  if (/\b(compress|reduce|smaller|size\s*(?:kam|chhota|ghatao|low)|chhota\s*karo|kam\s*karo|mb\s*kam|kb\s*kam|shrink|optimiz\w*)\b|कंप्रेस|छोटा|कम\s*करो|साइज\s*कम/i.test(q)) {
    const isImgTarget = /\b(img|image|photo|pic|jpg|jpeg|png|webp)\b|फोटो|इमेज/i.test(q) || (hasImg && !hasPdf && !/\bpdf\b/i.test(q));
    if (isImgTarget) return makeRun('compressimage');
    const level = /\b(extreme|max|maximum|zyada|heavy|bahut\s*kam|bahut\s*chhota)\b/i.test(q)
      ? 'extreme'
      : /\b(low|light|halka|mild)\b/i.test(q)
        ? 'low'
        : 'recommended';
    return makeRun('compress', { compression_level: level });
  }

  if (url && !recs.length) {
    return makeRun('htmlpdf', { url }, []);
  }

  return {
    kind: 'reply',
    message:
      'I did not recognize that iLoveAPI command yet. Try things like: "compress pdf", "merge pdf", "pdf to jpg", "remove background", "upscale 4x", "short summary hindi me", "translate to hindi", "pdf to markdown", "repair image", "html to pdf https://example.com", or "sign name@gmail.com name Rahul".',
  };
}

/* ================= iLoveAPI Backend Proxy Calls (Zero Gemini) ================= */

export async function runIloveHealthTest(): Promise<string> {
  const res = await fetch('/api/ilovepdf/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  const r = await res.json().catch(() => null);
  if (!r) return `❌ Server answered ${res.status} without JSON.`;
  const lines = [
    r.pdf?.ok && r.img?.ok ? '✅ iLoveAPI test passed' : '❌ iLoveAPI test failed',
    `Total time: ${r.ms ?? 0} ms`,
  ];
  if (r.config) {
    lines.push(
      `Keys: public=${r.config.publicKeySet ? 'set' : 'MISSING'}, secret=${r.config.secretKeySet ? 'set' : 'missing'}`,
      `Region: ${r.config.region} · Tools: ${Object.keys(ILOVE_TOOLS).length}`,
    );
  }
  const fmtP = (lbl: string, p?: { ok?: boolean; ms?: number; status?: number; server?: string; remainingCredits?: number; error?: string; code?: string }) => {
    if (!p) return;
    if (p.ok) {
      const cr = p.remainingCredits !== undefined ? ` · credits: ${p.remainingCredits}` : '';
      const srv = p.server ? ` · ${p.server}` : '';
      lines.push(`✅ ${lbl}: ok (${p.ms ?? 0} ms, HTTP ${p.status ?? 200}${srv}${cr})`);
    } else {
      lines.push(`❌ ${lbl}: ${p.error || p.code || 'failed'}`);
    }
  };
  fmtP('iLovePDF', r.pdf);
  fmtP('iLoveIMG', r.img);
  return lines.join('\n');
}

export async function runIloveTask(
  tool: string,
  params: Record<string, unknown>,
  files: VaultFileRecord[],
  signal?: AbortSignal,
): Promise<{ ok: true; data: IloveRunPayload } | { ok: false; error: string }> {
  const form = new FormData();
  form.append('plan', JSON.stringify({ tool, params }));
  for (const rec of files) {
    form.append('files', rec.file, rec.name);
  }
  const res = await fetch('/api/ilovepdf/run', {
    method: 'POST',
    body: form,
    signal,
  });
  const raw = await res.json().catch(() => ({}));
  if (!res.ok || !raw?.success) {
    return { ok: false, error: String(raw?.error || 'iLoveAPI could not finish that task.') };
  }
  const outputs: IloveOutputItem[] = (Array.isArray(raw.outputs) ? raw.outputs : []).map((o: Record<string, unknown>) => ({
    name: String(o?.name || 'output'),
    mime: String(o?.mime || 'application/octet-stream'),
    size: Number(o?.size) || 0,
    blob: base64ToBlob(String(o?.base64 || ''), String(o?.mime || 'application/octet-stream')),
  }));
  const zipBlob =
    raw.isZip && typeof raw.zipBase64 === 'string' && raw.zipBase64.length > 0
      ? base64ToBlob(raw.zipBase64, 'application/zip')
      : undefined;
  return {
    ok: true,
    data: {
      tool: String(raw.tool || tool),
      group: raw.group === 'img' ? 'img' : 'pdf',
      label: String(raw.label || ILOVE_TOOLS[tool]?.label || 'iLoveAPI'),
      downloadName: String(raw.downloadName || 'ilovepdf-output'),
      isZip: Boolean(raw.isZip),
      zipBlob,
      message: typeof raw.message === 'string' && raw.message.trim() ? raw.message.trim() : undefined,
      outputs,
    },
  };
}

/* ================= IndexedDB Snapshot Persistence ================= */

const DB_NAME = 'icc_ilovepdf_ext_v1';
const STORE_NAME = 'state';
const STATE_KEY = 'chat_snapshot';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('No IndexedDB'));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveExtChat(snapshot: ExtSnapshot): Promise<void> {
  try {
    const db = await openDb();
    const safeMsgs = snapshot.msgs
      .filter(m => m.role !== 'progress')
      .map(m =>
        m.role === 'images'
          ? {
              id: m.id,
              role: 'images' as const,
              ext: m.ext,
              base: m.base,
              items: m.items.map(({ name, mime, size, blob }) => ({ name, mime, size, blob })),
            }
          : m,
      );
    await new Promise<void>((res, rej) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(
        {
          msgs: safeMsgs,
          draftFiles: snapshot.draftFiles,
          records: snapshot.records,
          originalIds: snapshot.originalIds,
          timeline: snapshot.timeline,
          cursor: snapshot.cursor,
        },
        STATE_KEY,
      );
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  } catch {
    /* ignore private-mode or quota errors */
  }
}

export async function loadExtChat(): Promise<ExtSnapshot | null> {
  try {
    const db = await openDb();
    const data = await new Promise<ExtSnapshot | null>((res, rej) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const rq = tx.objectStore(STORE_NAME).get(STATE_KEY);
      rq.onsuccess = () => res((rq.result as ExtSnapshot) || null);
      rq.onerror = () => rej(rq.error);
    });
    return data;
  } catch {
    return null;
  }
}

export async function clearExtChat(): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(STATE_KEY);
  } catch {
    /* ignore */
  }
}
