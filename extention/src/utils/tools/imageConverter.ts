/**
 * 100% browser-local Image Format Converter engine (zero extra dependencies).
 * Supports browser-native formats: JPG, PNG, WebP, AVIF, SVG, GIF (first frame), BMP, ICO.
 * Explicitly excludes HEIC and TIFF. Uses a pure built-in PNG-in-ICO codec and fflate for batch ZIPs.
 */
import { zipSync } from 'fflate';
import type { ImageConvertFormat } from '../../server-shared/toolsText';

export type { ImageConvertFormat };
export type ConvertBg = 'white' | 'black' | 'transparent';
export type IcoSizeOption = 'multi' | '32' | '64' | '128' | '256';

export interface ConvertOptions {
  format: ImageConvertFormat;
  /** 0.1 to 1.0 (used for JPG, WebP, AVIF). */
  quality: number;
  /** Matte fill for transparent -> JPG (or optional fill). */
  bg: ConvertBg;
  /** Target icon resolution(s) when converting to ICO. */
  icoSize: IcoSizeOption;
  /** Rasterization multiplier for SVG inputs. */
  svgScale?: number;
}

export interface ConvertedImageItem {
  blob: Blob;
  url: string;
  name: string;
  format: ImageConvertFormat;
  mime: string;
  ext: string;
  width: number;
  height: number;
  sizeBefore: number;
  sizeAfter: number;
  note?: string;
}

export const FORMAT_META: Record<ImageConvertFormat, { label: string; ext: string; mime: string; lossy: boolean }> = {
  jpeg: { label: 'JPG', ext: 'jpg', mime: 'image/jpeg', lossy: true },
  png: { label: 'PNG', ext: 'png', mime: 'image/png', lossy: false },
  webp: { label: 'WebP', ext: 'webp', mime: 'image/webp', lossy: true },
  avif: { label: 'AVIF', ext: 'avif', mime: 'image/avif', lossy: true },
  ico: { label: 'ICO', ext: 'ico', mime: 'image/x-icon', lossy: false },
};

export const MULTI_ICO_SIZES = [16, 32, 48, 64, 128, 256] as const;
const MAX_CANVAS_SIDE = 4096;
const MAX_FILE_BYTES = 40 * 1024 * 1024;

export const baseNameOf = (name: string) => (name || 'image').replace(/\.[^.]+$/, '') || 'image';
export const extForFormat = (fmt: ImageConvertFormat) => FORMAT_META[fmt].ext;
export const mimeForFormat = (fmt: ImageConvertFormat) => FORMAT_META[fmt].mime;
export const outputFileName = (name: string, fmt: ImageConvertFormat) => `${baseNameOf(name)}.${extForFormat(fmt)}`;

export function isHeicOrTiffFile(f: { name: string; type: string }): boolean {
  return /\.(heic|heif|tiff?)$/i.test(f.name || '') || /^image\/(heic|heif|tiff)/i.test(f.type || '');
}

export function isSvgFile(f: { name: string; type: string }): boolean {
  return /\.svg$/i.test(f.name || '') || (f.type || '').toLowerCase() === 'image/svg+xml';
}

export function isIcoFile(f: { name: string; type: string }): boolean {
  return /\.ico$/i.test(f.name || '') || /^image\/(x-icon|vnd\.microsoft\.icon)$/i.test(f.type || '');
}

export function isGifFile(f: { name: string; type: string }): boolean {
  return /\.gif$/i.test(f.name || '') || (f.type || '').toLowerCase() === 'image/gif';
}

export function detectInputFormat(f: { name: string; type: string }): string {
  const n = (f.name || '').toLowerCase();
  const t = (f.type || '').toLowerCase();
  if (/\.svg$/.test(n) || t === 'image/svg+xml') return 'SVG';
  if (/\.ico$/.test(n) || /^image\/(x-icon|vnd\.microsoft\.icon)$/.test(t)) return 'ICO';
  if (/\.webp$/.test(n) || t === 'image/webp') return 'WebP';
  if (/\.avif$/.test(n) || t === 'image/avif') return 'AVIF';
  if (/\.gif$/.test(n) || t === 'image/gif') return 'GIF';
  if (/\.bmp$/.test(n) || /^image\/(bmp|x-ms-bmp)$/.test(t)) return 'BMP';
  if (/\.png$/.test(n) || t === 'image/png') return 'PNG';
  if (/\.jpe?g$/.test(n) || /^image\/jpe?g$/.test(t)) return 'JPG';
  return 'IMG';
}

export function isSupportedConverterFile(f: { name: string; type: string }): boolean {
  if (isHeicOrTiffFile(f)) return false;
  const t = (f.type || '').toLowerCase();
  const n = (f.name || '').toLowerCase();
  return /^image\/(jpe?g|png|webp|avif|svg\+xml|gif|bmp|x-ms-bmp|x-icon|vnd\.microsoft\.icon)$/.test(t)
    || /\.(jpe?g|png|webp|avif|svg|gif|bmp|ico)$/.test(n);
}

export const OUTPUT_FORMATS: ImageConvertFormat[] = ['jpeg', 'png', 'webp', 'avif', 'ico'];

/** Map a detected input format label to an output ImageConvertFormat, or null for input-only types (SVG, GIF, BMP, IMG). */
export function inputLabelToOutputFormat(label: string): ImageConvertFormat | null {
  switch (label) {
    case 'JPG': return 'jpeg';
    case 'PNG': return 'png';
    case 'WebP': return 'webp';
    case 'AVIF': return 'avif';
    case 'ICO': return 'ico';
    default: return null;
  }
}

/**
 * Return the output format to disable when every uploaded file has the exact same
 * image type and that type is one of the output formats.
 * Returns null for empty batches, mixed batches (e.g. JPG + PNG), or input-only types.
 */
export function getDisabledOutputFormat(files: { name: string; type: string }[]): ImageConvertFormat | null {
  if (!files.length) return null;
  const uniqueLabels = new Set(files.map(detectInputFormat));
  if (uniqueLabels.size !== 1) return null;
  const [onlyLabel] = uniqueLabels;
  return inputLabelToOutputFormat(onlyLabel);
}

/** Pick a valid fallback output format that is neither disabled nor unsupported (e.g. AVIF). */
export function pickFallbackOutputFormat(
  disabledFormat: ImageConvertFormat | null,
  avifOk = true,
): ImageConvertFormat {
  const preferred: ImageConvertFormat[] = disabledFormat === 'jpeg'
    ? ['png', 'webp', 'ico', 'avif']
    : ['jpeg', 'png', 'webp', 'ico', 'avif'];
  return preferred.find(f => f !== disabledFormat && (f !== 'avif' || avifOk)) ?? 'png';
}

/* ---------------- Pure JS ICO codec (zero dependencies, Node-testable) ---------------- */

export interface IcoEntry {
  width: number;
  height: number;
  bpp: number;
  size: number;
  offset: number;
  isPng: boolean;
}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function hasPngSignature(bytes: Uint8Array, offset: number, length: number): boolean {
  if (length < 8 || offset + 8 > bytes.length) return false;
  for (let i = 0; i < 8; i++) if (bytes[offset + i] !== PNG_SIG[i]) return false;
  return true;
}

export function parseIcoEntries(bytes: Uint8Array): IcoEntry[] {
  if (bytes.length < 6) throw new Error('Invalid ICO file.');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const reserved = dv.getUint16(0, true);
  const type = dv.getUint16(2, true);
  const count = dv.getUint16(4, true);
  if (reserved !== 0 || (type !== 1 && type !== 2) || count === 0) {
    throw new Error('This ICO file could not be read.');
  }
  const entries: IcoEntry[] = [];
  for (let i = 0; i < count; i++) {
    const base = 6 + i * 16;
    if (base + 16 > bytes.length) break;
    const width = bytes[base] || 256;
    const height = bytes[base + 1] || 256;
    const bpp = dv.getUint16(base + 6, true);
    const size = dv.getUint32(base + 8, true);
    const offset = dv.getUint32(base + 12, true);
    if (offset + size > bytes.length || size === 0) continue;
    entries.push({
      width,
      height,
      bpp,
      size,
      offset,
      isPng: hasPngSignature(bytes, offset, size),
    });
  }
  if (!entries.length) throw new Error('No valid icon frames found in this ICO file.');
  return entries;
}

export function extractBestIcoEntry(bytes: Uint8Array): { entry: IcoEntry; payload: Uint8Array } {
  const entries = parseIcoEntries(bytes);
  entries.sort((a, b) => {
    const areaDiff = b.width * b.height - a.width * a.height;
    if (areaDiff !== 0) return areaDiff;
    if (a.isPng !== b.isPng) return a.isPng ? -1 : 1;
    return b.bpp - a.bpp;
  });
  const entry = entries[0];
  return { entry, payload: bytes.subarray(entry.offset, entry.offset + entry.size) };
}

/** Package one or more PNG byte arrays into a valid PNG-in-ICO binary buffer. */
export function encodePngsToIco(frames: { width: number; height: number; png: Uint8Array }[]): Uint8Array {
  if (!frames.length) throw new Error('No icon frames to encode.');
  const headerSize = 6 + frames.length * 16;
  const totalSize = headerSize + frames.reduce((sum, f) => sum + f.png.byteLength, 0);
  const out = new Uint8Array(totalSize);
  const dv = new DataView(out.buffer);
  // ICONDIR header: reserved=0, type=1 (icon), count=frames.length
  dv.setUint16(0, 0, true);
  dv.setUint16(2, 1, true);
  dv.setUint16(4, frames.length, true);
  let offset = headerSize;
  frames.forEach((f, i) => {
    const base = 6 + i * 16;
    const w = Math.max(1, Math.min(256, Math.round(f.width)));
    const h = Math.max(1, Math.min(256, Math.round(f.height)));
    out[base] = w === 256 ? 0 : w;
    out[base + 1] = h === 256 ? 0 : h;
    out[base + 2] = 0; // palette colors
    out[base + 3] = 0; // reserved
    dv.setUint16(base + 4, 1, true); // color planes
    dv.setUint16(base + 6, 32, true); // bits per pixel
    dv.setUint32(base + 8, f.png.byteLength, true);
    dv.setUint32(base + 12, offset, true);
    out.set(f.png, offset);
    offset += f.png.byteLength;
  });
  return out;
}

/** Wrap a DIB (BITMAPINFOHEADER + pixels + mask) from an ICO entry into a standalone BMP file buffer. */
function dibToBmp(dib: Uint8Array): Uint8Array {
  const dv = new DataView(dib.buffer, dib.byteOffset, dib.byteLength);
  if (dib.byteLength < 40) throw new Error('Unsupported ICO frame format.');
  const headerSize = dv.getUint32(0, true);
  const rawH = dv.getInt32(8, true);
  const bpp = dv.getUint16(14, true);
  const colorsUsed = dv.getUint32(32, true);
  const paletteEntries = bpp <= 8 ? (colorsUsed || (1 << bpp)) : 0;
  const pixelOffset = 14 + headerSize + paletteEntries * 4;
  const bmp = new Uint8Array(14 + dib.byteLength);
  const bdv = new DataView(bmp.buffer);
  bmp[0] = 0x42; // 'B'
  bmp[1] = 0x4d; // 'M'
  bdv.setUint32(2, bmp.byteLength, true);
  bdv.setUint32(10, pixelOffset, true);
  bmp.set(dib, 14);
  // ICO DIB height stores XOR + AND mask stacked vertically -> halve for standalone BMP.
  if (rawH > 0) bdv.setInt32(14 + 8, Math.floor(rawH / 2), true);
  return bmp;
}

/* ---------------- Browser encoding capability checks ---------------- */

const encodeSupportCache = new Map<string, boolean>();

export async function supportsMimeEncoding(mime: string): Promise<boolean> {
  if (mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/x-icon') return true;
  if (encodeSupportCache.has(mime)) return encodeSupportCache.get(mime)!;
  if (typeof document === 'undefined') return false;
  const ok = await new Promise<boolean>(resolve => {
    try {
      const c = document.createElement('canvas');
      c.width = 4;
      c.height = 4;
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#07166b';
        ctx.fillRect(0, 0, 4, 4);
      }
      c.toBlob(blob => resolve(Boolean(blob && blob.type === mime)), mime, 0.8);
    } catch {
      resolve(false);
    }
  });
  encodeSupportCache.set(mime, ok);
  return ok;
}

export const supportsAvifEncoding = () => supportsMimeEncoding('image/avif');
export const supportsWebpEncoding = () => supportsMimeEncoding('image/webp');

/* ---------------- Canvas decoding & encoding ---------------- */

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('This image could not be opened. Please check the file.'));
    img.src = src;
  });
}

function parseSvgDimensions(svgText: string): { w: number; h: number } {
  const wMatch = svgText.match(/\bwidth\s*=\s*["']\s*([0-9.]+)\s*(px)?\s*["']/i);
  const hMatch = svgText.match(/\bheight\s*=\s*["']\s*([0-9.]+)\s*(px)?\s*["']/i);
  const vbMatch = svgText.match(/\bviewBox\s*=\s*["']\s*[0-9.-]+[\s,]+[0-9.-]+[\s,]+([0-9.]+)[\s,]+([0-9.]+)\s*["']/i);
  let w = wMatch ? Number(wMatch[1]) : 0;
  let h = hMatch ? Number(hMatch[1]) : 0;
  if ((!w || !h) && vbMatch) {
    w = Number(vbMatch[1]);
    h = Number(vbMatch[2]);
  }
  if (!Number.isFinite(w) || w <= 0) w = 512;
  if (!Number.isFinite(h) || h <= 0) h = 512;
  return { w, h };
}

function clampSize(w: number, h: number): { w: number; h: number } {
  const scale = Math.min(1, MAX_CANVAS_SIDE / Math.max(w, h));
  return {
    w: Math.max(1, Math.round(w * scale)),
    h: Math.max(1, Math.round(h * scale)),
  };
}

async function decodeToCanvas(file: File, svgScale = 2): Promise<{ canvas: HTMLCanvasElement; width: number; height: number; note?: string }> {
  if (isIcoFile(file)) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const { entry, payload } = extractBestIcoEntry(bytes);
    const frameBlob = entry.isPng
      ? new Blob([payload], { type: 'image/png' })
      : new Blob([dibToBmp(payload)], { type: 'image/bmp' });
    const url = URL.createObjectURL(frameBlob);
    try {
      const img = await loadHtmlImage(url);
      const { w, h } = clampSize(img.naturalWidth || entry.width, img.naturalHeight || entry.height);
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0, w, h);
      return { canvas, width: w, height: h };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  if (isSvgFile(file)) {
    const text = await file.text();
    const { w: rawW, h: rawH } = parseSvgDimensions(text);
    const mul = Math.max(1, Math.min(4, svgScale || 2));
    const { w, h } = clampSize(rawW * mul, rawH * mul);
    const blob = new Blob([text], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    try {
      const img = await loadHtmlImage(url);
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0, w, h);
      return { canvas, width: w, height: h };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  const note = isGifFile(file) ? 'Animated GIFs are converted using the first frame.' : undefined;
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file);
      const { w, h } = clampSize(bmp.width, bmp.height);
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(bmp, 0, 0, w, h);
      bmp.close();
      return { canvas, width: w, height: h, note };
    } catch {
      // Fallback to HTMLImageElement below.
    }
  }

  const url = URL.createObjectURL(file);
  try {
    const img = await loadHtmlImage(url);
    const { w, h } = clampSize(img.naturalWidth || img.width, img.naturalHeight || img.height);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0, w, h);
    return { canvas, width: w, height: h, note };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      blob => {
        if (!blob) reject(new Error('Could not encode this image format.'));
        else resolve(blob);
      },
      mime,
      quality
    );
  });
}

function drawContained(src: HTMLCanvasElement, side: number, bg: ConvertBg): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = side;
  c.height = side;
  const ctx = c.getContext('2d')!;
  if (bg === 'white' || bg === 'black') {
    ctx.fillStyle = bg === 'black' ? '#000000' : '#FFFFFF';
    ctx.fillRect(0, 0, side, side);
  }
  const scale = Math.min(side / src.width, side / src.height);
  const dw = Math.max(1, Math.round(src.width * scale));
  const dh = Math.max(1, Math.round(src.height * scale));
  const dx = Math.round((side - dw) / 2);
  const dy = Math.round((side - dh) / 2);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, dx, dy, dw, dh);
  return c;
}

export async function convertImageFile(file: File, opts: ConvertOptions): Promise<ConvertedImageItem> {
  if (isHeicOrTiffFile(file)) {
    throw new Error('HEIC and TIFF are not supported. Use JPG, PNG, WebP, AVIF, SVG, GIF, BMP or ICO.');
  }
  if (!isSupportedConverterFile(file)) {
    throw new Error(`Unsupported file "${file.name}". Use JPG, PNG, WebP, AVIF, SVG, GIF, BMP or ICO.`);
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new Error(`"${file.name}" is too big. Max 40 MB per image.`);
  }

  const meta = FORMAT_META[opts.format];
  if (opts.format === 'avif' && !(await supportsAvifEncoding())) {
    throw new Error('Your browser does not support AVIF encoding yet. Try WebP or PNG instead.');
  }
  if (opts.format === 'webp' && !(await supportsWebpEncoding())) {
    throw new Error('Your browser does not support WebP encoding yet. Try PNG or JPG instead.');
  }

  const decoded = await decodeToCanvas(file, opts.svgScale);

  if (opts.format === 'ico') {
    const sizes: number[] = opts.icoSize === 'multi' ? [...MULTI_ICO_SIZES] : [Number(opts.icoSize) || 64];
    const frames: { width: number; height: number; png: Uint8Array }[] = [];
    for (const side of sizes) {
      const square = drawContained(decoded.canvas, side, opts.bg === 'transparent' ? 'transparent' : opts.bg);
      const pngBlob = await canvasToBlob(square, 'image/png');
      frames.push({ width: side, height: side, png: new Uint8Array(await pngBlob.arrayBuffer()) });
    }
    const icoBytes = encodePngsToIco(frames);
    const blob = new Blob([icoBytes], { type: 'image/x-icon' });
    const outSide = sizes[sizes.length - 1];
    return {
      blob,
      url: URL.createObjectURL(blob),
      name: outputFileName(file.name, 'ico'),
      format: 'ico',
      mime: 'image/x-icon',
      ext: 'ico',
      width: outSide,
      height: outSide,
      sizeBefore: file.size,
      sizeAfter: blob.size,
      note: opts.icoSize === 'multi' ? 'Contains 16, 32, 48, 64, 128 and 256 px frames.' : decoded.note,
    };
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = decoded.width;
  outCanvas.height = decoded.height;
  const ctx = outCanvas.getContext('2d')!;
  if (opts.format === 'jpeg') {
    ctx.fillStyle = opts.bg === 'black' ? '#000000' : '#FFFFFF';
    ctx.fillRect(0, 0, decoded.width, decoded.height);
  }
  ctx.drawImage(decoded.canvas, 0, 0);

  const q = Math.max(0.1, Math.min(1, opts.quality));
  const blob = await canvasToBlob(outCanvas, meta.mime, meta.lossy ? q : undefined);
  if (opts.format === 'avif' && blob.type !== 'image/avif') {
    throw new Error('Your browser does not support AVIF encoding yet. Try WebP or PNG instead.');
  }

  return {
    blob,
    url: URL.createObjectURL(blob),
    name: outputFileName(file.name, opts.format),
    format: opts.format,
    mime: blob.type || meta.mime,
    ext: meta.ext,
    width: decoded.width,
    height: decoded.height,
    sizeBefore: file.size,
    sizeAfter: blob.size,
    note: decoded.note,
  };
}

/** Bundle converted image outputs into a single ZIP file (lazy, on-demand when user clicks Download All ZIP). */
export async function buildConvertedZip(
  items: { blob: Blob; name: string }[],
  zipName = 'converted-images.zip'
): Promise<{ blob: Blob; name: string; count: number }> {
  const used = new Map<string, number>();
  const files: Record<string, Uint8Array> = {};
  for (const item of items) {
    let fname = item.name || 'image.png';
    const seen = used.get(fname) || 0;
    if (seen > 0) {
      const dot = fname.lastIndexOf('.');
      fname = dot > 0 ? `${fname.slice(0, dot)}-${seen + 1}${fname.slice(dot)}` : `${fname}-${seen + 1}`;
    }
    used.set(item.name, seen + 1);
    files[fname] = new Uint8Array(await item.blob.arrayBuffer());
  }
  const zipped = zipSync(files, { level: 0 });
  return {
    blob: new Blob([zipped], { type: 'application/zip' }),
    name: zipName,
    count: items.length,
  };
}
