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

export function pagesFromText(t: string): string {
  const s = (t || '').toLowerCase();
  const first = s.match(/first\s+(\d+)\s*(?:pages?|pg)\b/);
  if (first) return Number(first[1]) > 1 ? `1-${first[1]}` : '1';
  const before = s.match(/((?:\d+\s*(?:-|to|se|,|and|aur|&)\s*)*\d+)\s*(?:pages?|pg|panna|panne)\b/);
  if (before) return collectPages(before[1]);
  const kw = s.search(/\b(pages?|pg|panna|panne)\b|पेज|पृष्ठ/);
  return kw < 0 ? 'all' : collectPages(s.slice(kw));
}

function collectPages(text: string): string {
  const parts: string[] = [];
  const re = /(\d+)\s*(?:-|–|to|se)\s*(\d+)|(\d+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m[1] && m[2]) parts.push(`${m[1]}-${m[2]}`);
    else if (m[3]) parts.push(m[3]);
  }
  return parts.length ? [...new Set(parts)].join(',') : 'all';
}

/** Rule-based intent (no AI). Also used to apply follow-ups without AI. */
export function guessIntent(text: string, files: FileInfo[], previous?: ToolPlan | null): IntentResult {
  const t = (text || '').toLowerCase();
  const pdfIdx = files.findIndex(isPdfFile);
  const imgs = files.filter(isImageFile);
  const wantsPdf = /\bpdf\s*(bana|banao|me|mein|में|create|make)|to\s*pdf|pdf\s*kar/.test(t);
  const wantsImage = /image|photo|jpg|jpeg|png|फोटो|इमेज|tasveer/.test(t);
  const unsupported = files.filter(f => !isPdfFile(f) && !isImageFile(f));

  if (!files.length && !previous) {
    return { kind: 'reply', source: 'rules', message: 'First attach a file (PDF or photos) with +, then type what you want.' };
  }
  if (files.length && unsupported.length === files.length) {
    return { kind: 'reply', source: 'rules', message: `${unsupported[0].name}: a tool for this file type is coming soon. Right now PDF and photos (JPG, PNG, WebP, GIF, HEIC) are supported.` };
  }

  const choosePdfToImage = pdfIdx >= 0 && (!imgs.length || (wantsImage && !wantsPdf));
  if (choosePdfToImage || (previous?.tool === 'pdf_to_image' && pdfIdx >= 0 && !wantsPdf)) {
    const prev = previous?.tool === 'pdf_to_image' ? previous.args : undefined;
    return {
      kind: 'plan', source: 'rules',
      plan: {
        tool: 'pdf_to_image',
        args: {
          format: /png/.test(t) ? 'png' : /jpe?g/.test(t) ? 'jpeg' : prev?.format || 'jpeg',
          quality: /normal|low|kam|chhot/.test(t) ? 'normal' : /high|hd|best|achh/.test(t) ? 'high' : prev?.quality || 'high',
          pages: pagesFromText(t) !== 'all' ? pagesFromText(t) : (/(sab|all|saare|sare)/.test(t) ? 'all' : prev?.pages || 'all'),
          fileIndex: pdfIdx,
        },
      },
    };
  }
  if (imgs.length) {
    const prev = previous?.tool === 'images_to_pdf' ? previous.args : undefined;
    return {
      kind: 'plan', source: 'rules',
      plan: {
        tool: 'images_to_pdf',
        args: {
          pageSize: /same|fit|original|asli/.test(t) ? 'fit' : /a4/.test(t) ? 'a4' : prev?.pageSize || 'a4',
          order: /ulta|reverse|ulte|उल्टा/.test(t) ? 'reverse' : /naam|name/.test(t) ? 'by_name' : prev?.order || 'as_uploaded',
        },
      },
    };
  }
  return { kind: 'reply', source: 'rules', offerButtons: true, message: 'Sorry, I did not understand. Pick a tool below or attach a PDF or photos.' };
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
