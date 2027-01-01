/// <reference lib="webworker" />
/**
 * Web Worker for PDF compression.
 * Uses OffscreenCanvas when supported so the main UI stays responsive on low-end phones.
 * If OffscreenCanvas is unavailable in this browser worker, posts { type: 'fallback' } so
 * the caller transparently runs on the main thread with event-loop yields.
 */
import { COMPRESS_PRESETS, buildPdfBytes, type CompressLevel, type CompressedPdfPage } from './compressPdfShared';

interface CompressRequest {
  data: ArrayBuffer;
  level: CompressLevel;
}

self.onmessage = async (event: MessageEvent<CompressRequest>) => {
  const { data, level } = event.data;
  if (typeof OffscreenCanvas === 'undefined') {
    self.postMessage({ type: 'fallback' });
    return;
  }

  let loadingTask: any = null;
  try {
    const pdfjsLib = await import('pdfjs-dist');
    const workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;

    loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(data),
      disableFontFace: true,
    });
    const pdf = await loadingTask.promise;
    const total = pdf.numPages;
    if (!total || total < 1) {
      self.postMessage({ type: 'error', code: 'EMPTY', message: 'This PDF has no pages.' });
      return;
    }

    const preset = COMPRESS_PRESETS[level] || COMPRESS_PRESETS.medium;
    const pages: CompressedPdfPage[] = [];
    self.postMessage({ type: 'progress', done: 0, total });

    for (let i = 1; i <= total; i++) {
      const page = await pdf.getPage(i);
      const baseViewport = page.getViewport({ scale: 1 });
      const rawViewport = page.getViewport({ scale: preset.scale });
      const cap = Math.min(1, preset.maxSide / Math.max(rawViewport.width, rawViewport.height, 1));
      const scale = preset.scale * cap;
      const viewport = page.getViewport({ scale });

      const width = Math.max(1, Math.floor(viewport.width));
      const height = Math.max(1, Math.floor(viewport.height));
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        self.postMessage({ type: 'fallback' });
        return;
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      await page.render({ canvasContext: ctx as any, viewport, canvas: canvas as any } as any).promise;

      const jpegBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: preset.quality });
      pages.push({
        bytes: new Uint8Array(await jpegBlob.arrayBuffer()),
        width,
        height,
        pw: baseViewport.width,
        ph: baseViewport.height,
      });
      page.cleanup();
      self.postMessage({ type: 'progress', done: i, total });
    }

    const outBytes = buildPdfBytes(pages);
    const outBuffer = outBytes.buffer.slice(outBytes.byteOffset, outBytes.byteOffset + outBytes.byteLength);
    (self as unknown as DedicatedWorkerGlobalScope).postMessage(
      { type: 'done', buffer: outBuffer, pages: total },
      [outBuffer]
    );
  } catch (err: any) {
    if (err?.name === 'PasswordException') {
      self.postMessage({ type: 'error', code: 'PASSWORD', message: 'This PDF is password protected.' });
    } else if (err?.name === 'InvalidPDFException' || err?.name === 'FormatError') {
      self.postMessage({ type: 'error', code: 'CORRUPT', message: 'This PDF could not be opened. Please check the file.' });
    } else {
      // Any worker-specific DOM/canvas quirk -> gracefully fall back to main thread.
      self.postMessage({ type: 'fallback', detail: err?.message });
    }
  } finally {
    try { await loadingTask?.destroy(); } catch { /* ignore cleanup errors */ }
  }
};
