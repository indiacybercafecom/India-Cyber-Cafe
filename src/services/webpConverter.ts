/**
 * Browser-side WebP conversion used by the centralized image upload pipeline
 * (see uploadImageAsWebP in uploadService.ts). Do not call this directly from
 * components; upload through uploadService so every image follows one path.
 *
 * Strategy
 * - Decode on-device (createImageBitmap, falling back to <img>), honouring EXIF orientation.
 * - Keep the original width/height and aspect ratio. The only time pixels are
 *   scaled is when the source exceeds WebP's 16383px side limit, the ~16.7 MP
 *   canvas budget of mobile Safari, or an explicit caller `maxDimension`.
 * - Never paint a background: transparent pixels stay transparent.
 * - Encode at quality 95 with the native canvas encoder; browsers that cannot
 *   encode WebP natively (older Safari) use the bundled libwebp WASM encoder.
 * - For graphics (PNG/BMP sources) also try a lossless encode and keep whichever
 *   file is smaller, so flat icons do not grow.
 * - If the source is already a WebP that is smaller than the re-encode, keep its
 *   bytes untouched (no second lossy generation, animation preserved).
 * - A JPEG/WebP/AVIF source whose quality-95 re-encode is larger than the
 *   original is encoded once more at 90 (visually equivalent for an already
 *   lossy source) and the smaller file is kept.
 * - Only when the result is over the storage size limit is quality stepped down
 *   (90 → 75) until it fits.
 */
import {
  CONVERTIBLE_IMAGE_EXTENSIONS,
  CONVERTIBLE_IMAGE_MIME_TYPES,
  DEFAULT_WEBP_QUALITY,
  MAX_CANVAS_PIXELS,
  MAX_SOURCE_IMAGE_BYTES,
  MAX_STORED_IMAGE_BYTES,
  WEBP_MAX_DIMENSION,
  WEBP_MIME,
  isWebpBytes,
} from '../server/imagePolicy';

export interface WebPConversionOptions {
  /** 0-100, defaults to 95. */
  quality?: number;
  /** Optional cap on the longest side (aspect ratio preserved). Omit to keep original dimensions. */
  maxDimension?: number;
  /** Largest acceptable output; quality is stepped down only when needed to fit. */
  maxOutputBytes?: number;
}

export interface WebPConversionResult {
  blob: Blob;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  originalBytes: number;
  bytes: number;
  quality: number;
  lossless: boolean;
  encoder: 'canvas' | 'wasm' | 'passthrough';
  resized: boolean;
}

export class ImageValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImageValidationError';
  }
}

const LOSSLESS_CANDIDATE_MAX_PIXELS = 4_000_000;
const QUALITY_FALLBACK_STEPS = [90, 85, 80, 75];

function getExtension(fileName: string): string {
  const match = String(fileName || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  return match ? match[1] : '';
}

function formatMb(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return `${mb >= 10 ? Math.round(mb) : Math.round(mb * 10) / 10} MB`;
}

/** Synchronous checks shared by every image input (type, extension, size). */
export function validateImageSourceFile(file: File, maxSourceBytes = MAX_SOURCE_IMAGE_BYTES): void {
  if (!file) throw new ImageValidationError('Choose an image to upload.');
  if (file.size <= 0) throw new ImageValidationError(`"${file.name}" is empty.`);
  const mime = (file.type || '').toLowerCase();
  const ext = getExtension(file.name);
  if (mime === 'image/gif' || ext === 'gif') {
    throw new ImageValidationError(`"${file.name}" is a GIF. GIFs can't be converted without losing animation. Upload a JPG, PNG or WebP instead.`);
  }
  if (mime === 'image/svg+xml' || ext === 'svg' || ext === 'svgz') {
    throw new ImageValidationError(`"${file.name}" is an SVG. Upload a JPG, PNG or WebP instead.`);
  }
  const mimeOk = (CONVERTIBLE_IMAGE_MIME_TYPES as readonly string[]).includes(mime);
  const extOk = (CONVERTIBLE_IMAGE_EXTENSIONS as readonly string[]).includes(ext);
  if (!mimeOk && !(mime === '' && extOk)) {
    throw new ImageValidationError(`"${file.name}" is not a supported image. Use JPG, PNG, WebP, AVIF or BMP.`);
  }
  if (file.size > maxSourceBytes) {
    throw new ImageValidationError(`"${file.name}" is larger than ${formatMb(maxSourceBytes)}. Choose a smaller image.`);
  }
}

interface DecodedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
}

async function decodeImage(file: Blob): Promise<DecodedImage> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
    } catch {
      // fall through to <img> decoding (e.g. browsers without options support)
    }
  }
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    throw new ImageValidationError('This image could not be read in this browser.');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = objectUrl;
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new ImageValidationError('This file could not be read as an image.'));
    });
    try { await img.decode(); } catch {}
    const width = img.naturalWidth;
    const height = img.naturalHeight;
    return { source: img, width, height, release: () => URL.revokeObjectURL(objectUrl) };
  } catch (error) {
    URL.revokeObjectURL(objectUrl);
    throw error;
  }
}

/** Target size: original dimensions unless a hard limit or explicit maxDimension applies. */
export function computeTargetDimensions(
  width: number,
  height: number,
  maxDimension?: number
): { width: number; height: number; resized: boolean } {
  if (!(width > 0) || !(height > 0)) throw new ImageValidationError('The image has no visible pixels.');
  let scale = 1;
  const longest = Math.max(width, height);
  scale = Math.min(scale, WEBP_MAX_DIMENSION / longest);
  if (maxDimension && maxDimension > 0) scale = Math.min(scale, maxDimension / longest);
  scale = Math.min(scale, Math.sqrt(MAX_CANVAS_PIXELS / (width * height)));
  if (scale >= 1) return { width, height, resized: false };
  return {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
    resized: true,
  };
}

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

function createCanvas(width: number, height: number): AnyCanvas {
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  throw new ImageValidationError('Image conversion is not available in this environment.');
}

function canvasToBlob(canvas: AnyCanvas, type: string, quality: number): Promise<Blob | null> {
  if ('convertToBlob' in canvas && typeof (canvas as OffscreenCanvas).convertToBlob === 'function') {
    return (canvas as OffscreenCanvas).convertToBlob({ type, quality }).catch(() => null);
  }
  return new Promise(resolve => {
    try {
      (canvas as HTMLCanvasElement).toBlob(blob => resolve(blob), type, quality);
    } catch {
      resolve(null);
    }
  });
}

async function readHead(blob: Blob, length = 16): Promise<Uint8Array> {
  return new Uint8Array(await blob.slice(0, length).arrayBuffer());
}

async function isRealWebpBlob(blob: Blob | null): Promise<boolean> {
  if (!blob || blob.size < 12) return false;
  return isWebpBytes(await readHead(blob));
}

export interface RgbaImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/**
 * libwebp (WASM) encoder, loaded lazily only when the browser cannot encode WebP
 * from a canvas. Exported for the Node verification script.
 */
export async function encodeRgbaWithWasm(image: RgbaImage, quality: number, lossless: boolean): Promise<Blob> {
  const mod = await import('@jsquash/webp/encode');
  const buffer = await mod.default(image as ImageData, {
    quality: Math.max(1, Math.min(100, Math.round(quality))),
    lossless: lossless ? 1 : 0,
    exact: 0,
    alpha_quality: 100,
    method: 4,
    use_sharp_yuv: 1,
  });
  return new Blob([buffer], { type: WEBP_MIME });
}

interface Encoder {
  kind: 'canvas' | 'wasm';
  encode: (quality: number, lossless: boolean) => Promise<Blob>;
}

async function createEncoder(canvas: AnyCanvas, ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D): Promise<Encoder> {
  const probe = await canvasToBlob(canvas, WEBP_MIME, DEFAULT_WEBP_QUALITY / 100);
  if (await isRealWebpBlob(probe)) {
    let cached: Blob | null = probe;
    return {
      kind: 'canvas',
      encode: async (quality, lossless) => {
        // Chromium encodes WebP losslessly at quality 1.0.
        const q = lossless ? 1 : quality / 100;
        if (!lossless && quality === DEFAULT_WEBP_QUALITY && cached) {
          const blob = cached;
          cached = null;
          return blob;
        }
        const blob = await canvasToBlob(canvas, WEBP_MIME, q);
        if (!(await isRealWebpBlob(blob))) throw new Error('WebP encoding failed.');
        return blob as Blob;
      },
    };
  }
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return {
    kind: 'wasm',
    encode: (quality, lossless) => encodeRgbaWithWasm(imageData, quality, lossless),
  };
}

/**
 * Converts any supported image file to a WebP Blob ("image/webp"), preserving
 * transparency, dimensions and aspect ratio.
 */
export async function convertImageToWebP(file: File, options: WebPConversionOptions = {}): Promise<WebPConversionResult> {
  validateImageSourceFile(file);
  const quality = Math.max(1, Math.min(100, Math.round(options.quality ?? DEFAULT_WEBP_QUALITY)));
  const maxOutputBytes = options.maxOutputBytes ?? MAX_STORED_IMAGE_BYTES;
  const head = await readHead(file);
  const sourceIsWebp = isWebpBytes(head);

  let decoded: DecodedImage;
  try {
    decoded = await decodeImage(file);
  } catch {
    throw new ImageValidationError(`"${file.name}" could not be read as an image. It may be damaged or in an unsupported format.`);
  }

  try {
    const { width: originalWidth, height: originalHeight } = decoded;
    const target = computeTargetDimensions(originalWidth, originalHeight, options.maxDimension);
    const canvas = createCanvas(target.width, target.height);
    const ctx = canvas.getContext('2d', { alpha: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!ctx) throw new Error('Image conversion is not available in this browser.');
    ctx.clearRect(0, 0, target.width, target.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(decoded.source, 0, 0, target.width, target.height);

    const encoder = await createEncoder(canvas, ctx);
    let best = { blob: await encoder.encode(quality, false), quality, lossless: false };

    const mime = (file.type || '').toLowerCase();
    const isGraphicSource = mime === 'image/png' || mime === 'image/bmp' || /\.(png|bmp)$/i.test(file.name);
    if (isGraphicSource && target.width * target.height <= LOSSLESS_CANDIDATE_MAX_PIXELS) {
      try {
        const losslessBlob = await encoder.encode(100, true);
        if (losslessBlob.size < best.blob.size) best = { blob: losslessBlob, quality: 100, lossless: true };
      } catch {
        // lossy result stands
      }
    }

    // Re-encoding an already-lossy source (JPEG/WebP/AVIF) at 95 can come out
    // larger than the original. One step to 90 is visually equivalent for such a
    // source and keeps the file from growing.
    const isLossySource = !isGraphicSource;
    if (isLossySource && !best.lossless && best.blob.size > file.size && quality > 90) {
      try {
        const smaller = await encoder.encode(90, false);
        if (smaller.size < best.blob.size) best = { blob: smaller, quality: 90, lossless: false };
      } catch {
        // keep the quality-95 result
      }
    }

    let encoderKind: WebPConversionResult['encoder'] = encoder.kind;
    if (sourceIsWebp && !target.resized && file.size <= best.blob.size && file.size <= maxOutputBytes) {
      best = { blob: new Blob([file], { type: WEBP_MIME }), quality, lossless: false };
      encoderKind = 'passthrough';
    }

    if (best.blob.size > maxOutputBytes) {
      let fitted = false;
      for (const step of QUALITY_FALLBACK_STEPS.filter(q => q < quality)) {
        const blob = await encoder.encode(step, false);
        if (blob.size <= maxOutputBytes) {
          best = { blob, quality: step, lossless: false };
          encoderKind = encoder.kind;
          fitted = true;
          break;
        }
      }
      if (!fitted) {
        throw new ImageValidationError(
          `"${file.name}" is still larger than ${formatMb(maxOutputBytes)} after WebP conversion. Use a smaller or lower-resolution image.`
        );
      }
    }

    const blob = best.blob.type === WEBP_MIME ? best.blob : new Blob([best.blob], { type: WEBP_MIME });
    return {
      blob,
      width: target.width,
      height: target.height,
      originalWidth,
      originalHeight,
      originalBytes: file.size,
      bytes: blob.size,
      quality: best.quality,
      lossless: best.lossless,
      encoder: encoderKind,
      resized: target.resized,
    };
  } finally {
    decoded.release();
  }
}
