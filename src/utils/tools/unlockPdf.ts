/**
 * Client-side PDF password remover / unlocker (lazy-loaded).
 * Opens encrypted PDFs (RC4-40/128, AES-128/256) with pdfjs-dist in the browser
 * and rebuilds a clean unencrypted PDF. Files and passwords never leave the device.
 */
import type { ToolOutput, ToolRunContext } from '../toolHandlers';
import type { ToolPlan } from '../toolsIntent';
import { buildPdfBytes, type CompressedPdfPage } from './compressPdfShared';

export const MAX_UNLOCK_PDF_BYTES = 50 * 1024 * 1024; // 50 MB

export interface UnlockPdfResult {
  blob: Blob;
  name: string;
  pages: number;
}

const baseName = (name: string) => name.replace(/\.[^.]+$/, '') || 'file';

function createAbortError(): Error {
  const err = new Error('Cancelled.');
  err.name = 'AbortError';
  return err;
}

function mapUnlockError(err: any): Error {
  if (err?.name === 'AbortError') return err;
  if (err?.name === 'PasswordException') {
    if (err?.code === 2) return new Error('Wrong password. Please try again.');
    return new Error('Please enter the PDF password.');
  }
  if (err?.name === 'InvalidPDFException' || err?.name === 'FormatError') {
    return new Error('This PDF could not be opened. Please check the file.');
  }
  return new Error(err?.message || 'Could not unlock this PDF.');
}

export async function unlockPdfFile(
  file: File,
  password: string,
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<UnlockPdfResult> {
  if (!file) throw new Error('PDF not found. Attach it again with +.');
  if (file.size > MAX_UNLOCK_PDF_BYTES) throw new Error('PDF is too big. Max 50 MB.');

  const rawBuffer = await file.arrayBuffer();
  if (signal?.aborted) throw createAbortError();

  const pdfjsLib = await import('pdfjs-dist');
  const workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;

  // Check first whether the PDF is already unlocked (no password needed).
  let probeTask: any = null;
  let alreadyOpen = false;
  try {
    probeTask = pdfjsLib.getDocument({ data: new Uint8Array(rawBuffer.slice(0)) });
    await probeTask.promise;
    alreadyOpen = true;
  } catch (err: any) {
    if (err?.name !== 'PasswordException') {
      throw mapUnlockError(err);
    }
  } finally {
    try { await probeTask?.destroy(); } catch { /* ignore */ }
  }

  if (alreadyOpen) {
    throw new Error('This PDF is not password protected.');
  }

  if (!password) {
    throw new Error('Please enter the PDF password.');
  }

  // real decrypt first: keeps text, links and size
  try {
    const { decryptPdf } = await import('./pdfDecrypt');
    const real = await decryptPdf(rawBuffer, password);
    if (real) {
      const { PDFDocument } = await import('pdf-lib');
      const total = (await PDFDocument.load(real)).getPageCount();
      onProgress?.(total, total);
      return { blob: new Blob([real as BlobPart], { type: 'application/pdf' }), name: `${baseName(file.name)}-unlocked.pdf`, pages: total };
    }
  } catch (err: any) {
    if (err?.name === 'PasswordException') throw new Error('Wrong password. Please try again.');
  }

  let loadingTask: any = null;
  try {
    loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(rawBuffer.slice(0)), password });
    const pdf = await loadingTask.promise;
    const total = pdf.numPages;
    if (!total || total < 1) throw new Error('This PDF has no pages.');

    const pages: CompressedPdfPage[] = [];
    const scale = 2.0;
    const maxSide = 2600;
    onProgress?.(0, total);

    for (let i = 1; i <= total; i++) {
      if (signal?.aborted) throw createAbortError();
      const page = await pdf.getPage(i);
      const baseViewport = page.getViewport({ scale: 1 });
      const rawViewport = page.getViewport({ scale });
      const cap = Math.min(1, maxSide / Math.max(rawViewport.width, rawViewport.height, 1));
      const viewport = page.getViewport({ scale: scale * cap });

      const width = Math.max(1, Math.floor(viewport.width));
      const height = Math.max(1, Math.floor(viewport.height));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas not supported on this device.');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      await page.render({ canvasContext: ctx, viewport, canvas } as any).promise;

      const jpegBlob: Blob = await new Promise((resolve, reject) =>
        canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Could not unlock PDF page.'))), 'image/jpeg', 0.92)
      );
      pages.push({
        bytes: new Uint8Array(await jpegBlob.arrayBuffer()),
        width,
        height,
        pw: baseViewport.width,
        ph: baseViewport.height,
      });
      page.cleanup();
      onProgress?.(i, total);
      await new Promise(r => setTimeout(r, 0));
    }

    const outBytes = buildPdfBytes(pages);
    return {
      blob: new Blob([outBytes], { type: 'application/pdf' }),
      name: `${baseName(file.name)}-unlocked.pdf`,
      pages: total,
    };
  } catch (err) {
    throw mapUnlockError(err);
  } finally {
    try { await loadingTask?.destroy(); } catch { /* ignore */ }
  }
}

export async function run(plan: ToolPlan, ctx: ToolRunContext): Promise<ToolOutput> {
  if (plan.tool !== 'unlock_pdf') throw new Error('Wrong tool');
  const src = ctx.files[plan.args.fileIndex];
  if (!src) throw new Error('PDF not found. Attach it again with +.');
  if (src.size > MAX_UNLOCK_PDF_BYTES) throw new Error('PDF is too big. Max 50 MB.');
  const password = ctx.password || '';
  if (!password) {
    throw new Error('Enter the PDF password in the box above and tap Start.');
  }

  ctx.onProgress('Unlocking', 0, 0);
  const result = await unlockPdfFile(
    src,
    password,
    (done, total) => ctx.onProgress('Unlocking', done, total),
    ctx.signal,
  );
  return {
    kind: 'pdf',
    blob: result.blob,
    name: result.name,
    pages: result.pages,
    toast: 'PDF unlocked',
  };
}
