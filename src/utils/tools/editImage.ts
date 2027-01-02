/**
 * Edit Image - render / export engine (browser, lazy-loaded).
 * One pipeline is used for the live preview (small base) and the final
 * export (full-size base), so what you see is what you download.
 * Files never leave the device.
 */
import {
  applyColor, applyVignette, boxBlur, clamp, contentSize, convolve, cropRect, decoPx, effectiveAdjust, hexToRgb,
  K_SHARPEN, MIME, outputSize, pixelate, removeBackground, rotatedSize, straightenSize,
  type ImgObj, type ImgState, type ImgTextObj, type OutFormat,
} from './editImageModel';

export const MAX_IMAGE_BYTES = 40 * 1024 * 1024;
export const MAX_SIDE = 8000;
export const PREVIEW_SIDE = 1400;

export const IMG_FONT_CSS: Record<string, string> = {
  sans: '"Poppins", "Noto Sans", "Noto Sans Devanagari", Arial, sans-serif',
  serif: '"Times New Roman", "Noto Serif", "Noto Serif Devanagari", Georgia, serif',
  mono: '"Courier New", "Noto Sans Mono", monospace',
  hand: '"Segoe Script", "Bradley Hand", "Comic Sans MS", cursive',
  impact: 'Impact, "Arial Black", "Noto Sans", sans-serif',
};

export type Src = HTMLCanvasElement | HTMLImageElement | ImageBitmap;
const srcW = (s: Src) => (s as HTMLImageElement).naturalWidth || (s as HTMLCanvasElement).width;
const srcH = (s: Src) => (s as HTMLImageElement).naturalHeight || (s as HTMLCanvasElement).height;

export function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  return c;
}
const ctx2d = (c: HTMLCanvasElement) => c.getContext('2d', { willReadFrequently: true })!;

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('This image could not be opened. Please check the file.'));
    img.src = src;
  });
}

/** Open a file as a canvas (EXIF orientation applied by the browser), capped at MAX_SIDE. */
export async function fileToCanvas(file: File, maxSide = MAX_SIDE): Promise<HTMLCanvasElement> {
  if (file.size > MAX_IMAGE_BYTES) throw new Error('Image is too big. Max 40 MB.');
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    return scaleTo(img, maxSide);
  } finally {
    URL.revokeObjectURL(url);
  }
}
/** Copy of a source scaled so its long side <= maxSide (high quality). */
export function scaleTo(src: Src, maxSide: number): HTMLCanvasElement {
  const w = srcW(src), h = srcH(src);
  const k = Math.min(1, maxSide / Math.max(w, h));
  return resample(src, Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
}
/** Step-down resample for clean downscales. */
export function resample(src: Src, w: number, h: number): HTMLCanvasElement {
  let cur: Src = src; let cw = srcW(src), ch = srcH(src);
  while (cw / 2 >= w && ch / 2 >= h) {
    const c = makeCanvas(Math.round(cw / 2), Math.round(ch / 2));
    const x = ctx2d(c); x.imageSmoothingQuality = 'high'; x.drawImage(cur, 0, 0, c.width, c.height);
    cur = c; cw = c.width; ch = c.height;
  }
  const out = makeCanvas(w, h);
  const x = ctx2d(out); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
  x.drawImage(cur, 0, 0, w, h);
  return out;
}

/* ---------------- stages ---------------- */
/** Rotate 90° steps + flip + straighten. */
export function geoStage(src: Src, s: Pick<ImgState, 'rot' | 'flipH' | 'flipV' | 'angle'>, fill?: string): HTMLCanvasElement {
  const w = srcW(src), h = srcH(src);
  const r = rotatedSize(w, h, s.rot);
  let c = makeCanvas(r.w, r.h);
  let x = ctx2d(c);
  x.translate(r.w / 2, r.h / 2);
  x.rotate((s.rot * Math.PI) / 180);
  x.scale(s.flipH ? -1 : 1, s.flipV ? -1 : 1);
  x.drawImage(src, -w / 2, -h / 2);
  x.setTransform(1, 0, 0, 1, 0, 0);
  if (s.angle) {
    const g = straightenSize(r.w, r.h, s.angle);
    const c2 = makeCanvas(g.w, g.h);
    x = ctx2d(c2);
    if (fill) { x.fillStyle = fill; x.fillRect(0, 0, g.w, g.h); }
    x.translate(g.w / 2, g.h / 2);
    x.rotate((s.angle * Math.PI) / 180);
    x.imageSmoothingQuality = 'high';
    x.drawImage(c, -r.w / 2, -r.h / 2);
    x.setTransform(1, 0, 0, 1, 0, 0);
    c = c2;
  }
  return c;
}

/**
 * Full render. `k` = this base's scale vs the real source (preview < 1).
 * stage 'geo' stops before crop (for the crop UI); 'content' stops before
 * padding/border/corners (for object editing); 'full' is the final image.
 */
export function renderImage(base: Src, s: ImgState, k = 1, stage: 'geo' | 'content' | 'full' = 'full', opts: { skipObjects?: string | null; logos?: Map<string, Src> } = {}): HTMLCanvasElement {
  const geo = geoStage(base, s);
  if (stage === 'geo') return geo;

  // crop + resize
  const cr = cropRect(geo.width, geo.height, s.crop);
  const tw = s.resize ? Math.max(1, Math.round(s.resize.w * k)) : cr.w;
  const th = s.resize ? Math.max(1, Math.round(s.resize.h * k)) : cr.h;
  let content: HTMLCanvasElement;
  if (cr.x === 0 && cr.y === 0 && cr.w === geo.width && cr.h === geo.height && tw === cr.w && th === cr.h) content = geo;
  else {
    const cropped = makeCanvas(cr.w, cr.h);
    ctx2d(cropped).drawImage(geo, cr.x, cr.y, cr.w, cr.h, 0, 0, cr.w, cr.h);
    content = tw === cr.w && th === cr.h ? cropped : resample(cropped, tw, th);
  }
  const W = content.width, H = content.height, M = Math.min(W, H);

  // pixel work
  const a = effectiveAdjust(s);
  const needPixels = s.bg.remove || a.brightness || a.contrast || a.saturation || a.hue || a.warmth || a.exposure || a.highlights || a.shadows
    || a.fade || a.vignette || a.sharpen || s.filter !== 'none' || s.gray || s.bw !== null || s.blur || s.pixelate;
  if (needPixels) {
    const x = ctx2d(content);
    const img = x.getImageData(0, 0, W, H);
    let d = img.data;
    if (s.bg.remove) removeBackground(d, W, H, s.bg.tolerance, s.bg.key ? hexToRgb(s.bg.key) : null, Math.max(0, s.bg.feather * (M / 1000)));
    applyColor(d, s);
    if (a.vignette > 0) applyVignette(d, W, H, a.vignette);
    if (a.sharpen > 0) { const out = convolve(d, W, H, K_SHARPEN, 0, a.sharpen / 100); d.set(out); }
    if (s.blur) boxBlur(d, W, H, (s.blur / 100) * M * 0.03);
    if (s.pixelate) pixelate(d, W, H, Math.max(2, (s.pixelate / 100) * M * 0.08));
    x.putImageData(img, 0, 0);
    d = img.data;
  }

  // background fill behind transparent parts
  if (s.bg.fill) {
    const c = makeCanvas(W, H); const x = ctx2d(c);
    paintFill(x, s.bg.fill, W, H, opts.logos);
    x.drawImage(content, 0, 0);
    content = c;
  }

  // overlay objects
  const x = ctx2d(content);
  x.setTransform(1, 0, 0, 1, 0, 0);
  for (const o of s.objects) if (o.id !== opts.skipObjects) drawObj(x, o, W, H, opts.logos);

  // watermark
  drawWatermark(x, s, W, H);

  if (stage === 'content') return content;
  return decorate(content, s);
}

function paintFill(x: CanvasRenderingContext2D, f: NonNullable<ImgState['bg']['fill']>, W: number, H: number, logos?: Map<string, Src>) {
  if (f.kind === 'color') { x.fillStyle = f.color; x.fillRect(0, 0, W, H); return; }
  if (f.kind === 'gradient') {
    const a = (f.angle * Math.PI) / 180; const r = Math.hypot(W, H) / 2;
    const g = x.createLinearGradient(W / 2 - Math.cos(a) * r, H / 2 - Math.sin(a) * r, W / 2 + Math.cos(a) * r, H / 2 + Math.sin(a) * r);
    g.addColorStop(0, f.from); g.addColorStop(1, f.to);
    x.fillStyle = g; x.fillRect(0, 0, W, H); return;
  }
  const img = logos?.get(f.src);
  if (img) {
    const iw = srcW(img), ih = srcH(img); const kk = Math.max(W / iw, H / ih);
    x.drawImage(img, (W - iw * kk) / 2, (H - ih * kk) / 2, iw * kk, ih * kk);
  }
}

/** Padding, border, round corners. */
export function decorate(content: HTMLCanvasElement, s: ImgState): HTMLCanvasElement {
  const cw = content.width, ch = content.height;
  const rad = decoPx(cw, ch, s.radius);
  if (!s.padding && !s.border && !rad) return content;
  const o = outputSize(cw, ch, s);
  const c = makeCanvas(o.w, o.h); const x = ctx2d(c);
  const off = o.pad + o.border;
  if (o.border) { x.fillStyle = s.borderColor; roundRect(x, 0, 0, o.w, o.h, rad ? rad + off : 0); x.fill(); }
  if (o.pad) { x.fillStyle = s.padColor; roundRect(x, o.border, o.border, o.w - 2 * o.border, o.h - 2 * o.border, rad ? rad + o.pad : 0); x.fill(); }
  x.save();
  if (rad) { roundRect(x, off, off, cw, ch, rad); x.clip(); }
  x.drawImage(content, off, off);
  x.restore();
  return c;
}

export function roundRect(x: CanvasRenderingContext2D, l: number, t: number, w: number, h: number, r: number) {
  const rr = clamp(r, 0, Math.min(w, h) / 2);
  x.beginPath();
  x.moveTo(l + rr, t);
  x.arcTo(l + w, t, l + w, t + h, rr);
  x.arcTo(l + w, t + h, l, t + h, rr);
  x.arcTo(l, t + h, l, t, rr);
  x.arcTo(l, t, l + w, t, rr);
  x.closePath();
}

/* ---------------- objects ---------------- */
export function wrapLines(x: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of String(text).split('\n')) {
    const words = para.split(/(\s+)/);
    let line = '';
    for (const w of words) {
      const t = line + w;
      if (line && x.measureText(t).width > maxW && w.trim()) { out.push(line.trimEnd()); line = w.trimStart(); }
      else line = t;
    }
    out.push(line);
  }
  return out;
}
export function textFont(o: Pick<ImgTextObj, 'bold' | 'italic' | 'font'>, px: number): string {
  return `${o.italic ? 'italic ' : ''}${o.bold ? '700' : '400'} ${Math.max(1, px)}px ${IMG_FONT_CSS[o.font] || IMG_FONT_CSS.sans}`;
}
/** Height (normalised) a text object needs for its wrapped lines. */
export function measureTextH(o: ImgTextObj, W: number, H: number): number {
  const c = makeCanvas(2, 2); const x = ctx2d(c);
  const px = o.size * H; x.font = textFont(o, px);
  const lines = wrapLines(x, o.text || ' ', Math.max(4, o.w * W - px * 0.3));
  return (lines.length * px * 1.25 + px * 0.2) / H;
}

export function drawObj(x: CanvasRenderingContext2D, o: ImgObj, W: number, H: number, logos?: Map<string, Src>) {
  const ox = o.x * W, oy = o.y * H, ow = Math.max(1, o.w * W), oh = Math.max(1, o.h * H);
  x.save();
  switch (o.type) {
    case 'text': {
      const px = o.size * H;
      x.globalAlpha = o.opacity ?? 1;
      if (o.angle) { x.translate(ox + ow / 2, oy + oh / 2); x.rotate((o.angle * Math.PI) / 180); x.translate(-(ox + ow / 2), -(oy + oh / 2)); }
      if (o.bg) { x.fillStyle = o.bg; roundRect(x, ox, oy, ow, oh, px * 0.2); x.fill(); }
      x.font = textFont(o, px);
      x.textBaseline = 'top';
      x.textAlign = o.align;
      const pad = px * 0.15;
      const tx = o.align === 'left' ? ox + pad : o.align === 'right' ? ox + ow - pad : ox + ow / 2;
      const lines = wrapLines(x, o.text, Math.max(4, ow - 2 * pad));
      if (o.shadow) { x.shadowColor = 'rgba(0,0,0,0.55)'; x.shadowBlur = px * 0.25; x.shadowOffsetY = px * 0.06; }
      lines.forEach((ln, i) => {
        const ty = oy + px * 0.1 + i * px * 1.25;
        if (o.stroke) { x.lineWidth = Math.max(1, px * 0.12); x.strokeStyle = o.stroke; x.lineJoin = 'round'; x.strokeText(ln, tx, ty); }
        x.fillStyle = o.color; x.fillText(ln, tx, ty);
      });
      break;
    }
    case 'image': {
      const img = logos?.get(o.src);
      if (!img) break;
      x.globalAlpha = o.opacity ?? 1;
      if (o.radius) { roundRect(x, ox, oy, ow, oh, (o.radius / 100) * Math.min(ow, oh)); x.clip(); }
      x.imageSmoothingQuality = 'high';
      x.drawImage(img, ox, oy, ow, oh);
      break;
    }
    case 'draw': {
      x.strokeStyle = o.color; x.lineWidth = Math.max(0.5, o.width * W);
      x.lineCap = o.marker ? 'butt' : 'round'; x.lineJoin = 'round';
      if (o.marker) { x.globalAlpha = 0.4; x.globalCompositeOperation = 'multiply'; }
      for (const st of o.strokes) {
        x.beginPath();
        for (let i = 0; i + 1 < st.length; i += 2) { const px = ox + st[i] * ow, py = oy + st[i + 1] * oh; if (i) x.lineTo(px, py); else x.moveTo(px, py); }
        if (st.length === 2) x.lineTo(ox + st[0] * ow + 0.1, oy + st[1] * oh);
        x.stroke();
      }
      break;
    }
    case 'rect': case 'ellipse': {
      x.lineWidth = Math.max(0.5, o.width * W); x.strokeStyle = o.stroke;
      x.beginPath();
      if (o.type === 'rect') x.rect(ox, oy, ow, oh); else x.ellipse(ox + ow / 2, oy + oh / 2, ow / 2, oh / 2, 0, 0, Math.PI * 2);
      if (o.fill) { x.fillStyle = o.fill; x.fill(); }
      x.stroke();
      break;
    }
    case 'line': case 'arrow': {
      const a = { x: ox, y: o.dir === 0 ? oy : oy + oh }, b = { x: ox + ow, y: o.dir === 0 ? oy + oh : oy };
      const [p1, p2] = o.rev ? [b, a] : [a, b];
      const sw = Math.max(0.5, o.width * W);
      x.strokeStyle = o.color; x.fillStyle = o.color; x.lineWidth = sw; x.lineCap = 'round';
      x.beginPath(); x.moveTo(p1.x, p1.y); x.lineTo(p2.x, p2.y); x.stroke();
      if (o.type === 'arrow') {
        const ang = Math.atan2(p2.y - p1.y, p2.x - p1.x); const L = sw * 4;
        x.beginPath(); x.moveTo(p2.x, p2.y);
        x.lineTo(p2.x - L * Math.cos(ang - 0.45), p2.y - L * Math.sin(ang - 0.45));
        x.lineTo(p2.x - L * Math.cos(ang + 0.45), p2.y - L * Math.sin(ang + 0.45));
        x.closePath(); x.fill();
      }
      break;
    }
    case 'highlight': {
      x.globalAlpha = 0.4; x.globalCompositeOperation = 'multiply';
      x.fillStyle = o.color; x.fillRect(ox, oy, ow, oh);
      break;
    }
    case 'blur': case 'pixelate': {
      const rx = Math.round(clamp(ox, 0, W - 1)), ry = Math.round(clamp(oy, 0, H - 1));
      const rw = Math.round(clamp(ow, 1, W - rx)), rh = Math.round(clamp(oh, 1, H - ry));
      const img = x.getImageData(rx, ry, rw, rh);
      const m = Math.min(W, H);
      if (o.type === 'blur') boxBlur(img.data, rw, rh, Math.max(1, (o.amount / 100) * m * 0.04));
      else pixelate(img.data, rw, rh, Math.max(3, (o.amount / 100) * m * 0.06));
      x.putImageData(img, rx, ry);
      break;
    }
  }
  x.restore();
}

export function drawWatermark(x: CanvasRenderingContext2D, s: ImgState, W: number, H: number) {
  const wm = s.watermark;
  const text = wm.text.trim();
  if (!wm.enabled || !text) return;
  const px = Math.max(6, (wm.size / 100) * Math.min(W, H));
  x.save();
  x.globalAlpha = clamp(wm.opacity, 0.02, 1);
  x.fillStyle = wm.color;
  x.font = `700 ${px}px ${IMG_FONT_CSS.sans}`;
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.shadowColor = wm.color.toUpperCase() === '#FFFFFF' ? 'rgba(0,0,0,0.35)' : 'rgba(255,255,255,0.35)';
  x.shadowBlur = px * 0.08;
  const tw = x.measureText(text).width;
  if (wm.tile) {
    const stepX = tw + px * 2.5, stepY = px * 4;
    x.translate(W / 2, H / 2); x.rotate((wm.angle * Math.PI) / 180);
    const R = Math.hypot(W, H);
    for (let yy = -R; yy <= R; yy += stepY) {
      const shift = (Math.round(yy / stepY) % 2) * (stepX / 2);
      for (let xx = -R; xx <= R; xx += stepX) x.fillText(text, xx + shift, yy);
    }
  } else {
    const m = px * 0.8;
    const pos = wm.position;
    const cx = pos === 'center' ? W / 2 : pos[1] === 'l' ? m + tw / 2 : W - m - tw / 2;
    const cy = pos === 'center' ? H / 2 : pos[0] === 't' ? m + px / 2 : H - m - px / 2;
    x.translate(cx, cy);
    if (pos === 'center') x.rotate((wm.angle * Math.PI) / 180);
    x.fillText(text, 0, 0);
  }
  x.restore();
}

/* ---------------- export ---------------- */
export function canvasToBlob(c: HTMLCanvasElement, fmt: OutFormat, quality: number): Promise<Blob> {
  return new Promise((res, rej) => {
    let src = c;
    if (fmt === 'jpeg') { // JPEG has no transparency: put it on white
      src = makeCanvas(c.width, c.height);
      const x = ctx2d(src); x.fillStyle = '#FFFFFF'; x.fillRect(0, 0, c.width, c.height); x.drawImage(c, 0, 0);
    }
    src.toBlob(b => (b ? res(b) : rej(new Error('Could not save this image.'))), MIME[fmt], clamp(quality, 0.05, 1));
  });
}

/**
 * Export with an optional size limit in KB (online forms). Lowers quality
 * first, then dimensions, until the file fits.
 */
export async function exportImage(c: HTMLCanvasElement, fmt: OutFormat, quality: number, maxKB?: number | null): Promise<{ blob: Blob; w: number; h: number; fmt: OutFormat; note?: string }> {
  let blob = await canvasToBlob(c, fmt, quality);
  if (!maxKB || blob.size <= maxKB * 1024) return { blob, w: c.width, h: c.height, fmt };
  let useFmt = fmt === 'png' ? 'jpeg' as OutFormat : fmt;
  let cur = c;
  for (let round = 0; round < 12; round++) {
    let lo = 0.1, hi = Math.min(quality, 0.95), best: Blob | null = null;
    for (let i = 0; i < 7; i++) {
      const q = (lo + hi) / 2;
      const b = await canvasToBlob(cur, useFmt, q);
      if (b.size <= maxKB * 1024) { best = b; lo = q; } else hi = q;
    }
    if (best) return { blob: best, w: cur.width, h: cur.height, fmt: useFmt, note: fmt === 'png' ? 'Saved as JPG to fit the size limit.' : undefined };
    if (cur.width < 40 || cur.height < 40) break;
    cur = resample(cur, Math.round(cur.width * 0.85), Math.round(cur.height * 0.85));
  }
  blob = await canvasToBlob(cur, useFmt, 0.1);
  return { blob, w: cur.width, h: cur.height, fmt: useFmt, note: 'Could not reach that size. This is the smallest possible.' };
}

/** Real output size (px) for the current state at full resolution. */
export function finalSize(fullW: number, fullH: number, s: ImgState): { w: number; h: number } {
  const c = contentSize(fullW, fullH, s);
  const o = outputSize(c.w, c.h, s);
  return { w: o.w, h: o.h };
}

/** Colour of a pixel on a canvas (for the background key picker). */
export function pickColor(c: HTMLCanvasElement, nx: number, ny: number): string {
  const x = clamp(Math.floor(nx * c.width), 0, c.width - 1), y = clamp(Math.floor(ny * c.height), 0, c.height - 1);
  const d = ctx2d(c).getImageData(x, y, 1, 1).data;
  return '#' + [d[0], d[1], d[2]].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();
}
