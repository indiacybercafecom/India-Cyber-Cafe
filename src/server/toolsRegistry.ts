/**
 * Tool Registry for the /tools chat. Every tool describes itself here once:
 * id, names/aliases, inputs, outputs, parameters (defaults, readers,
 * validation), intent patterns, messages and UI labels. The local engine
 * (toolsPlanCore.ts) and the Gemini fallback both read tools from here, so a
 * new tool = one new entry + its execution handler (src/utils/toolHandlers.ts).
 *
 * Dependency-free: used by the browser and the server.
 */
import {
  isImageFile, isConvertibleImageFile, isPdfFile, readFormat, readLevel, readOrder, readOrientation, readPageSize, readQuality, readSplitMode, readOfficeTarget, readEditAction, readAngle, readEditImage,
  readConvertFormat, readConvertQuality, readConvertBg, readIcoSize,
  type FileInfo, type ToolId,
} from './toolsText.js';

export type ParamValue = string | number;

export interface ToolParam {
  name: string;
  /** enum: one of `values`; pages: a page selection merged with replace/add/remove. */
  kind: 'enum' | 'pages' | 'turns' | 'sequence' | 'groups';
  values?: readonly string[];
  default: string;
  description: string;
  /** Read this setting from normalised text; undefined when the message does not mention it. */
  read?: (s: string) => string | undefined;
  /** Badge text for the plan card. */
  label: (v: string) => string;
  /** Optional editor UI hint for GenericEditor. */
  ui?: 'toggle' | 'text' | 'pages' | 'number';
  /** Optional explicit button labels per enum value. */
  labels?: Record<string, string>;
}

export interface ToolDefinition {
  id: ToolId;
  name: string;
  aliases: string[];
  description: string;
  /** Which attached files this tool works on. */
  accepts: (f: FileInfo) => boolean;
  inputLabel: string;
  /** min files needed; single = uses one file (picks by reference / fileIndex). */
  input: { min: number; single: boolean };
  outputs: string[];
  operations: string[];
  params: ToolParam[];
  /** Strong phrases asking for this tool (matched on normalised text). */
  intentPatterns: RegExp[];
  /** Words that hint at this tool (weaker). */
  synonyms: RegExp;
  messages: { needInput: string; wrongInput: string };
  ui: { button: string; icon: string };
  category?: 'pdf' | 'image' | 'text' | 'other';
  slug?: string;
  route?: string;
  outputKind?: 'images' | 'pdf' | 'zip' | 'text' | 'image';
  limits?: { maxFiles: number; maxSizeMB: number; maxPages?: number };
  examples?: string[];
  status?: 'live' | 'coming_soon';
  accept?: string;
  hideSeoSections?: boolean;
  resolve?: (s: string, files: FileInfo[], prev?: Record<string, ParamValue>) => Partial<Record<string, ParamValue>> | undefined;
}

export const PDF_TO_IMAGE: ToolDefinition = {
  id: 'pdf_to_image',
  name: 'PDF to Image',
  aliases: ['pdf to image', 'pdf to jpg', 'pdf to png', 'pdf se photo', 'pdf ko image'],
  description: 'Convert pages of ONE PDF file into images (JPG or PNG).',
  accepts: isPdfFile,
  accept: 'application/pdf,.pdf',
  category: 'pdf',
  slug: 'pdf-to-image',
  route: '/tools/pdf/pdf-to-image',
  outputKind: 'images',
  status: 'live',
  hideSeoSections: true,
  inputLabel: 'a PDF',
  input: { min: 1, single: true },
  outputs: ['jpeg', 'png'],
  operations: ['convert', 'select_pages'],
  params: [
    { name: 'format', kind: 'enum', values: ['jpeg', 'png'], default: 'jpeg', description: 'Image format.', read: readFormat, label: v => (v === 'png' ? 'PNG' : 'JPG') },
    { name: 'quality', kind: 'enum', values: ['normal', 'high'], default: 'high', description: 'Render quality.', read: readQuality, label: v => (v === 'high' ? 'High' : 'Normal') },
    { name: 'pages', kind: 'pages', default: 'all', description: 'Pages to convert, e.g. "all", "2", "1-3", "1,4".', label: v => (v === 'all' ? 'All pages' : `Page ${v}`) },
  ],
  intentPatterns: [
    /\b(to|into|in|as|me|mein|main|ko)\s+(?:an?\s+|\d+\s+)?(images?|img|photos?|pics?|pictures?|jpe?g|png)\b/,
    /\b(images?|photos?|pics?|jpe?g|png)\s+(bana|banao|banado|bana do|banaiye|bnao|bna|kar|karo|kardo|kar do|chahiye|chaiye|de|do|dedo|me|mein)\b/,
    /\bpdf\s*(?:2|to|->|→)\s*(images?|jpe?g|png|photos?)\b/,
    /\b(extract|save|export|download)\b.*\b(images?|photos?|pages?)\b/,
    /\b(pdf|page|pages)\s+(ko|ka|ke)?\s*(photo|image|jpg|png)\b/,
  ],
  synonyms: /\b(images?|img|imgs|photos?|pics?|pictures?|picture|jpe?g|png|tasveer|tasvir|chitra|snaps?|screenshots?)\b/,
  messages: {
    needInput: 'PDF to Image needs a PDF file. Attach one with +.',
    wrongInput: 'These are photos, not a PDF. To combine them into a PDF, type "make PDF".',
  },
  ui: { button: 'PDF to Image', icon: 'image' },
  examples: ['PDF to image', 'Only page 2', 'PNG me do'],
};

export const IMAGES_TO_PDF: ToolDefinition = {
  id: 'images_to_pdf',
  name: 'Images to PDF',
  aliases: ['images to pdf', 'photo to pdf', 'jpg to pdf', 'photos ki pdf'],
  description: 'Combine one or more image files (JPG, PNG, WebP, GIF, HEIC) into ONE PDF.',
  accepts: isImageFile,
  accept: 'image/*',
  category: 'image',
  slug: 'image-to-pdf',
  route: '/tools/image/image-to-pdf',
  outputKind: 'pdf',
  status: 'live',
  hideSeoSections: true,
  inputLabel: 'photos',
  input: { min: 1, single: false },
  outputs: ['pdf'],
  operations: ['combine', 'order', 'page_size', 'orientation'],
  params: [
    { name: 'pageSize', kind: 'enum', values: ['a4', 'fit'], default: 'a4', description: 'a4 = A4 pages, fit = page same as image.', read: readPageSize, label: v => (v === 'a4' ? 'A4' : 'Same as image') },
    { name: 'orientation', kind: 'enum', values: ['auto', 'portrait', 'landscape'], default: 'auto', description: 'A4 page direction. auto = each page follows its photo (wide photo -> landscape), portrait = all pages standing, landscape = all pages sideways.', read: readOrientation, label: v => (v === 'portrait' ? 'Portrait' : v === 'landscape' ? 'Landscape' : 'Auto orientation') },
    { name: 'turns', kind: 'turns', default: '', description: 'Per-page orientation that overrides "orientation", e.g. "1:L,3:P" (L = landscape, P = portrait). Empty = none.', label: v => (v ? v.split(',').map(t => `Page ${t.split(':')[0]} ${t.endsWith('L') ? 'landscape' : 'portrait'}`).join(', ') : '') },
    { name: 'order', kind: 'enum', values: ['as_uploaded', 'reverse', 'by_name'], default: 'as_uploaded', description: 'Page order.', read: readOrder, label: v => (v === 'reverse' ? 'Reverse order' : v === 'by_name' ? 'By name' : 'Same order') },
    { name: 'sequence', kind: 'sequence', default: '', description: 'Custom photo order: the uploaded photo numbers in the new order, e.g. "3,1,2" puts photo 3 first. Empty = follow "order".', label: v => (v ? `Order ${v.replace(/,/g, ' ')}` : '') },
  ],
  intentPatterns: [
    /\b(to|into|in|as|me|mein|main|ko|ek|one|single)\s+(an?\s+|ek\s+|one\s+|single\s+)?pdf\b/,
    /\bpdf\s+(bana|banao|banado|bana do|banaiye|bnao|bna|create|make|generate|chahiye|chaiye|de|do|dedo|kar|karo|kardo)\b/,
    /\b(make|create|generate|build|prepare)\b.*\bpdf\b/,
    /\b(combine|merge|join|jod|jodo|milao|mila do|ek saath|ek sath|together)\b/,
    /\b(images?|photos?|pics?|jpe?g|png)\s*(?:2|to|->|→)\s*pdf\b/,
  ],
  synonyms: /\bpdf\b/,
  messages: {
    needInput: 'Images to PDF needs photos. Attach them with +.',
    wrongInput: 'This is a PDF, not a photo. To turn it into images, type "convert to images".',
  },
  ui: { button: 'Images to PDF', icon: 'file-text' },
  examples: ['Photos to PDF', 'Ulta order', '1 ko landscape'],
};

export const COMPRESS_PDF: ToolDefinition = {
  id: 'compress_pdf',
  name: 'Compress PDF',
  aliases: ['compress pdf', 'pdf chhota', 'pdf ka size kam', 'reduce pdf size', 'pdf size ghatao', 'shrink pdf', 'pdf halki'],
  description: 'Reduce the file size of ONE PDF.',
  accepts: isPdfFile,
  accept: 'application/pdf,.pdf',
  category: 'pdf',
  slug: 'compress-pdf',
  route: '/tools/pdf/compress-pdf',
  outputKind: 'pdf',
  limits: { maxFiles: 1, maxSizeMB: 50 },
  status: 'live',
  hideSeoSections: true,
  inputLabel: 'a PDF',
  input: { min: 1, single: true },
  outputs: ['pdf'],
  operations: ['compress'],
  params: [
    {
      name: 'level',
      kind: 'enum',
      values: ['low', 'medium', 'high'],
      default: 'medium',
      description: 'Compression level: low = best quality, medium = balanced, high = smallest size.',
      read: readLevel,
      ui: 'toggle',
      labels: { low: 'Best quality', medium: 'Balanced', high: 'Smallest size' },
      label: v => (v === 'high' ? 'Smallest size' : v === 'low' ? 'Best quality' : 'Balanced'),
    },
  ],
  intentPatterns: [
    /\b(compress|compres|kompress|shrink)\b/,
    /\b(size|saiz)\s*(kam|chhota|chota|chhoti|choti|ghata|ghatao|reduce|less)\b/,
    /\b(chhota|chota|chhoti|choti|halka|halki|smaller)\b/,
    /\b(reduce|ghata|ghatao)\s+(?:file\s+|pdf\s+)?size\b/,
    /\b\d+(?:\.\d+)?\s*(kb|mb)\s*(me|mein|tak|under|se\s+kam|se\s+chhota|chahiye)?\b/,
    /\bunder\s+\d+(?:\.\d+)?\s*(kb|mb)\b/,
    /\b(bahut\s+)?badi\s+hai\b/,
  ],
  synonyms: /\b(compress|shrink|size|chhota|chhoti|halka|halki|kb|mb|reduce|ghatao)\b/,
  messages: {
    needInput: 'Compress PDF needs a PDF file. Attach one with +.',
    wrongInput: 'These are photos, not a PDF. To make a PDF first, type "make PDF".',
  },
  ui: { button: 'Compress PDF', icon: 'minimize' },
  examples: [
    'pdf compress karo',
    'pdf ka size kam karo',
    'isko chhota kar do',
    'pdf 200 kb me chahiye',
    'reduce pdf size',
    'पीडीएफ छोटी करो',
    'zyada compress karo',
  ],
};

export const MERGE_PDF: ToolDefinition = {
  id: 'merge_pdf',
  name: 'Merge PDF',
  aliases: ['merge pdf', 'combine pdf', 'join pdf', 'pdf jodo', 'pdf merge', 'pdf ko jodo', 'pdf milao'],
  description: 'Join TWO OR MORE PDF files into ONE PDF, in the chosen file order.',
  accepts: isPdfFile,
  inputLabel: '2 or more PDFs',
  input: { min: 2, single: false },
  outputs: ['pdf'],
  operations: ['merge', 'order'],
  params: [
    { name: 'order', kind: 'enum', values: ['as_uploaded', 'reverse', 'by_name'], default: 'as_uploaded', description: 'File order.', read: readOrder, label: v => (v === 'reverse' ? 'Reverse order' : v === 'by_name' ? 'By name' : 'Same order') },
    { name: 'sequence', kind: 'sequence', default: '', description: 'Custom file order: the uploaded PDF numbers in the new order, e.g. "2,1,3" puts PDF 2 first. Empty = follow "order".', label: v => (v ? `Order ${v.replace(/,/g, ' ')}` : '') },
  ],
  intentPatterns: [
    /\b(merge|marge|merg|combine|join|jod|jodo|jodna|jod do|jor|joro|milao|mila do|milana|ek saath|ek sath|together|append)\b/,
    /\b(pdfs|pdf files|sab pdf|saari pdf|sari pdf|dono pdf|teeno pdf|all pdf|2 pdf|two pdf|multiple pdf)\b/,
    /\b(ek|one|single)\s+pdf\s+(me|mein|main|bana|banao|kar|karo|kardo)\b/,
  ],
  synonyms: /\b(merge|combine|join|jodo|jod|milao|pdfs)\b/,
  messages: {
    needInput: 'Merge PDF needs 2 or more PDF files. Attach them with +.',
    wrongInput: 'These are photos, not PDFs. To make a PDF from photos, type "make PDF".',
  },
  ui: { button: 'Merge PDF', icon: 'layer-group' },
  accept: 'application/pdf,.pdf',
  examples: ['merge pdf', 'pdf jodo', 'combine these pdfs'],
};

export const SPLIT_PDF: ToolDefinition = {
  id: 'split_pdf',
  name: 'Split PDF',
  aliases: ['split pdf', 'pdf split', 'pdf alag', 'pdf tod', 'separate pdf', 'extract pages', 'pdf todo'],
  description: 'Split ONE PDF: every page as its own PDF (each), chosen pages as ONE new PDF (extract), or page groups as separate PDFs (groups).',
  accepts: isPdfFile,
  inputLabel: 'a PDF',
  input: { min: 1, single: true },
  outputs: ['pdf'],
  operations: ['split', 'extract', 'select_pages'],
  params: [
    { name: 'mode', kind: 'enum', values: ['each', 'extract', 'groups'], default: 'each', description: 'each = every page its own PDF; extract = the chosen pages as one PDF; groups = each page group its own PDF.', read: readSplitMode, label: v => (v === 'extract' ? 'Selected pages' : v === 'groups' ? 'Page groups' : 'Every page separate') },
    { name: 'pages', kind: 'pages', default: 'all', description: 'Pages for extract mode, e.g. "2-5" or "1,3".', label: v => (v === 'all' ? '' : `Pages ${v}`) },
    { name: 'groups', kind: 'groups', default: '', description: 'Page groups for groups mode, separated by ";", e.g. "1-3;4-6".', label: v => (v ? `Parts ${v.replace(/;/g, ' | ')}` : '') },
  ],
  intentPatterns: [
    /\b(split|splt|spilt|seperate|separate|divide|tukde|tukdo|baant|baanto|banto)\b/,
    /\b(alag|alg)\s*(alag|alg)?\s*(pdf|pdfs|file|files|kar|karo|kardo|kar do|karna|se)\b/,
    /\b(tod|todo|tod do|todna)\b/,
    /\bpages?\b.*\b(?:ki|ka|ke|as|into|in)\s+(?:alag\s+|ek\s+|one\s+|new\s+|nayi\s+)?(?:pdf|pdfs)\b/,
    /\b(har page|each page|every page|har \d+ page|every \d+ pages?)\b.*\b(pdf|alag|separate)\b/,
    /\b(extract|nikalo|nikal do)\b.*\b(pdf|pdfs)\b|\b(pdf|pdfs)\b.*\b(extract|nikalo|nikal do)\b/,
  ],
  synonyms: /\b(split|separate|alag|tod|todo|divide|parts?|hisse|tukde)\b/,
  messages: {
    needInput: 'Split PDF needs a PDF file. Attach one with +.',
    wrongInput: 'These are photos, not a PDF. Split PDF needs a PDF file.',
  },
  ui: { button: 'Split PDF', icon: 'file-text' },
  accept: 'application/pdf,.pdf',
  examples: ['split pdf', 'har page alag pdf', 'pages 2-5 ki pdf'],
};

export const PDF_TO_OFFICE: ToolDefinition = {
  id: 'pdf_to_office',
  name: 'PDF to Word/Excel/PPT',
  aliases: ['pdf to word', 'pdf to excel', 'pdf to ppt', 'pdf to powerpoint', 'pdf to docx', 'pdf to xlsx', 'pdf to text', 'pdf ko word', 'pdf ko excel'],
  description: 'Convert ONE PDF into Word (docx), Excel (xlsx), PowerPoint (pptx) or Text (txt). Word/Excel/Text need a PDF with text.',
  accepts: isPdfFile,
  inputLabel: 'a PDF',
  input: { min: 1, single: true },
  outputs: ['docx', 'xlsx', 'pptx', 'txt'],
  operations: ['convert', 'select_pages'],
  params: [
    { name: 'target', kind: 'enum', values: ['docx', 'xlsx', 'pptx', 'txt'], default: 'docx', description: 'Output: docx = Word, xlsx = Excel, pptx = PowerPoint, txt = Text.', read: readOfficeTarget, label: v => ({ docx: 'Word', xlsx: 'Excel', pptx: 'PowerPoint', txt: 'Text' } as Record<string, string>)[v] || v },
    { name: 'pages', kind: 'pages', default: 'all', description: 'Pages to convert, e.g. "all", "2", "1-3".', label: v => (v === 'all' ? 'All pages' : `Page ${v}`) },
  ],
  intentPatterns: [
    /\b(word|docx?|ms word|exel|excel|xlsx?|spreadsheet|powerpoint|power point|pptx?|presentation|slides?)\b/,
    /\b(to|into|in|me|mein|main|ko|as)\s+(word|docx?|excel|exel|xlsx?|ppt|pptx|powerpoint|txt|text file|text)\b/,
    /\b(text|matter|likha hua|content)\s+(nikalo|nikal do|chahiye|copy|extract)\b|\b(extract|copy)\s+(the\s+)?text\b/,
  ],
  synonyms: /\b(word|docx?|excel|exel|xlsx?|ppt|pptx|powerpoint|presentation|slides?|txt|spreadsheet)\b/,
  messages: {
    needInput: 'PDF to Word/Excel/PPT needs a PDF file. Attach one with +.',
    wrongInput: 'These are photos, not a PDF. This tool needs a PDF file.',
  },
  ui: { button: 'PDF to Word/Excel/PPT', icon: 'file-text' },
  accept: 'application/pdf,.pdf',
  category: 'pdf',
  slug: 'pdf-to-word-excel-ppt',
  route: '/tools/pdf/pdf-to-word-excel-ppt',
  outputKind: 'text',
  limits: { maxFiles: 1, maxSizeMB: 50 },
  status: 'live',
  hideSeoSections: true,
  examples: ['pdf to word', 'pdf ko excel me', 'ppt bana do', 'text nikalo'],
};

export const PROTECT_PDF: ToolDefinition = {
  id: 'protect_pdf',
  name: 'Protect PDF',
  aliases: ['protect pdf', 'lock pdf', 'password pdf', 'encrypt pdf', 'secure pdf', 'pdf lock', 'pdf me password', 'password lagao'],
  description: 'Lock ONE PDF with a password so it cannot be opened without it. The password is typed by the user directly in the browser.',
  accepts: isPdfFile,
  inputLabel: 'a PDF',
  input: { min: 1, single: true },
  outputs: ['pdf'],
  operations: ['protect', 'lock', 'encrypt'],
  params: [],
  intentPatterns: [
    /\b(protect|lock|lok|encrypt|encryp|secure|secur)\b/,
    /\bpassword\s+(lagao|laga\s*do|daalo|daal\s*do|dal\s*do|set|add|rakh|rakho|rakhe|chahiye|chaiye)\b/,
    /\b(passwrd|passwrod|pasword|pswrd|pwd)\s*(lagao|laga\s*do|daalo|set|add)?\b/,
    /\b(pdf|file)\s+(ko\s+|me\s+|mein\s+)?(lock|lok|protect|secure|password)\b/,
  ],
  synonyms: /\b(protect|lock|lok|encrypt|secure|password|passwrd|pasword|pwd)\b/,
  messages: {
    needInput: 'Protect PDF needs a PDF file. Attach one with +.',
    wrongInput: 'These are photos, not a PDF. To lock photos, turn them into a PDF first.',
  },
  ui: { button: 'Protect PDF', icon: 'lock' },
  accept: 'application/pdf,.pdf',
  category: 'pdf',
  slug: 'protect-pdf',
  route: '/tools/pdf/protect-pdf',
  outputKind: 'pdf',
  limits: { maxFiles: 1, maxSizeMB: 50 },
  status: 'live',
  hideSeoSections: true,
  examples: ['protect pdf', 'pdf lock karo', 'password lagao', 'encrypt pdf'],
};

export const UNLOCK_PDF: ToolDefinition = {
  id: 'unlock_pdf',
  name: 'Unlock PDF',
  aliases: ['unlock pdf', 'decrypt pdf', 'remove password', 'password hatao', 'pdf unlock', 'lock hatao', 'unprotect pdf'],
  description: 'Remove the password from ONE password-protected PDF. The user enters the current password directly in the browser.',
  accepts: isPdfFile,
  inputLabel: 'a locked PDF',
  input: { min: 1, single: true },
  outputs: ['pdf'],
  operations: ['unlock', 'decrypt', 'remove_password'],
  params: [],
  intentPatterns: [
    /\b(unlock|unlok|unloc|decrypt|unprotect|open\s+locked)\b/,
    /\b(password|passwrd|pasword|pwd|lock|lok)\s+(hatao|hata\s*do|remove|nikalo|nikal\s*do|kholo|khol\s*do|tod|todo|clear|delete|hatana)\b/,
    /\b(remove|delete|clear|strip)\s+(the\s+)?(pdf\s+)?(password|lock|protection)\b/,
    /\b(pdf|file)\s+(ko\s+|ka\s+)?(unlock|unlok|decrypt|kholo|khol\s*do)\b/,
  ],
  synonyms: /\b(unlock|unlok|decrypt|unprotect|kholo)\b/,
  messages: {
    needInput: 'Unlock PDF needs a password-protected PDF. Attach one with +.',
    wrongInput: 'These are photos, not a PDF. Unlock PDF needs a locked PDF file.',
  },
  ui: { button: 'Unlock PDF', icon: 'unlock' },
  accept: 'application/pdf,.pdf',
  category: 'pdf',
  slug: 'unlock-pdf',
  route: '/tools/pdf/unlock-pdf',
  outputKind: 'pdf',
  limits: { maxFiles: 1, maxSizeMB: 50 },
  status: 'live',
  hideSeoSections: true,
  examples: ['unlock pdf', 'pdf unlock karo', 'password hatao', 'remove password'],
};

export const EDIT_PDF: ToolDefinition = {
  id: 'edit_pdf',
  name: 'Edit PDF',
  aliases: ['edit pdf', 'pdf edit', 'pdf editor', 'rotate pdf', 'delete pages', 'page numbers', 'add page numbers', 'sign pdf', 'pdf ghumao'],
  description: 'Edit ONE PDF: rotate pages (action rotate, angle right/left/180, pages), delete pages (action delete, pages = pages to KEEP), add page numbers (action numbers), or open the full editor for text, signature, watermark, highlight, whiteout (action editor).',
  accepts: isPdfFile,
  inputLabel: 'a PDF',
  input: { min: 1, single: true },
  outputs: ['pdf'],
  operations: ['rotate', 'delete_pages', 'page_numbers', 'edit', 'sign', 'watermark'],
  params: [
    { name: 'action', kind: 'enum', values: ['rotate', 'delete', 'numbers', 'editor'], default: 'editor', description: 'rotate, delete, numbers (page numbers) or editor (open full editor).', read: readEditAction, label: v => (v === 'rotate' ? 'Rotate' : v === 'delete' ? 'Delete pages' : v === 'numbers' ? 'Add page numbers' : 'Open editor'), labels: { rotate: 'Rotate', delete: 'Delete', numbers: 'Numbers', editor: 'Editor' } },
    { name: 'angle', kind: 'enum', values: ['right', 'left', '180'], default: 'right', description: 'Rotation: right (90° clockwise), left (90° anticlockwise) or 180.', read: readAngle, label: v => (v === 'left' ? 'Left 90°' : v === '180' ? '180°' : 'Right 90°'), labels: { right: 'Right', left: 'Left', '180': '180°' } },
    { name: 'pages', kind: 'pages', default: 'all', description: 'Pages to rotate, or for delete the pages to keep, e.g. "2-5" or "1,3".', label: v => (v === 'all' ? 'All pages' : `Pages ${v}`) },
  ],
  intentPatterns: [
    /\b(edit|editor|edt)\b/,
    /\b(rotate|rotation|ghumao|ghuma|ghumana|ghuma do|palat do|palto|clockwise|anticlockwise)\b/,
    /\b(?:90|180|270)\s*(?:deg|degree|degrees|°)\b|\b(?:90|180|270)\s*(?:deg|degree|degrees|°)?\s*(?:left|right|baaye|bayen|baen|daaye|dayen|daen|clockwise|anticlockwise)\b|\b(?:left|right)\s+(?:90|180|270)\b|\bturn\s+(?:left|right|180)\b/,
    /\bpage\s*(numbers?|no\.?|numbering)\b(?![\s.:-]*\d)|\bnumbering\b|\bpagination\b/,
    /\b(delete|del)\b/,
    /\b(watermark|signature|sign|whiteout|highlight)\b/,
    /\b(text|kuch|naam|name)\s+(likho|likhna|likhni|add|daalo|dalo|lagao)\b|\b(add text|likhna hai|likhni hai)\b/,
  ],
  synonyms: /\b(edit|editor|rotate|ghumao|ghuma|delete|numbering|signature|watermark|whiteout|highlight)\b/,
  messages: {
    needInput: 'Edit PDF needs a PDF file. Attach one with +.',
    wrongInput: 'These are photos, not a PDF. To edit, make a PDF first with "make PDF".',
  },
  ui: { button: 'Edit PDF', icon: 'file-pen' },
  accept: 'application/pdf,.pdf',
  category: 'pdf',
  slug: 'edit-pdf',
  route: '/tools/pdf/edit-pdf',
  outputKind: 'pdf',
  limits: { maxFiles: 1, maxSizeMB: 100 },
  status: 'live',
  hideSeoSections: true,
  examples: ['edit pdf', 'pdf rotate karo', 'page 2 ghumao', 'page 3 delete karo', 'page number lagao', 'pdf par sign karna hai'],
};

export const EDIT_IMAGE: ToolDefinition = {
  id: 'edit_image',
  name: 'Edit Image',
  aliases: ['edit image', 'photo edit', 'edit photo', 'image edit', 'photo ka bg hatao', 'resize photo', 'photo kb me', 'passport photo', 'watermark lagao', 'photo black white'],
  description: 'Edit ONE photo in the browser: remove background (bgRemove 1, bgKey auto/white), new background colour (bgFill), watermark text (wmText, wmPos), text on photo (text, textPos), resize (width/height or preset passport/photo-200/sign/ssc-photo/insta), file size limit (maxKB), rotate (left/right/180), flip (h/v), black & white (bw 1), grayscale (gray 1), filter, brightness/contrast/saturation (-100..100), blur, border/padding/radius, output format. action run = do it now; action editor = open the editor for hand work (crop, draw, face blur). ops = comma list of what was asked.',
  accepts: isImageFile,
  inputLabel: 'a photo',
  input: { min: 1, single: true },
  outputs: ['jpeg', 'png', 'webp'],
  operations: ['bg_remove', 'bg_fill', 'watermark', 'text', 'max_kb', 'preset', 'resize', 'rotate', 'flip', 'bw', 'gray', 'filter', 'adjust', 'blur', 'pixelate', 'border'],
  params: [
    { name: 'action', kind: 'enum', values: ['run', 'editor'], default: 'run', description: 'run = apply the edits now; editor = open the editor with the edits applied (for crop / draw / manual work).', read: s => (readEditImage(s, s).action === 'editor' ? 'editor' : undefined), label: v => (v === 'editor' ? 'Open editor' : 'Apply'), labels: { run: 'Apply', editor: 'Editor' } },
  ],
  intentPatterns: [
    /\b(bg|background|backgrounds)\b[^.]{0,25}?\b(hatao|hata do|hata|remove|nikal do|nikalo|nikal|saaf|delete|erase|cut)\b|\b(remove|hatao|delete)\b[^.]{0,12}?\b(bg|background)\b/,
    /\b(white|safed)\s*(part|hissa|hisse|area|jagah|portion)\b/,
    /\b(bg|background)\b\s*(?:ko\s+|ka\s+|color\s+|colour\s+)?(white|black|blue|red|green|yellow|orange|purple|pink|gray|grey|safed|neela|laal|lal|transparent|#[0-9a-f]{3,6})\b|\b(white|black|blue|red|green|yellow|safed|neela|transparent)\s+(bg|background)\b/,
    /\bwatermark\b/,
    /\b(passport|pasport|ssc photo|form photo|instagram)\b/,
    /\b\d+(?:\.\d+)?\s*(kb|mb)\b/,
    /\b\d{2,5}\s*(?:x|×|\*)\s*\d{2,5}\b/,
    /\b(black\s*(?:and|&|n|aur)?\s*white|b\s*&\s*w|bnw|grayscale|greyscale|gray|grey|monochrome|sepia|vintage|vivid|dramatic|noir|filter)\b/,
    /\b(mirror|flip)\b/,
    /\b(bright|brightness|roshni|contrast|saturation|blur|dhundhla|pixelate|round corners?|rounded)\b/,
    /\b(likho|likh do|caption)\b/,
    /\b(crop|resize|edit)\b/,
  ],
  synonyms: /\b(bg|background|watermark|passport|crop|resize|mirror|flip|blur|grayscale|sepia|vintage|bright|contrast|likho|edit)\b/,
  messages: {
    needInput: 'Attach a photo with + first.',
    wrongInput: 'This is a PDF. To edit a PDF, type "edit pdf".',
  },
  ui: { button: 'Edit Image', icon: 'image' },
  accept: 'image/*,.jpg,.jpeg,.png,.webp',
  category: 'image',
  slug: 'edit-image',
  route: '/tools/image/edit-image',
  outputKind: 'image',
  limits: { maxFiles: 1, maxSizeMB: 40 },
  status: 'live',
  hideSeoSections: true,
  examples: ['photo ka background hatao', 'white part remove karo', 'is photo par watermark India Cyber Cafe lagao', 'passport size bana do', 'photo 50 kb me chahiye', 'black and white karo', 'photo ko left ghumao', 'bg blue kar do', 'upar likho Happy Birthday', 'फोटो का बैकग्राउंड हटाओ'],
};

export const IMAGE_CONVERTER: ToolDefinition = {
  id: 'image_converter',
  name: 'Image Converter',
  aliases: [
    'image converter', 'jpg to png', 'png to jpg', 'jpg to webp', 'png to webp', 'webp to jpg', 'webp to png',
    'jpg to avif', 'png to avif', 'avif to jpg', 'avif to png', 'svg to png', 'svg to jpg',
    'gif to png', 'gif to jpg', 'bmp to png', 'bmp to jpg', 'ico to png', 'png to ico',
    'convert image', 'image format badlo', 'photo format badlo',
  ],
  description: 'Convert one or more browser-native images (JPG, PNG, WebP, AVIF, SVG, GIF, BMP, ICO) into JPG, PNG, WebP, AVIF or ICO. Does not handle HEIC, TIFF or PDFs.',
  accepts: isConvertibleImageFile,
  accept: 'image/jpeg,image/png,image/webp,image/avif,image/svg+xml,image/gif,image/bmp,image/x-icon,image/vnd.microsoft.icon,.jpg,.jpeg,.png,.webp,.avif,.svg,.gif,.bmp,.ico',
  inputLabel: 'images (JPG, PNG, WebP, AVIF, SVG, GIF, BMP or ICO)',
  input: { min: 1, single: false },
  outputs: ['jpeg', 'png', 'webp', 'avif', 'ico'],
  operations: ['convert_format'],
  params: [
    {
      name: 'format', kind: 'enum', values: ['jpeg', 'png', 'webp', 'avif', 'ico'], default: 'png',
      description: 'Target format: jpeg, png, webp, avif or ico.',
      read: readConvertFormat,
      label: v => (v === 'jpeg' ? 'JPG' : v.toUpperCase()),
      labels: { jpeg: 'JPG', png: 'PNG', webp: 'WebP', avif: 'AVIF', ico: 'ICO' },
    },
    {
      name: 'quality', kind: 'enum', values: ['low', 'medium', 'high'], default: 'high',
      description: 'Quality for JPG, WebP or AVIF.',
      read: readConvertQuality,
      label: v => (v === 'low' ? 'Low' : v === 'medium' ? 'Medium' : 'High'),
      labels: { low: 'Low', medium: 'Medium', high: 'High' },
    },
    {
      name: 'bg', kind: 'enum', values: ['white', 'black', 'transparent'], default: 'white',
      description: 'Background matte when converting transparent images to JPG.',
      read: readConvertBg,
      label: v => (v === 'black' ? 'Black bg' : v === 'transparent' ? 'Transparent' : 'White bg'),
      labels: { white: 'White', black: 'Black', transparent: 'Transparent' },
    },
    {
      name: 'icoSize', kind: 'enum', values: ['multi', '32', '64', '128', '256'], default: 'multi',
      description: 'Icon size when converting to ICO.',
      read: readIcoSize,
      label: v => (v === 'multi' ? 'Multi-size' : `${v}×${v}`),
      labels: { multi: 'Multi', '32': '32px', '64': '64px', '128': '128px', '256': '256px' },
    },
  ],
  intentPatterns: [
    /\b(jpe?g|png|webp|avif|svg|gif|bmp|ico|icon|favicon)\s*(?:2|to|->|→|into|in|se|ko|me|mein)\s*(?:an?\s+)?(jpe?g|png|webp|avif|ico|icon|favicon)\b/,
    /\b(image|photo|pic|picture)s?\s+(?:converter|format\s+(?:badlo|badal|change|convert))\b/,
    /\b(webp|avif|ico|icon|favicon)\s+(?:me|mein|convert|banao|bana|karo|kardo|chahiye)\b/,
    /\b(convert|badlo|badal|change|export|save)\b.{0,24}\b(webp|avif|ico|icon|favicon|format)\b/,
    /\b(svg|gif|bmp|ico)\b.{0,12}\b(jpe?g|png|webp|avif)\b/,
  ],
  synonyms: /\b(webp|avif|svg|gif|bmp|ico|icon|favicon|converter)\b/,
  messages: {
    needInput: 'Image Converter needs an image (JPG, PNG, WebP, AVIF, SVG, GIF, BMP or ICO). Attach one with +.',
    wrongInput: 'Only JPG, PNG, WebP, AVIF, SVG, GIF, BMP and ICO images are supported. HEIC and TIFF are not supported.',
  },
  ui: { button: 'Image Converter', icon: 'image' },
  category: 'image',
  slug: 'image-converter',
  route: '/tools/image/image-converter',
  outputKind: 'images',
  limits: { maxFiles: 30, maxSizeMB: 40 },
  status: 'live',
  hideSeoSections: true,
  examples: ['jpg to png', 'png to jpg', 'jpg to webp', 'webp to png', 'png to avif', 'svg to png', 'gif to png', 'bmp to jpg', 'ico to png', 'png to ico'],
};

const REGISTRY = new Map<string, ToolDefinition>();
export function registerTool(def: ToolDefinition): void {
  if (!def.id || !Array.isArray(def.params)) throw new Error('Invalid tool definition');
  REGISTRY.set(def.id, def);
}
export function unregisterTool(id: string): void { REGISTRY.delete(id); }
export function getTool(id: unknown): ToolDefinition | undefined { return typeof id === 'string' ? REGISTRY.get(id) : undefined; }
export function listTools(): ToolDefinition[] { return [...REGISTRY.values()]; }

registerTool(PDF_TO_IMAGE);
registerTool(IMAGES_TO_PDF);
registerTool(MERGE_PDF);
registerTool(SPLIT_PDF);
registerTool(COMPRESS_PDF);
registerTool(PDF_TO_OFFICE);
registerTool(PROTECT_PDF);
registerTool(UNLOCK_PDF);
registerTool(EDIT_PDF);
registerTool(EDIT_IMAGE);
registerTool(IMAGE_CONVERTER);

/** Default args for a tool. */
export function defaultArgs(def: ToolDefinition): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  for (const p of def.params) out[p.name] = p.default;
  if (def.input.single) out.fileIndex = 0;
  return out;
}

const only = ' Only if THIS message asks for it.';
const EDIT_IMAGE_AI_FIELDS: [string, Record<string, unknown>][] = [
  ['bgRemove', { type: 'integer', enum: [0, 1], description: '1 = remove the background.' + only }],
  ['bgKey', { type: 'string', description: 'Colour to remove: "auto" or "white" (when the user says the white part).' + only }],
  ['bgFill', { type: 'string', description: 'New background colour: "transparent", a colour name (white, blue, red...) or #RRGGBB.' + only }],
  ['wmText', { type: 'string', description: 'Watermark text exactly as the user wrote it.' + only }],
  ['wmPos', { type: 'string', enum: ['center', 'tl', 'tr', 'bl', 'br', 'tile'], description: 'Watermark position.' + only }],
  ['text', { type: 'string', description: 'Text to write on the photo, exactly as the user wrote it.' + only }],
  ['textPos', { type: 'string', enum: ['top', 'center', 'bottom'], description: 'Where the text goes.' + only }],
  ['maxKB', { type: 'integer', description: 'Maximum file size in KB (1 MB = 1024).' + only }],
  ['preset', { type: 'string', enum: ['passport', 'photo-200', 'sign', 'ssc-photo', 'insta'], description: 'Ready size.' + only }],
  ['width', { type: 'integer', description: 'Width in px.' + only }], ['height', { type: 'integer', description: 'Height in px.' + only }],
  ['rotate', { type: 'string', enum: ['left', 'right', '180'], description: 'Rotate.' + only }],
  ['flip', { type: 'string', enum: ['h', 'v'], description: 'Mirror: h = left-right, v = upside down.' + only }],
  ['bw', { type: 'integer', enum: [0, 1], description: '1 = black and white.' + only }], ['gray', { type: 'integer', enum: [0, 1], description: '1 = grayscale.' + only }],
  ['filter', { type: 'string', enum: ['vivid', 'warm', 'cool', 'vintage', 'sepia', 'fade', 'dramatic', 'noir', 'summer'], description: 'Colour filter.' + only }],
  ['brightness', { type: 'integer', description: '-100..100.' + only }], ['contrast', { type: 'integer', description: '-100..100.' + only }], ['saturation', { type: 'integer', description: '-100..100.' + only }],
  ['blur', { type: 'integer', description: 'Blur the whole photo 0..100.' + only }],
  ['format', { type: 'string', enum: ['jpeg', 'png', 'webp'], description: 'Output format.' + only }],
];

/** Gemini function declarations built from the registry (only for the fallback). */
export function geminiToolDeclarations() {
  const tools: any[] = listTools().map(def => ({
    type: 'function',
    name: def.id,
    description: def.description,
    parameters: {
      type: 'object',
      properties: Object.fromEntries([
        ...def.params.filter(p => p.kind !== 'turns').map(p => [p.name, p.kind === 'enum'
          ? { type: 'string', enum: p.values, description: `${p.description} Only if the user asks for it in THIS message.` }
          : p.kind === 'sequence'
          ? { type: 'string', description: `${p.description} Only if the user asks to change the photo order in THIS message.` }
          : p.kind === 'groups'
          ? { type: 'string', description: `${p.description} Only if THIS message names page groups.` }
          : { type: 'string', description: `${p.description} Only the pages mentioned in THIS message. Omit if not mentioned.` }]),
        ...(def.params.some(p => p.kind === 'pages') ? [['pages_mode', { type: 'string', enum: ['replace', 'add', 'remove'], description: 'replace = only these pages; add = keep previous and add; remove = previous minus these.' }]] : []),
        ...(def.input.single ? [['fileIndex', { type: 'integer', description: 'Index (0-based) of the file to use.' }]] : []),
        ...(def.id === 'edit_image' ? EDIT_IMAGE_AI_FIELDS : []),
      ]),
      required: [],
    },
  }));
  tools.push({
    type: 'function',
    name: 'reply',
    description: 'Reply with a short message and run NO tool. Use for questions, missing files, wrong file type, or tools that are not available yet.',
    parameters: { type: 'object', properties: { message: { type: 'string', description: 'Short reply in simple English. Max 2 sentences.' } } as any, required: ['message'] as any },
  });
  return tools;
}
