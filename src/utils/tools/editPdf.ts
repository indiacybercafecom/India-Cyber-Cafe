/**
 * Edit PDF - export engine (browser, lazy-loaded).
 * Builds the final PDF with pdf-lib: page order, rotation, blank/image pages,
 * overlay objects (text, drawing, images, shapes, highlight, whiteout), page
 * numbers, watermark, header/footer and metadata. Files never leave the device.
 */
import type { PDFDocument as PDFDocumentT, PDFPage, PDFImage } from 'pdf-lib';
import {
  A4, anchorForCentre, displayToPdf, formatPageNumber, hexToRgb01, numberAnchor, pageNumberFor, placeBox, totalRot,
  type EditObj, type EditOptions, type PageItem, type Rot, type TextObj, type DrawObj, type LineObj,
} from './editPdfModel';

export const MAX_EDIT_PDF_BYTES = 100 * 1024 * 1024;
const RASTER_SCALE = 3; // ~216 dpi for text / drawings

export interface SourceDoc { name: string; bytes: ArrayBuffer }

export const FONT_CSS: Record<string, string> = {
  sans: '"Poppins", "Noto Sans", "Noto Sans Devanagari", Arial, sans-serif',
  serif: '"Times New Roman", "Noto Serif", "Noto Serif Devanagari", Georgia, serif',
  mono: '"Courier New", "Noto Sans Mono", monospace',
  hand: '"Segoe Script", "Bradley Hand", "Comic Sans MS", cursive',
};

/* ---------------- pdf.js (rendering) ---------------- */
let pdfjsPromise: Promise<any> | null = null;
export function loadPdfjs(): Promise<any> {
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      // legacy build: includes polyfills (e.g. Uint8Array.toHex) so older Android Chrome works
      const pdfjsLib: any = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const workerSrc = (await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')).default;
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;
      return pdfjsLib;
    })();
  }
  return pdfjsPromise;
}

/* ---------------- canvas helpers ---------------- */
function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

export function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of (text || '').split('\n')) {
    if (!para) { out.push(''); continue; }
    const words = para.split(/(\s+)/);
    let line = '';
    for (const w of words) {
      const test = line + w;
      if (ctx.measureText(test).width <= maxW || !line.trim()) { line = test; continue; }
      out.push(line.trimEnd());
      line = w.trimStart();
      // very long single word: break by characters
      while (ctx.measureText(line).width > maxW && line.length > 1) {
        let i = line.length - 1;
        while (i > 1 && ctx.measureText(line.slice(0, i)).width > maxW) i--;
        out.push(line.slice(0, i));
        line = line.slice(i);
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}

export function textFont(o: Pick<TextObj, 'bold' | 'italic' | 'font'>, px: number): string {
  return `${o.italic ? 'italic ' : ''}${o.bold ? '700' : '400'} ${px}px ${FONT_CSS[o.font] || FONT_CSS.sans}`;
}

/** Render a text object to a canvas of the given point size. */
export function rasterText(o: TextObj, wPt: number, hPt: number, dHpt: number, scale = RASTER_SCALE): HTMLCanvasElement {
  const c = makeCanvas(wPt * scale, hPt * scale);
  const ctx = c.getContext('2d')!;
  if (o.bg) { ctx.fillStyle = o.bg; ctx.fillRect(0, 0, c.width, c.height); }
  const px = o.size * dHpt * scale;
  const padX = px * 0.15;
  ctx.font = textFont(o, px);
  ctx.fillStyle = o.color;
  ctx.textBaseline = 'alphabetic';
  const lines = wrapLines(ctx, o.text, c.width - padX * 2);
  const lh = px * 1.25;
  lines.forEach((ln, i) => {
    const y = i * lh + px * 1.0;
    const tw = ctx.measureText(ln).width;
    const x = o.align === 'center' ? (c.width - tw) / 2 : o.align === 'right' ? c.width - padX - tw : padX;
    ctx.fillText(ln, x, y);
    if (o.underline && ln) { ctx.fillRect(x, y + px * 0.12, tw, Math.max(1, px * 0.06)); }
  });
  return c;
}

export function rasterDraw(o: DrawObj, wPt: number, hPt: number, dWpt: number, scale = RASTER_SCALE): HTMLCanvasElement {
  const c = makeCanvas(wPt * scale, hPt * scale);
  const ctx = c.getContext('2d')!;
  ctx.strokeStyle = o.color;
  ctx.lineWidth = Math.max(0.5, o.width * dWpt * scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of o.strokes) {
    if (s.length < 2) continue;
    ctx.beginPath();
    ctx.moveTo(s[0] * c.width, s[1] * c.height);
    if (s.length === 2) ctx.lineTo(s[0] * c.width + 0.1, s[1] * c.height + 0.1);
    for (let i = 2; i + 1 < s.length; i += 2) ctx.lineTo(s[i] * c.width, s[i + 1] * c.height);
    ctx.stroke();
  }
  return c;
}

export function rasterLine(o: LineObj, wPt: number, hPt: number, dWpt: number, scale = RASTER_SCALE): HTMLCanvasElement {
  const lw = Math.max(0.5, o.width * dWpt * scale);
  const c = makeCanvas(wPt * scale, hPt * scale);
  const ctx = c.getContext('2d')!;
  const a = { x: 0, y: o.dir === 0 ? 0 : c.height }; const b = { x: c.width, y: o.dir === 0 ? c.height : 0 };
  const [p1, p2] = o.rev ? [b, a] : [a, b];
  const x1 = p1.x; const y1 = p1.y; const x2 = p2.x; const y2 = p2.y;
  ctx.strokeStyle = o.color; ctx.fillStyle = o.color; ctx.lineWidth = lw; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  if (o.arrow) {
    const ang = Math.atan2(y2 - y1, x2 - x1); const L = lw * 4;
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - L * Math.cos(ang - 0.45), y2 - L * Math.sin(ang - 0.45));
    ctx.lineTo(x2 - L * Math.cos(ang + 0.45), y2 - L * Math.sin(ang + 0.45));
    ctx.closePath(); ctx.fill();
  }
  return c;
}

/** Plain single-line text (watermark / header / footer) as a canvas, any script. */
export function rasterLabel(text: string, sizePt: number, color: string, bold = false, scale = RASTER_SCALE): HTMLCanvasElement {
  const px = sizePt * scale;
  const probe = makeCanvas(10, 10).getContext('2d')!;
  const font = `${bold ? '700' : '400'} ${px}px ${FONT_CSS.sans}`;
  probe.font = font;
  const w = Math.ceil(probe.measureText(text).width + px * 0.2);
  const c = makeCanvas(w, px * 1.35);
  const ctx = c.getContext('2d')!;
  ctx.font = font; ctx.fillStyle = color; ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, px * 0.1, px * 1.05);
  return c;
}

async function canvasPng(c: HTMLCanvasElement): Promise<Uint8Array> {
  const blob: Blob = await new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('Canvas export failed'))), 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

async function dataUrlBytes(src: string): Promise<{ bytes: Uint8Array; type: 'png' | 'jpg' }> {
  const m = /^data:image\/(png|jpe?g)[^,]*;base64,/i.exec(src);
  if (m) {
    const bin = atob(src.slice(m[0].length));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { bytes, type: m[1].toLowerCase() === 'png' ? 'png' : 'jpg' };
  }
  // other formats (webp, gif...) -> draw to canvas -> png
  const img = await loadImage(src);
  const c = makeCanvas(img.naturalWidth, img.naturalHeight);
  c.getContext('2d')!.drawImage(img, 0, 0);
  return { bytes: await canvasPng(c), type: 'png' };
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('Image could not be opened.'));
    img.src = src;
  });
}

/** Read an image file as a data URL, downscaled to maxSide px (keeps memory low on phones). */
export async function fileToImageDataUrl(file: File, maxSide = 2400): Promise<{ src: string; w: number; h: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * k));
    const h = Math.max(1, Math.round(img.naturalHeight * k));
    const c = makeCanvas(w, h);
    const ctx = c.getContext('2d')!;
    const isPng = /png|webp|gif|svg/i.test(file.type);
    if (!isPng) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); }
    ctx.drawImage(img, 0, 0, w, h);
    return { src: c.toDataURL(isPng ? 'image/png' : 'image/jpeg', 0.92), w, h };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/* ---------------- export ---------------- */
export interface BuildProgress { (done: number, total: number): void }

function mapLoadError(err: any): Error {
  const msg = String(err?.message || '');
  if (/encrypt/i.test(msg) || err?.name === 'EncryptedPDFError') return new Error('This PDF is password protected. Unlock it first.');
  return new Error('This PDF could not be opened. Please check the file.');
}

export async function loadPdfLib(bytes: ArrayBuffer): Promise<PDFDocumentT> {
  const { PDFDocument } = await import('pdf-lib');
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (err) {
    console.warn('[edit-pdf] pdf-lib load failed', err);
    throw mapLoadError(err);
  }
}

export async function buildEditedPdf(
  docs: SourceDoc[],
  pages: PageItem[],
  opts: EditOptions,
  onProgress?: BuildProgress,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  if (!pages.length) throw new Error('No pages left. Add at least one page.');
  const lib = await import('pdf-lib');
  const { PDFDocument, StandardFonts, rgb, degrees, BlendMode } = lib;
  const out = await PDFDocument.create();

  // copy source pages, grouped per document (one copyPages call per doc)
  const needed = new Map<number, number[]>();
  pages.forEach(p => { if (p.src.kind === 'pdf') { const arr = needed.get(p.src.doc) || []; arr.push(p.src.index); needed.set(p.src.doc, arr); } });
  const copied = new Map<string, PDFPage>();
  for (const [docIdx, idxs] of needed) {
    const src = await loadPdfLib(docs[docIdx].bytes.slice(0));
    const uniq = [...new Set(idxs)];
    const cp = await out.copyPages(src, uniq);
    uniq.forEach((pi, k) => copied.set(`${docIdx}:${pi}`, cp[k]));
  }

  const font = await out.embedFont(StandardFonts.Helvetica);
  const imgCache = new Map<string, PDFImage>();
  const embedSrc = async (src: string): Promise<PDFImage> => {
    const hit = imgCache.get(src);
    if (hit) return hit;
    const { bytes, type } = await dataUrlBytes(src);
    const img = type === 'png' ? await out.embedPng(bytes) : await out.embedJpg(bytes);
    imgCache.set(src, img);
    return img;
  };
  const used = new Set<string>();
  const labelCache = new Map<string, PDFImage>();
  const embedLabel = async (text: string, size: number, color: string, bold = false) => {
    const k = `${text}|${size}|${color}|${bold}`;
    const hit = labelCache.get(k);
    if (hit) return hit;
    const img = await out.embedPng(await canvasPng(rasterLabel(text, size, color, bold)));
    labelCache.set(k, img);
    return img;
  };
  const toRgb = (hex: string) => { const c = hexToRgb01(hex); return rgb(c.r, c.g, c.b); };

  const count = pages.length;
  for (let i = 0; i < count; i++) {
    if (signal?.aborted) { const e = new Error('Cancelled.'); e.name = 'AbortError'; throw e; }
    const item = pages[i];
    let page: PDFPage;
    if (item.src.kind === 'pdf') {
      const key = `${item.src.doc}:${item.src.index}`;
      let cp = copied.get(key)!;
      if (used.has(key)) {
        // duplicated page: copy again so each output page is its own object
        const src = await loadPdfLib(docs[item.src.doc].bytes.slice(0));
        [cp] = await out.copyPages(src, [item.src.index]);
      }
      used.add(key);
      page = out.addPage(cp);
    } else if (item.src.kind === 'image') {
      page = out.addPage([item.w, item.h]);
      const img = await embedSrc(item.src.src);
      const k = Math.min(item.w / img.width, item.h / img.height);
      const w = img.width * k; const h = img.height * k;
      page.drawImage(img, { x: (item.w - w) / 2, y: (item.h - h) / 2, width: w, height: h });
    } else {
      page = out.addPage([item.w || A4[0], item.h || A4[1]]);
    }

    const r: Rot = totalRot(item);
    page.setRotation(degrees(r));
    const crop = page.getCropBox();
    const W = crop.width; const H = crop.height; const ox = crop.x; const oy = crop.y;
    const dW = r === 90 || r === 270 ? H : W;
    const dH = r === 90 || r === 270 ? W : H;
    const geo = { W, H, r, ox, oy };

    for (const o of item.objects) await drawObject(o);

    // header / footer
    const hf = opts.headerFooter;
    for (const [text, top] of [[hf.header, true], [hf.footer, false]] as const) {
      const t = (text || '').replace(/\{n\}/g, String(i + 1)).replace(/\{total\}/g, String(count)).trim();
      if (!t) continue;
      const img = await embedLabel(t, hf.size, hf.color);
      const w = img.width / RASTER_SCALE; const h = img.height / RASTER_SCALE;
      const m = 18;
      const left = hf.align === 'left' ? m : hf.align === 'right' ? dW - m - w : (dW - w) / 2;
      const topY = top ? m : dH - m - h;
      const a = placeBox({ x: left / dW, y: topY / dH, w: w / dW, h: h / dH }, geo);
      page.drawImage(img, { x: a.x, y: a.y, width: a.width, height: a.height, rotate: degrees(a.rotate) });
    }

    // page number
    const pn = pageNumberFor(opts.numbers, i, count);
    if (pn) {
      const text = formatPageNumber(opts.numbers.format, pn.n, pn.total);
      const size = opts.numbers.size;
      const tw = font.widthOfTextAtSize(text, size);
      const th = font.heightAtSize(size, { descender: false });
      const at = numberAnchor(opts.numbers.position, tw, th, dW, dH, opts.numbers.margin);
      const p = displayToPdf(at.u, at.v, W, H, r, ox, oy);
      page.drawText(text, { x: p.x, y: p.y, size, font, color: toRgb(opts.numbers.color), rotate: degrees(r) });
    }

    // watermark (centre, any script)
    const wm = opts.watermark;
    if (wm.enabled && wm.text.trim()) {
      const img = await embedLabel(wm.text.trim(), wm.size, wm.color, true);
      let w = img.width / RASTER_SCALE; let h = img.height / RASTER_SCALE;
      const maxW = Math.hypot(dW, dH) * 0.9;
      if (w > maxW) { h *= maxW / w; w = maxW; }
      const c = displayToPdf(0.5, 0.5, W, H, r, ox, oy);
      const theta = r + wm.angle;
      const a = anchorForCentre(c.x, c.y, w, h, theta);
      page.drawImage(img, { x: a.x, y: a.y, width: w, height: h, rotate: degrees(theta), opacity: Math.min(1, Math.max(0.03, wm.opacity)) });
    }

    onProgress?.(i + 1, count);

    async function drawObject(o: EditObj) {
      if (o.w <= 0 || o.h <= 0) return;
      const a = placeBox(o, geo);
      const rot = degrees(a.rotate);
      switch (o.type) {
        case 'whiteout':
          page.drawRectangle({ x: a.x, y: a.y, width: a.width, height: a.height, rotate: rot, color: toRgb(o.color || '#ffffff') });
          break;
        case 'highlight':
          page.drawRectangle({ x: a.x, y: a.y, width: a.width, height: a.height, rotate: rot, color: toRgb(o.color), opacity: 0.38, blendMode: BlendMode.Multiply });
          break;
        case 'rect': {
          const bw = o.width * dW;
          page.drawRectangle({
            x: a.x, y: a.y, width: a.width, height: a.height, rotate: rot,
            borderColor: toRgb(o.stroke), borderWidth: bw,
            ...(o.fill ? { color: toRgb(o.fill) } : {}),
          });
          break;
        }
        case 'ellipse': {
          const c = displayToPdf(o.x + o.w / 2, o.y + o.h / 2, W, H, r, ox, oy);
          page.drawEllipse({
            x: c.x, y: c.y, xScale: (o.w * dW) / 2, yScale: (o.h * dH) / 2, rotate: rot,
            borderColor: toRgb(o.stroke), borderWidth: o.width * dW,
            ...(o.fill ? { color: toRgb(o.fill) } : {}),
          });
          break;
        }
        case 'image': {
          const img = await embedSrc(o.src);
          page.drawImage(img, { x: a.x, y: a.y, width: a.width, height: a.height, rotate: rot, opacity: o.opacity ?? 1 });
          break;
        }
        case 'text':
        case 'draw':
        case 'line': {
          if (o.type === 'text' && !o.text.trim() && !o.bg) return;
          const canvas = o.type === 'text' ? rasterText(o, a.width, a.height, dH)
            : o.type === 'draw' ? rasterDraw(o, a.width, a.height, dW)
              : rasterLine(o, a.width, a.height, dW);
          const img = await out.embedPng(await canvasPng(canvas));
          page.drawImage(img, { x: a.x, y: a.y, width: a.width, height: a.height, rotate: rot });
          break;
        }
      }
    }
  }

  const m = opts.meta;
  if (m.title.trim()) out.setTitle(m.title.trim());
  if (m.author.trim()) out.setAuthor(m.author.trim());
  if (m.subject.trim()) out.setSubject(m.subject.trim());
  if (m.keywords.trim()) out.setKeywords(m.keywords.split(',').map(s => s.trim()).filter(Boolean));
  out.setProducer('India Cyber Cafe - Edit PDF');
  out.setCreator('India Cyber Cafe');
  out.setModificationDate(new Date());
  return out.save({ useObjectStreams: true });
}

/** Read page sizes/rotations of a PDF with pdf.js (also validates + password check). */
export async function readPdfPages(bytes: ArrayBuffer, name: string): Promise<{ pdf: any; pages: { w: number; h: number; rotation: number }[] }> {
  const pdfjsLib = await loadPdfjs();
  const { attachPdfPasswordPrompt } = await import('../pdfPassword');
  const task = attachPdfPasswordPrompt(pdfjsLib.getDocument({ data: new Uint8Array(bytes.slice(0)) }), name);
  let pdf: any;
  try {
    pdf = await task.promise;
  } catch (err: any) {
    console.warn('[edit-pdf] pdf.js load failed', err?.name, err?.message);
    if ((task as any).__passwordCancelled || err?.name === 'PasswordException') throw new Error('This PDF is password protected. Unlock it first.');
    throw new Error('This PDF could not be opened. Please check the file.');
  }
  if (!pdf.numPages) throw new Error('This PDF has no pages.');
  const pages: { w: number; h: number; rotation: number }[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const pg = await pdf.getPage(i);
    const vp = pg.getViewport({ scale: 1, rotation: 0 });
    // rotation:0 overrides page.rotate (pdf.js replaces it); view box gives the unrotated size
    const [x0, y0, x1, y1] = pg.view;
    pages.push({ w: Math.abs(x1 - x0) || vp.width, h: Math.abs(y1 - y0) || vp.height, rotation: pg.rotate || 0 });
  }
  return { pdf, pages };
}

/**
 * Render one page to a canvas at the given rotation (total clockwise degrees)
 * and CSS width; returns the canvas. Used for thumbnails and the canvas editor.
 */
export async function renderPdfPage(pdf: any, pageIndex: number, rotation: number, cssWidth: number, dpr = 1, canvas?: HTMLCanvasElement): Promise<{ canvas: HTMLCanvasElement; task: any }> {
  const pg = await pdf.getPage(pageIndex + 1);
  const base = pg.getViewport({ scale: 1, rotation });
  const scale = (cssWidth * dpr) / base.width;
  const vp = pg.getViewport({ scale, rotation });
  const c = canvas || document.createElement('canvas');
  c.width = Math.max(1, Math.floor(vp.width));
  c.height = Math.max(1, Math.floor(vp.height));
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  const task = pg.render({ canvasContext: ctx, viewport: vp, canvas: c });
  await task.promise;
  return { canvas: c, task };
}

/**
 * Unlock a password-protected PDF for editing (pdf.js legacy build, works on
 * older phones). Pages are redrawn at ~200 dpi into a clean PDF.
 * Throws an Error whose name is 'PasswordException' on a wrong password.
 */
export async function unlockForEditing(bytes: ArrayBuffer, password: string, onProgress?: BuildProgress): Promise<ArrayBuffer> {
  // real decrypt first (text stays); page images only when that is not possible
  const { decryptPdf } = await import('./pdfDecrypt');
  const real = await decryptPdf(bytes, password); // wrong password throws PasswordException
  if (real) return real.buffer.slice(real.byteOffset, real.byteOffset + real.byteLength) as ArrayBuffer;
  const pdfjsLib = await loadPdfjs();
  const task = pdfjsLib.getDocument({ data: new Uint8Array(bytes.slice(0)), password });
  let pdf: any;
  try {
    pdf = await task.promise;
  } catch (err: any) {
    try { await task.destroy(); } catch { /* ignore */ }
    if (err?.name === 'PasswordException') { const e = new Error('Wrong password. Please try again.'); e.name = 'PasswordException'; throw e; }
    throw new Error('This PDF could not be opened. Please check the file.');
  }
  try {
    const { PDFDocument } = await import('pdf-lib');
    const out = await PDFDocument.create();
    const total = pdf.numPages;
    for (let i = 1; i <= total; i++) {
      const page = await pdf.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const k = Math.min(200 / 72, 2600 / Math.max(base.width, base.height));
      const vp = page.getViewport({ scale: k });
      const c = makeCanvas(vp.width, vp.height);
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, viewport: vp, canvas: c }).promise;
      const blob: Blob = await new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('Could not unlock this PDF.'))), 'image/jpeg', 0.92));
      const img = await out.embedJpg(new Uint8Array(await blob.arrayBuffer()));
      const pg = out.addPage([base.width, base.height]);
      pg.drawImage(img, { x: 0, y: 0, width: base.width, height: base.height });
      page.cleanup();
      onProgress?.(i, total);
    }
    const saved = await out.save();
    return saved.buffer.slice(saved.byteOffset, saved.byteOffset + saved.byteLength) as ArrayBuffer;
  } finally {
    try { await pdf.destroy(); } catch { /* ignore */ }
  }
}
