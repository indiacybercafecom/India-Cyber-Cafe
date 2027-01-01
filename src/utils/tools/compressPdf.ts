/**
 * Client-side PDF compressor (lazy-loaded). Runs in a Web Worker when OffscreenCanvas
 * is supported, with an automatic main-thread fallback for older mobile browsers.
 * Files never leave the user's device.
 */
import type { ToolOutput, ToolRunContext } from '../toolHandlers';
import type { ToolPlan } from '../toolsIntent';
import { COMPRESS_PRESETS, buildPdfBytes, type CompressLevel, type CompressedPdfPage } from './compressPdfShared';

export const MAX_COMPRESS_PDF_BYTES = 50 * 1024 * 1024; // 50 MB

export interface CompressPdfResult {
  blob: Blob;
  name: string;
  pages: number;
  sizeBefore: number;
  sizeAfter: number;
  savedPercent: number;
  keptOriginal: boolean;
  warning?: string;
}

const baseName = (name: string) => name.replace(/\.[^.]+$/, '') || 'file';

function createAbortError(): Error {
  const err = new Error('Compression cancelled.');
  err.name = 'AbortError';
  return err;
}

function mapPdfError(err: any): Error {
  if (err?.name === 'AbortError') return err;
  if (err?.name === 'PasswordException') return new Error('This PDF is password protected.');
  if (err?.name === 'InvalidPDFException' || err?.name === 'FormatError') {
    return new Error('This PDF could not be opened. Please check the file.');
  }
  return new Error(err?.message || 'This PDF could not be opened. Please check the file.');
}

async function compressOnMainThread(
  data: ArrayBuffer,
  level: CompressLevel,
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<{ blob: Blob; pages: number }> {
  const pdfjsLib = await import('pdfjs-dist');
  const workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;

  let loadingTask: any = null;
  try {
    loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(data) });
    const pdf = await loadingTask.promise;
    const total = pdf.numPages;
    if (!total || total < 1) throw new Error('This PDF has no pages.');

    const preset = COMPRESS_PRESETS[level] || COMPRESS_PRESETS.medium;
    const pages: CompressedPdfPage[] = [];
    onProgress?.(0, total);

    for (let i = 1; i <= total; i++) {
      if (signal?.aborted) throw createAbortError();
      const page = await pdf.getPage(i);
      const baseViewport = page.getViewport({ scale: 1 });
      const rawViewport = page.getViewport({ scale: preset.scale });
      const cap = Math.min(1, preset.maxSide / Math.max(rawViewport.width, rawViewport.height, 1));
      const viewport = page.getViewport({ scale: preset.scale * cap });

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
        canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Could not compress PDF page.'))), 'image/jpeg', preset.quality)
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
      // Yield so low-end phone UI stays responsive between pages.
      await new Promise(r => setTimeout(r, 0));
    }

    const outBytes = buildPdfBytes(pages);
    return { blob: new Blob([outBytes], { type: 'application/pdf' }), pages: total };
  } catch (err) {
    throw mapPdfError(err);
  } finally {
    try { await loadingTask?.destroy(); } catch { /* ignore */ }
  }
}

async function compressInWorker(
  file: File,
  level: CompressLevel,
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<{ blob: Blob; pages: number }> {
  const data = await file.arrayBuffer();
  if (signal?.aborted) throw createAbortError();

  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') {
    return compressOnMainThread(data, level, onProgress, signal);
  }

  return new Promise<{ blob: Blob; pages: number }>((resolve, reject) => {
    let worker: Worker | null = null;
    let settled = false;
    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
      if (worker) { worker.terminate(); worker = null; }
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(createAbortError());
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    try {
      worker = new Worker(new URL('./compressPdf.worker.ts', import.meta.url), { type: 'module' });
      const copy = data.slice(0); // keep `data` intact in case we fall back to main thread
      worker.onmessage = (event: MessageEvent<any>) => {
        if (settled) return;
        const msg = event.data;
        if (msg?.type === 'progress') {
          onProgress?.(msg.done, msg.total);
        } else if (msg?.type === 'done') {
          settled = true;
          cleanup();
          resolve({ blob: new Blob([msg.buffer], { type: 'application/pdf' }), pages: msg.pages });
        } else if (msg?.type === 'fallback') {
          settled = true;
          cleanup();
          compressOnMainThread(data, level, onProgress, signal).then(resolve, reject);
        } else if (msg?.type === 'error') {
          settled = true;
          cleanup();
          reject(new Error(msg.message || 'This PDF could not be opened. Please check the file.'));
        }
      };
      worker.onerror = () => {
        if (settled) return;
        settled = true;
        cleanup();
        compressOnMainThread(data, level, onProgress, signal).then(resolve, reject);
      };
      worker.postMessage({ data: copy, level }, [copy]);
    } catch {
      cleanup();
      compressOnMainThread(data, level, onProgress, signal).then(resolve, reject);
    }
  });
}

export async function compressPdfFile(
  file: File,
  level: CompressLevel = 'medium',
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<CompressPdfResult> {
  if (!file) throw new Error('PDF not found. Attach it again with +.');
  if (file.size > MAX_COMPRESS_PDF_BYTES) throw new Error('PDF is too big. Max 50 MB.');

  const { blob, pages } = await compressInWorker(file, level, onProgress, signal);
  const name = `${baseName(file.name)}-compressed.pdf`;

  if (blob.size >= file.size) {
    return {
      blob: file,
      name,
      pages,
      sizeBefore: file.size,
      sizeAfter: file.size,
      savedPercent: 0,
      keptOriginal: true,
      warning: 'This PDF is already small. Size did not go down much.',
    };
  }

  const saved = 1 - blob.size / file.size;
  return {
    blob,
    name,
    pages,
    sizeBefore: file.size,
    sizeAfter: blob.size,
    savedPercent: Math.round(saved * 100),
    keptOriginal: false,
    warning: saved < 0.05 ? 'This PDF is already small. Size did not go down much.' : undefined,
  };
}

export async function run(plan: ToolPlan, ctx: ToolRunContext): Promise<ToolOutput> {
  if (plan.tool !== 'compress_pdf') throw new Error('Wrong tool');
  const src = ctx.files[plan.args.fileIndex];
  if (!src) throw new Error('PDF not found. Attach it again with +.');
  if (src.size > MAX_COMPRESS_PDF_BYTES) throw new Error('PDF is too big. Max 50 MB.');

  ctx.onProgress('Compressing', 0, 0);
  const result = await compressPdfFile(
    src,
    plan.args.level,
    (done, total) => ctx.onProgress('Compressing', done, total),
    ctx.signal,
  );
  return {
    kind: 'pdf',
    blob: result.blob,
    name: result.name,
    pages: result.pages,
    sizeBefore: result.sizeBefore,
    sizeAfter: result.sizeAfter,
    // pages are re-saved as pictures: say so, since text can no longer be selected or searched
    warning: [result.warning, result.keptOriginal ? '' : 'Note: text in the compressed PDF is now part of the page image, so it cannot be selected or searched.'].filter(Boolean).join(' ') || undefined,
    toast: result.keptOriginal ? 'PDF is already optimized' : `PDF ${result.savedPercent}% smaller`,
  };
}
