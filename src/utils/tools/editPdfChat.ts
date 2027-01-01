/**
 * Edit PDF from the /tools chat (lazy-loaded): rotate pages, delete pages,
 * add page numbers. Uses the same export engine as the Edit PDF page.
 */
import type { ToolOutput, ToolRunContext } from '../toolHandlers';
import { parsePages, type ToolPlan } from '../toolsIntent';
import { DEFAULT_OPTIONS, normRot, type PageItem } from './editPdfModel';
import { buildEditedPdf, loadPdfLib, MAX_EDIT_PDF_BYTES, unlockForEditing } from './editPdf';

const baseName = (name: string) => name.replace(/\.[^.]+$/, '') || 'file';

export async function run(plan: ToolPlan, ctx: ToolRunContext): Promise<ToolOutput> {
  if (plan.tool !== 'edit_pdf') throw new Error('Wrong tool');
  const src = ctx.files[plan.args.fileIndex];
  if (!src) throw new Error('PDF not found. Attach it again with +.');
  if (src.size > MAX_EDIT_PDF_BYTES) throw new Error('PDF is too big. Max 100 MB.');
  const { action, angle } = plan.args;
  if (action === 'editor') throw new Error('Tap "Open editor" to edit this PDF.');
  let bytes = await src.arrayBuffer();
  let doc;
  try {
    doc = await loadPdfLib(bytes.slice(0));
  } catch (err: any) {
    if (!/password/i.test(err?.message || '')) throw err;
    // password-protected: ask on device, unlock, then edit
    const { askPassword } = await import('../pdfPassword');
    let wrong = false;
    for (;;) {
      const pw = await askPassword(src.name, wrong);
      if (pw === null) throw new Error('This PDF is password protected. Enter the password to edit it.');
      try {
        ctx.onProgress('Unlocking', 0, 0);
        bytes = await unlockForEditing(bytes, pw, (d, t) => ctx.onProgress('Unlocking', d, t));
        break;
      } catch (e: any) {
        if (e?.name === 'PasswordException') { wrong = true; continue; }
        throw e;
      }
    }
    doc = await loadPdfLib(bytes.slice(0));
  }
  const total = doc.getPageCount();
  if (!total) throw new Error('This PDF has no pages.');
  let items: PageItem[] = doc.getPages().map((p, i) => {
    const { width, height } = p.getCropBox();
    return { key: `p${i}`, src: { kind: 'pdf', doc: 0, index: i }, w: width, h: height, baseRotation: normRot(p.getRotation().angle), rotation: 0, objects: [] };
  });
  const chosen = new Set(parsePages(plan.args.pages || 'all', total).pages);
  let opts = DEFAULT_OPTIONS;
  let toast = 'PDF ready';
  let label = 'Editing';
  if (action === 'rotate') {
    if (!chosen.size) throw new Error(`This PDF has only ${total} page${total === 1 ? '' : 's'}.`);
    const deg = angle === 'left' ? -90 : angle === '180' ? 180 : 90;
    items = items.map((p, i) => (chosen.has(i + 1) ? { ...p, rotation: normRot(deg) } : p));
    toast = `${chosen.size} page${chosen.size === 1 ? '' : 's'} rotated`;
    label = 'Rotating';
  } else if (action === 'delete') {
    // pages = the pages to KEEP
    if (!chosen.size) throw new Error('That removes every page. Which pages to keep?');
    if (chosen.size === total) throw new Error('Which page to delete? Say "delete page 3".');
    const removed = total - chosen.size;
    items = items.filter((_, i) => chosen.has(i + 1));
    toast = `${removed} page${removed === 1 ? '' : 's'} deleted`;
    label = 'Deleting pages';
  } else if (action === 'numbers') {
    opts = { ...DEFAULT_OPTIONS, numbers: { ...DEFAULT_OPTIONS.numbers, enabled: true } };
    toast = 'Page numbers added';
    label = 'Adding page numbers';
  }
  ctx.onProgress(label, 0, items.length);
  const out = await buildEditedPdf([{ name: src.name, bytes }], items, opts, (d, t) => ctx.onProgress(label, d, t), ctx.signal);
  const blob = new Blob([out as BlobPart], { type: 'application/pdf' });
  return { kind: 'pdf', blob, name: `${baseName(src.name)}-edited.pdf`, pages: items.length, toast };
}
