/**
 * Execution handlers for registered tools (browser only). The Tool Registry
 * (src/server/toolsRegistry.ts) describes a tool; this file says how to run it
 * with the existing conversion code. A new tool registers its handler here.
 */
import { imagesToPdf } from './imagesToPdf';
import { renderPdfToImages, type RenderedPage } from './pdfToImages';
import { isImageFile, isPdfFile, parsePages, groupsToPages, type ToolPlan } from './toolsIntent';

export type ToolOutput =
  | { kind: 'images'; pages: RenderedPage[]; ext: string; base: string; warning?: string; toast: string }
  | { kind: 'pdf'; blob: Blob; name: string; pages: number; sizeBefore?: number; sizeAfter?: number; warning?: string; toast: string }
  | { kind: 'file'; blob: Blob; name: string; pages: number; warning?: string; toast: string }
  | { kind: 'pdfs'; parts: { blob: Blob; name: string; pages: number }[]; warning?: string; toast: string }
  | { kind: 'zip'; blob: Blob; name: string; count: number; warning?: string; toast: string }
  | { kind: 'text'; text: string; name: string; warning?: string; toast: string }
  | { kind: 'image'; blob: Blob; name: string; url: string; warning?: string; toast: string }
  | {
      kind: 'converted_images';
      items: { blob: Blob; url: string; name: string; mime: string; ext: string; sizeBefore: number; sizeAfter: number; note?: string }[];
      format: string;
      ext: string;
      warning?: string;
      toast: string;
    };

export interface ToolRunContext {
  files: File[];
  onProgress: (label: string, done: number, total: number) => void;
  signal?: AbortSignal;
  /** Used only locally in browser for protect_pdf / unlock_pdf; never sent to server. */
  password?: string;
}
export type ToolHandler = (plan: ToolPlan, ctx: ToolRunContext) => Promise<ToolOutput>;

const baseName = (name: string) => name.replace(/\.[^.]+$/, '') || 'file';
async function pdfPageCount(blob: Blob): Promise<number> {
  const text = new TextDecoder('latin1').decode(await blob.arrayBuffer());
  return (text.match(/\/Type\s*\/Page(?![s\w])/g) || []).length;
}

const HANDLERS = new Map<string, ToolHandler>();
export function registerToolHandler(toolId: string, handler: ToolHandler) { HANDLERS.set(toolId, handler); }
export function getToolHandler(toolId: string): ToolHandler | undefined { return HANDLERS.get(toolId); }

registerToolHandler('pdf_to_image', async (plan, ctx) => {
  if (plan.tool !== 'pdf_to_image') throw new Error('Wrong tool');
  const src = ctx.files[plan.args.fileIndex];
  if (!src) throw new Error('PDF not found. Attach it again with +.');
  ctx.onProgress('Converting', 0, 0);
  const pages = await renderPdfToImages(src, plan.args, (done, total) => ctx.onProgress('Converting', done, total));
  return {
    kind: 'images', pages, ext: plan.args.format === 'png' ? 'png' : 'jpg', base: baseName(src.name),
    warning: pages.some(p => p.blankWarning) ? 'Some pages look blank (all white). The PDF may really have blank pages, please check.' : undefined,
    toast: `${pages.length} page${pages.length > 1 ? 's' : ''} converted`,
  };
});

registerToolHandler('images_to_pdf', async (plan, ctx) => {
  if (plan.tool !== 'images_to_pdf') throw new Error('Wrong tool');
  let imgs = ctx.files.filter(f => isImageFile(f));
  const seq = (plan.args.sequence || '').split(',').filter(Boolean).map(Number);
  if (seq.length === imgs.length && seq.every(k => imgs[k - 1])) imgs = seq.map(k => imgs[k - 1]);
  else if (plan.args.order === 'reverse') imgs = [...imgs].reverse();
  else if (plan.args.order === 'by_name') imgs = [...imgs].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  ctx.onProgress('Creating PDF', 0, imgs.length);
  const base = plan.args.orientation || 'auto';
  const turns = new Map((plan.args.turns || '').split(',').filter(Boolean).map(t => [Number(t.split(':')[0]), t.endsWith('L') ? 'landscape' as const : 'portrait' as const]));
  const blob = await imagesToPdf(imgs, plan.args.pageSize, imgs.map((_, i) => turns.get(i + 1) ?? base));
  const count = await pdfPageCount(blob);
  const name = imgs.length === 1 ? `${baseName(imgs[0].name)}.pdf` : `images-${imgs.length}-pages.pdf`;
  return {
    kind: 'pdf', blob, name, pages: count || imgs.length,
    warning: count && count !== imgs.length ? `The PDF has ${count} pages but you added ${imgs.length} photos. Please try again.` : undefined,
    toast: 'PDF created',
  };
});

/** Files in the order the plan asks for (custom sequence, reverse, by name). */
function ordered<T extends { name: string }>(list: T[], order?: string, sequence?: string): T[] {
  const seq = (sequence || '').split(',').filter(Boolean).map(Number);
  if (seq.length === list.length && seq.every(k => list[k - 1])) return seq.map(k => list[k - 1]);
  if (order === 'reverse') return [...list].reverse();
  if (order === 'by_name') return [...list].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return list;
}

registerToolHandler('merge_pdf', async (plan, ctx) => {
  if (plan.tool !== 'merge_pdf') throw new Error('Wrong tool');
  const pdfs = ordered(ctx.files.filter(f => isPdfFile(f)), plan.args.order, plan.args.sequence);
  if (pdfs.length < 2) throw new Error('Add 2 or more PDFs to merge.');
  const { mergePdfs } = await import('./pdfMergeSplit');
  ctx.onProgress('Merging', 0, pdfs.length);
  const out = await mergePdfs(pdfs, (d, t) => ctx.onProgress('Merging', d, t));
  return { kind: 'pdf', blob: out.blob, name: out.name, pages: out.pages, toast: `${pdfs.length} PDFs merged` };
});

registerToolHandler('split_pdf', async (plan, ctx) => {
  if (plan.tool !== 'split_pdf') throw new Error('Wrong tool');
  const src = ctx.files[plan.args.fileIndex];
  if (!src || !isPdfFile(src)) throw new Error('PDF not found. Attach it again with +.');
  const { splitPdf, pdfPageTotal } = await import('./pdfMergeSplit');
  ctx.onProgress('Splitting', 0, 0);
  const total = await pdfPageTotal(src);
  let groups: number[][];
  if (plan.args.mode === 'extract') groups = [parsePages(plan.args.pages || 'all', total).pages];
  else if (plan.args.mode === 'groups') groups = groupsToPages(plan.args.groups, total);
  else groups = parsePages(plan.args.pages || 'all', total).pages.map(p => [p]);
  if (!groups.length || !groups.some(g => g.length)) throw new Error(`This PDF has only ${total} page${total === 1 ? '' : 's'}. Please choose pages from 1 to ${total}.`);
  const parts = await splitPdf(src, groups, (d, t) => ctx.onProgress('Splitting', d, t));
  if (plan.args.mode === 'extract' || parts.length === 1) {
    const p = parts[0];
    return { kind: 'pdf', blob: p.blob, name: p.name, pages: p.pages, toast: 'PDF ready' };
  }
  return { kind: 'pdfs', parts, toast: `${parts.length} PDFs made` };
});

registerToolHandler('compress_pdf', async (plan, ctx) =>
  (await import('./tools/compressPdf')).run(plan, ctx));

registerToolHandler('pdf_to_office', async (plan, ctx) => {
  if (plan.tool !== 'pdf_to_office') throw new Error('Wrong tool');
  const src = ctx.files[plan.args.fileIndex];
  if (!src || !isPdfFile(src)) throw new Error('PDF not found. Attach it again with +.');
  const { pdfToOffice } = await import('./pdfToOffice');
  const label = { docx: 'Word', xlsx: 'Excel', pptx: 'PowerPoint', txt: 'Text' }[plan.args.target];
  ctx.onProgress(`Making ${label}`, 0, 0);
  const pages = plan.args.pages && plan.args.pages !== 'all' ? parsePages(plan.args.pages).pages : 'all';
  const out = await pdfToOffice(src, plan.args.target, pages, (d, t) => ctx.onProgress(`Making ${label}`, d, t));
  return { kind: 'file', blob: out.blob, name: out.name, pages: out.pages, toast: `${label} file ready` };
});

registerToolHandler('protect_pdf', async (plan, ctx) =>
  (await import('./tools/protectPdf')).run(plan, ctx));

registerToolHandler('unlock_pdf', async (plan, ctx) =>
  (await import('./tools/unlockPdf')).run(plan, ctx));

registerToolHandler('edit_pdf', async (plan, ctx) =>
  (await import('./tools/editPdfChat')).run(plan, ctx));

registerToolHandler('edit_image', async (plan, ctx) =>
  (await import('./tools/editImageRun')).run(plan, ctx));

registerToolHandler('image_converter', async (plan, ctx) =>
  (await import('./tools/imageConverterRun')).run(plan, ctx));
