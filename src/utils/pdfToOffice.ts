/**
 * PDF -> Word / Excel / PowerPoint / Text, fully in the browser (pdf.js + officeWriter).
 * Word/Excel/Text use the PDF's text layer; a scanned PDF (no text) gets a clear message.
 * PowerPoint puts each page as a picture on its own slide.
 */
import { buildDocx, buildPptx, buildXlsx, itemsToRows } from './officeWriter';

export type OfficeTarget = 'docx' | 'xlsx' | 'pptx' | 'txt';
export const OFFICE_MIME: Record<OfficeTarget, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
};

async function loadPdfjs() {
  const pdfjsLib = await import('pdfjs-dist');
  const workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;
  return pdfjsLib;
}

export async function pdfToOffice(file: File, target: OfficeTarget, pages: number[] | 'all', onProgress?: (d: number, t: number) => void): Promise<{ blob: Blob; name: string; pages: number }> {
  const lib = await loadPdfjs();
  const task = lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  let pdf: any;
  try { pdf = await task.promise; } catch (e: any) {
    throw new Error(e?.name === 'PasswordException' ? 'This PDF is password protected.' : 'This PDF could not be opened. Please check the file.');
  }
  const list = (pages === 'all' ? Array.from({ length: pdf.numPages }, (_, i) => i + 1) : pages).filter(p => p >= 1 && p <= pdf.numPages);
  if (!list.length) throw new Error(`This PDF has only ${pdf.numPages} pages.`);
  const base = file.name.replace(/\.[^.]+$/, '') || 'file';
  try {
    if (target === 'pptx') {
      const slides: { jpeg: Uint8Array; w: number; h: number }[] = [];
      for (let i = 0; i < list.length; i++) {
        const page = await pdf.getPage(list[i]);
        const vp = page.getViewport({ scale: 2 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp, canvas } as any).promise;
        const blob: Blob = await new Promise((res, rej) => canvas.toBlob(b => (b ? res(b) : rej(new Error('Could not draw the page.'))), 'image/jpeg', 0.9));
        slides.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), w: canvas.width, h: canvas.height });
        page.cleanup(); onProgress?.(i + 1, list.length);
      }
      return { blob: new Blob([buildPptx(slides) as BlobPart], { type: OFFICE_MIME.pptx }), name: `${base}.pptx`, pages: list.length };
    }
    const rowsPerPage: string[][][] = [];
    for (let i = 0; i < list.length; i++) {
      const page = await pdf.getPage(list[i]);
      const tc = await page.getTextContent();
      rowsPerPage.push(itemsToRows(tc.items.filter((it: any) => 'str' in it).map((it: any) => ({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width || 0 }))));
      page.cleanup(); onProgress?.(i + 1, list.length);
    }
    if (!rowsPerPage.some(r => r.length)) throw new Error('This PDF has no text (it looks scanned). Word, Excel and Text need a PDF with text. Try PDF to PowerPoint or PDF to Image.');
    if (target === 'xlsx') {
      const bytes = buildXlsx(rowsPerPage.map((rows, i) => ({ name: `Page ${list[i]}`, rows })));
      return { blob: new Blob([bytes as BlobPart], { type: OFFICE_MIME.xlsx }), name: `${base}.xlsx`, pages: list.length };
    }
    const linesPerPage = rowsPerPage.map(rows => rows.map(cells => cells.join('    ')));
    if (target === 'txt') {
      const text = linesPerPage.map(l => l.join('\n')).join('\n\n\f\n');
      return { blob: new Blob([text], { type: 'text/plain;charset=utf-8' }), name: `${base}.txt`, pages: list.length };
    }
    return { blob: new Blob([buildDocx(linesPerPage) as BlobPart], { type: OFFICE_MIME.docx }), name: `${base}.docx`, pages: list.length };
  } finally {
    await task.destroy();
  }
}
