/**
 * Shared PDF -> image renderer used by the PDF to Image page and the AI chat.
 * Runs fully in the browser (pdf.js). Includes a blank-page guard.
 */
export type ImageFormat = 'jpeg' | 'png';
export type RenderQuality = 'normal' | 'high';

export interface RenderedPage { index: number; url: string; blob: Blob; blankWarning?: boolean }

async function loadPdfjs() {
  const pdfjsLib = await import('pdfjs-dist');
  const workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;
  return pdfjsLib;
}

export async function countPdfPages(file: File): Promise<number | undefined> {
  try {
    const pdfjsLib = await loadPdfjs();
    const task = pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
    const pdf = await task.promise;
    const n = pdf.numPages;
    await task.destroy();
    return n;
  } catch {
    return undefined;
  }
}

/** "all" | "2" | "1-3" | "1,4,6-7" -> sorted unique page numbers within 1..total */
export function parsePageSpec(spec: string | undefined, total: number): number[] {
  const s = (spec || 'all').trim().toLowerCase();
  if (!s || s === 'all') return Array.from({ length: total }, (_, i) => i + 1);
  const set = new Set<number>();
  for (const part of s.split(',')) {
    const m = part.trim().match(/^(\d+)(?:-(\d+))?$/);
    if (!m) continue;
    let a = Number(m[1]);
    let b = m[2] ? Number(m[2]) : a;
    if (a > b) [a, b] = [b, a];
    for (let i = Math.max(1, a); i <= Math.min(total, b); i++) set.add(i);
  }
  const out = [...set].sort((x, y) => x - y);
  return out.length ? out : Array.from({ length: total }, (_, i) => i + 1);
}

/** True when every sampled pixel is (near) white: the page rendered empty. */
function looksBlank(ctx: CanvasRenderingContext2D, w: number, h: number): boolean {
  try {
    const step = Math.max(1, Math.floor(Math.min(w, h) / 60));
    const data = ctx.getImageData(0, 0, w, h).data;
    for (let y = 0; y < h; y += step) {
      for (let x = 0; x < w; x += step) {
        const i = (y * w + x) * 4;
        if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

export async function renderPdfToImages(
  file: File,
  opts: { format: ImageFormat; quality: RenderQuality; pages?: string },
  onProgress?: (done: number, total: number, pages: RenderedPage[]) => void,
): Promise<RenderedPage[]> {
  const pdfjsLib = await loadPdfjs();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const pdf = await loadingTask.promise;
  const wanted = parsePageSpec(opts.pages, pdf.numPages);
  const scale = opts.quality === 'high' ? 2.5 : 1.5;
  const out: RenderedPage[] = [];
  onProgress?.(0, wanted.length, out);
  try {
    for (let n = 0; n < wanted.length; n++) {
      const i = wanted[n];
      const page = await pdf.getPage(i);
      const viewport = page.getViewport({ scale });
      const draw = async () => {
        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('Canvas not supported on this device.');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport, canvas } as any).promise;
        return { canvas, ctx };
      };
      let { canvas, ctx } = await draw();
      let blank = looksBlank(ctx, canvas.width, canvas.height);
      if (blank) ({ canvas, ctx } = await draw()); // retry once
      blank = blank && looksBlank(ctx, canvas.width, canvas.height);
      const blob: Blob = await new Promise((resolve, reject) =>
        canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Could not create image.'))), `image/${opts.format}`, 0.92)
      );
      out.push({ index: i, blob, url: URL.createObjectURL(blob), blankWarning: blank || undefined });
      page.cleanup();
      onProgress?.(n + 1, wanted.length, [...out]);
    }
  } finally {
    await loadingTask.destroy();
  }
  return out;
}
