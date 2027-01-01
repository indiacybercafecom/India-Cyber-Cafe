/**
 * Merge and split PDFs in the browser with pdf-lib (loaded only when used).
 * Files never leave the device.
 */
export interface PdfPart { blob: Blob; name: string; pages: number }

const baseName = (name: string) => name.replace(/\.[^.]+$/, '') || 'file';

async function loadLib() {
  return import('pdf-lib');
}

async function open(lib: typeof import('pdf-lib'), file: File) {
  try {
    return await lib.PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
  } catch (e: any) {
    const msg = String(e?.message || e);
    if (/encrypt/i.test(msg)) throw new Error(`"${file.name}" is password protected. Please remove the password first.`);
    throw new Error(`"${file.name}" could not be opened. Please check the file.`);
  }
}

async function toBlob(doc: { save: () => Promise<Uint8Array> }): Promise<Blob> {
  const bytes = await doc.save();
  return new Blob([bytes as BlobPart], { type: 'application/pdf' });
}

/** Join PDFs in the given order into one PDF. */
export async function mergePdfs(files: File[], onProgress?: (done: number, total: number) => void): Promise<PdfPart> {
  if (files.length < 2) throw new Error('Add 2 or more PDFs to merge.');
  const lib = await loadLib();
  const out = await lib.PDFDocument.create();
  for (let i = 0; i < files.length; i++) {
    const src = await open(lib, files[i]);
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach(p => out.addPage(p));
    onProgress?.(i + 1, files.length);
  }
  const blob = await toBlob(out);
  return { blob, name: `merged-${files.length}-pdfs.pdf`, pages: out.getPageCount() };
}

/** Number of pages in a PDF (pdf-lib). */
export async function pdfPageTotal(file: File): Promise<number> {
  const lib = await loadLib();
  return (await open(lib, file)).getPageCount();
}

/**
 * Split one PDF into parts. Each group is a list of 1-based page numbers that becomes one PDF.
 * Pages outside the PDF are skipped; empty groups are dropped.
 */
export async function splitPdf(file: File, groups: number[][], onProgress?: (done: number, total: number) => void): Promise<PdfPart[]> {
  const lib = await loadLib();
  const src = await open(lib, file);
  const total = src.getPageCount();
  const clean = groups.map(g => g.filter(p => p >= 1 && p <= total)).filter(g => g.length);
  if (!clean.length) throw new Error(`This PDF has only ${total} page${total === 1 ? '' : 's'}.`);
  const parts: PdfPart[] = [];
  const base = baseName(file.name);
  for (let i = 0; i < clean.length; i++) {
    const g = clean[i];
    const doc = await lib.PDFDocument.create();
    const pages = await doc.copyPages(src, g.map(p => p - 1));
    pages.forEach(p => doc.addPage(p));
    const label = g.length === 1 ? `page-${g[0]}` : isRun(g) ? `pages-${g[0]}-${g[g.length - 1]}` : `part-${i + 1}`;
    parts.push({ blob: await toBlob(doc), name: `${base}-${label}.pdf`, pages: g.length });
    onProgress?.(i + 1, clean.length);
  }
  return parts;
}

const isRun = (g: number[]) => g.every((p, i) => i === 0 || p === g[i - 1] + 1);
