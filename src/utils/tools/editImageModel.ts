/**
 * Edit Image - pure model + pixel maths (no DOM). Core tools only:
 * crop, resize, rotate/flip, adjust, filters, B&W, text, draw, shapes,
 * blur/pixelate boxes, watermark, logo, background, border/padding/corners. Shared by the page,
 * the canvas editor and the node tests (src/server/toolsEditImage.test.ts).
 *
 * Coordinates:
 *  - crop is normalised (0..1) on the image AFTER
 *    rotate / flip / straighten ("geo stage").
 *  - overlay objects (text, logo, drawings, annotations, blur boxes) are
 *    normalised on the CONTENT image (after crop + resize, before padding /
 *    border). Sizes (font, stroke) are relative to content height.
 *  - padding / border / radius are % of the content's shorter side, so the
 *    live preview and the full-size export look the same.
 */

export type Rot = 0 | 90 | 180 | 270;
export type Box = { x: number; y: number; w: number; h: number };

/* ---------------- overlay objects ---------------- */
interface ObjBase { id: string; x: number; y: number; w: number; h: number }
export type ImgFont = 'sans' | 'serif' | 'mono' | 'hand' | 'impact';
export interface ImgTextObj extends ObjBase {
  type: 'text'; text: string; size: number; color: string; font: ImgFont;
  bold?: boolean; italic?: boolean; align: 'left' | 'center' | 'right';
  bg?: string; stroke?: string; shadow?: boolean; opacity?: number; angle?: number;
}
export interface ImgPicObj extends ObjBase {
  type: 'image'; src: string; opacity?: number; radius?: number;
}
export interface ImgDrawObj extends ObjBase { type: 'draw'; strokes: number[][]; color: string; width: number; marker?: boolean }
export interface ImgShapeObj extends ObjBase { type: 'rect' | 'ellipse'; stroke: string; width: number; fill?: string }
export interface ImgLineObj extends ObjBase { type: 'line' | 'arrow'; color: string; width: number; dir: 0 | 1; rev?: boolean }
export interface ImgMarkObj extends ObjBase { type: 'highlight'; color: string }
export interface ImgRegionObj extends ObjBase { type: 'blur' | 'pixelate'; amount: number }
export type ImgObj = ImgTextObj | ImgPicObj | ImgDrawObj | ImgShapeObj | ImgLineObj | ImgMarkObj | ImgRegionObj;

/* ---------------- state ---------------- */
export interface Adjust {
  brightness: number; contrast: number; saturation: number; hue: number;
  warmth: number; exposure: number; highlights: number; shadows: number;
  sharpen: number; vignette: number; fade: number;
}
export type FilterName =
  | 'none' | 'vivid' | 'warm' | 'cool' | 'vintage' | 'sepia' | 'fade' | 'dramatic' | 'noir' | 'summer';
export interface Watermark { enabled: boolean; text: string; size: number; color: string; opacity: number; angle: number; tile: boolean; position: WmPos }
export type WmPos = 'center' | 'tl' | 'tr' | 'bl' | 'br';
export interface Background {
  remove: boolean; tolerance: number; feather: number;
  /** key colour; null = auto (from the image edges) */
  key: string | null;
  /** fill behind transparent parts: null = keep transparent */
  fill: null | { kind: 'color'; color: string } | { kind: 'gradient'; from: string; to: string; angle: number } | { kind: 'image'; src: string };
}

export interface ImgState {
  rot: Rot; flipH: boolean; flipV: boolean; angle: number;
  crop: null | Box;
  resize: null | { w: number; h: number };
  adj: Adjust;
  filter: FilterName; filterStrength: number;
  gray: boolean; bw: null | number;
  blur: number; pixelate: number;
  bg: Background;
  padding: number; padColor: string;
  border: number; borderColor: string;
  radius: number;
  watermark: Watermark;
  objects: ImgObj[];
}

export const DEFAULT_ADJ: Adjust = { brightness: 0, contrast: 0, saturation: 0, hue: 0, warmth: 0, exposure: 0, highlights: 0, shadows: 0, sharpen: 0, vignette: 0, fade: 0 };

export const DEFAULT_STATE: ImgState = {
  rot: 0, flipH: false, flipV: false, angle: 0, crop: null, resize: null,
  adj: DEFAULT_ADJ, filter: 'none', filterStrength: 100, gray: false, bw: null,
  blur: 0, pixelate: 0,
  bg: { remove: false, tolerance: 30, feather: 2, key: null, fill: null },
  padding: 0, padColor: '#FFFFFF', border: 0, borderColor: '#000000', radius: 0,
  watermark: { enabled: false, text: 'India Cyber Cafe', size: 6, color: '#FFFFFF', opacity: 0.35, angle: -30, tile: true, position: 'center' },
  objects: [],
};

/* ---------------- small helpers ---------------- */
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
let seq = 0;
export const uid = (p = 'o') => `${p}${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export const normRot = (r: number): Rot => ((((Math.round(r / 90) * 90) % 360) + 360) % 360) as Rot;

export function hexToRgb(hex: string): [number, number, number] {
  let h = String(hex || '').trim().replace('#', '');
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16);
  if (!Number.isFinite(n) || h.length < 6) return [0, 0, 0];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function rgbToHex(r: number, g: number, b: number): string {
  return '#' + [r, g, b].map(v => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** Is this state identical to a fresh image (nothing to bake)? */
export function isPristine(s: ImgState): boolean {
  return JSON.stringify(s) === JSON.stringify(DEFAULT_STATE);
}

/** Count of user-visible edits (for the file bar). */
export function editCount(s: ImgState): number {
  let n = s.objects.length;
  if (s.rot || s.flipH || s.flipV || s.angle) n++;
  if (s.crop) n++;
  if (s.resize) n++;
  if (Object.values(s.adj).some(v => v !== 0)) n++;
  if (s.filter !== 'none') n++;
  if (s.gray || s.bw !== null) n++;
  if (s.blur || s.pixelate) n++;
  if (s.bg.remove || s.bg.fill) n++;
  if (s.padding || s.border || s.radius) n++;
  if (s.watermark.enabled && s.watermark.text.trim()) n++;
  return n;
}

/* ---------------- geometry ---------------- */
/** Size after 90° rotation steps. */
export function rotatedSize(w: number, h: number, rot: Rot): { w: number; h: number } {
  return rot % 180 ? { w: h, h: w } : { w, h };
}
/** Bounding size of a w×h image rotated by `deg` (straighten). */
export function straightenSize(w: number, h: number, deg: number): { w: number; h: number } {
  const a = Math.abs((deg * Math.PI) / 180);
  const c = Math.cos(a); const s = Math.sin(a);
  return { w: Math.round(w * c + h * s), h: Math.round(w * s + h * c) };
}
/** Pixel crop rect for a normalised box (always >= 1px and inside). */
export function cropRect(w: number, h: number, c: Box | null): { x: number; y: number; w: number; h: number } {
  if (!c) return { x: 0, y: 0, w, h };
  const x = clamp(Math.round(c.x * w), 0, w - 1);
  const y = clamp(Math.round(c.y * h), 0, h - 1);
  const cw = clamp(Math.round(c.w * w), 1, w - x);
  const ch = clamp(Math.round(c.h * h), 1, h - y);
  return { x, y, w: cw, h: ch };
}
/** Largest crop box with aspect `ratio` (w/h) centred in a W×H image, normalised. */
export function aspectCrop(W: number, H: number, ratio: number): Box {
  if (!(ratio > 0)) return { x: 0, y: 0, w: 1, h: 1 };
  let w = W; let h = W / ratio;
  if (h > H) { h = H; w = H * ratio; }
  return { x: (W - w) / 2 / W, y: (H - h) / 2 / H, w: w / W, h: h / H };
}
/** Keep a normalised box inside 0..1 and at least `min` big. */
export function fitBox(b: Box, min = 0.02): Box {
  const w = clamp(b.w, min, 1); const h = clamp(b.h, min, 1);
  return { x: clamp(b.x, 0, 1 - w), y: clamp(b.y, 0, 1 - h), w, h };
}
/** New size from a width / height edit with optional ratio lock. */
export function resizeDims(origW: number, origH: number, w: number | null, h: number | null, lock: boolean): { w: number; h: number } {
  const MAXS = 12000;
  let W = w && w > 0 ? w : 0; let H = h && h > 0 ? h : 0;
  if (lock) {
    if (W && !H) H = (W * origH) / origW;
    else if (H && !W) W = (H * origW) / origH;
    else if (W && H) H = (W * origH) / origW;
  }
  if (!W) W = origW; if (!H) H = origH;
  return { w: clamp(Math.round(W), 1, MAXS), h: clamp(Math.round(H), 1, MAXS) };
}
/** Content size (after geo, crop, resize) from a source size. */
export function contentSize(srcW: number, srcH: number, s: Pick<ImgState, 'rot' | 'angle' | 'crop' | 'resize'>): { w: number; h: number } {
  if (s.resize) return { ...s.resize };
  const r = rotatedSize(srcW, srcH, s.rot);
  const g = s.angle ? straightenSize(r.w, r.h, s.angle) : r;
  const c = cropRect(g.w, g.h, s.crop);
  return { w: c.w, h: c.h };
}
/** Pixels for padding / border / radius from % of the shorter side. */
export function decoPx(cw: number, ch: number, pct: number): number {
  return Math.round((Math.min(cw, ch) * clamp(pct, 0, 100)) / 100);
}
/** Final output size. */
export function outputSize(cw: number, ch: number, s: Pick<ImgState, 'padding' | 'border'>): { w: number; h: number; pad: number; border: number } {
  const pad = decoPx(cw, ch, s.padding);
  const border = decoPx(cw, ch, s.border);
  return { w: cw + 2 * (pad + border), h: ch + 2 * (pad + border), pad, border };
}

/* ---------------- colour / pixel ops ---------------- */
/** Filter presets expressed as adjustments + colour tricks. */
export const FILTERS: Record<FilterName, { label: string; adj?: Partial<Adjust>; gray?: boolean; sepia?: number; tint?: [number, number, number, number] }> = {
  none: { label: 'Original' },
  vivid: { label: 'Vivid', adj: { saturation: 45, contrast: 15 } },
  warm: { label: 'Warm', adj: { warmth: 35, saturation: 10 } },
  cool: { label: 'Cool', adj: { warmth: -35 } },
  vintage: { label: 'Vintage', adj: { contrast: -10, saturation: -30, fade: 25 }, sepia: 0.35 },
  sepia: { label: 'Sepia', sepia: 1 },
  fade: { label: 'Fade', adj: { contrast: -20, fade: 40, saturation: -15 } },
  dramatic: { label: 'Dramatic', adj: { contrast: 45, saturation: -20, shadows: -20 } },
  noir: { label: 'Noir', gray: true, adj: { contrast: 40 } },
  summer: { label: 'Summer', adj: { brightness: 10, saturation: 25, warmth: 20 } },
};

/** Merge manual adjustments with the chosen filter at its strength. */
export function effectiveAdjust(s: Pick<ImgState, 'adj' | 'filter' | 'filterStrength'>): Adjust {
  const f = FILTERS[s.filter]?.adj || {};
  const k = clamp(s.filterStrength, 0, 100) / 100;
  const out = { ...s.adj };
  (Object.keys(f) as (keyof Adjust)[]).forEach(key => { out[key] = clamp(out[key] + (f[key] || 0) * k, -100, 100); });
  return out;
}

const lum = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  let h = 0, s = 0; const l = (mx + mn) / 2;
  if (mx !== mn) {
    const d = mx - mn;
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  return [h, s, l];
}
function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const f = (p: number, q: number, t: number) => {
    if (t < 0) t += 1; if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s; const p = 2 * l - q;
  return [f(p, q, h + 1 / 3) * 255, f(p, q, h) * 255, f(p, q, h - 1 / 3) * 255];
}

/**
 * Per-pixel colour pipeline (in place): adjustments, filter tint/sepia,
 * grayscale, black & white.
 */
export function applyColor(d: Uint8ClampedArray, s: Pick<ImgState, 'adj' | 'filter' | 'filterStrength' | 'gray' | 'bw'>): void {
  const a = effectiveAdjust(s);
  const f = FILTERS[s.filter] || FILTERS.none;
  const k = clamp(s.filterStrength, 0, 100) / 100;
  const sepia = (f.sepia || 0) * k;
  const tint = f.tint;
  const gray = s.gray || (!!f.gray && k > 0.5);
  const bright = a.brightness * 1.28;
  const expo = Math.pow(2, a.exposure / 50);
  const cf = (259 * (a.contrast * 1.275 + 255)) / (255 * (259 - a.contrast * 1.275));
  const sat = 1 + a.saturation / 100;
  const hue = a.hue / 360;
  const warm = a.warmth * 0.6;
  const fade = a.fade / 100;
  const hi = a.highlights / 100, sh = a.shadows / 100;
  const needHsl = sat !== 1 || hue !== 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    let r = d[i], g = d[i + 1], b = d[i + 2];
    if (expo !== 1) { r *= expo; g *= expo; b *= expo; }
    if (bright) { r += bright; g += bright; b += bright; }
    if (hi || sh) {
      const L = lum(r, g, b) / 255;
      const adj = hi * Math.max(0, L - 0.5) * 2 * 60 + sh * Math.max(0, 0.5 - L) * 2 * 60;
      r += adj; g += adj; b += adj;
    }
    if (a.contrast) { r = cf * (r - 128) + 128; g = cf * (g - 128) + 128; b = cf * (b - 128) + 128; }
    if (warm) { r += warm; b -= warm; }
    if (needHsl) {
      const [H, S, L] = rgbToHsl(clamp(r, 0, 255), clamp(g, 0, 255), clamp(b, 0, 255));
      [r, g, b] = hslToRgb((H + hue + 1) % 1, clamp(S * sat, 0, 1), L);
    }
    if (sepia) {
      const sr = 0.393 * r + 0.769 * g + 0.189 * b, sg = 0.349 * r + 0.686 * g + 0.168 * b, sb = 0.272 * r + 0.534 * g + 0.131 * b;
      r += (sr - r) * sepia; g += (sg - g) * sepia; b += (sb - b) * sepia;
    }
    if (tint) { const t = tint[3] * k; r += (tint[0] - r) * t; g += (tint[1] - g) * t; b += (tint[2] - b) * t; }
    if (fade) { r = r + (128 - r) * fade * 0.35 + fade * 20; g = g + (128 - g) * fade * 0.35 + fade * 20; b = b + (128 - b) * fade * 0.35 + fade * 20; }
    if (gray || s.bw !== null) { const L = lum(r, g, b); r = g = b = L; }
    if (s.bw !== null) { const v = r >= s.bw ? 255 : 0; r = g = b = v; }
    d[i] = r; d[i + 1] = g; d[i + 2] = b;
  }
}

/** Vignette (in place). amount 0..100. */
export function applyVignette(d: Uint8ClampedArray, w: number, h: number, amount: number): void {
  if (!amount) return;
  const cx = w / 2, cy = h / 2, maxD = Math.hypot(cx, cy);
  const k = amount / 100;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const t = Math.hypot(x - cx, y - cy) / maxD;
    const f = 1 - k * Math.pow(Math.max(0, (t - 0.35) / 0.65), 1.6);
    const i = (y * w + x) * 4;
    d[i] *= f; d[i + 1] *= f; d[i + 2] *= f;
  }
}

/** Fast separable box blur, `passes` times ≈ gaussian. Works on a region. */
export function boxBlur(d: Uint8ClampedArray, w: number, h: number, radius: number, passes = 3, region?: { x: number; y: number; w: number; h: number }): void {
  const r = Math.round(radius);
  if (r < 1) return;
  const rx = region ? clamp(Math.round(region.x), 0, w - 1) : 0;
  const ry = region ? clamp(Math.round(region.y), 0, h - 1) : 0;
  const rw = region ? clamp(Math.round(region.w), 1, w - rx) : w;
  const rh = region ? clamp(Math.round(region.h), 1, h - ry) : h;
  const tmp = new Float32Array(Math.max(rw, rh) * 4);
  for (let p = 0; p < passes; p++) {
    for (let y = ry; y < ry + rh; y++) blurLine(d, (y * w + rx) * 4, 4, rw, r, tmp);
    for (let x = rx; x < rx + rw; x++) blurLine(d, (ry * w + x) * 4, w * 4, rh, r, tmp);
  }
}
function blurLine(d: Uint8ClampedArray, start: number, step: number, len: number, r: number, tmp: Float32Array) {
  for (let c = 0; c < 4; c++) {
    let acc = 0;
    const at = (i: number) => d[start + clamp(i, 0, len - 1) * step + c];
    for (let i = -r; i <= r; i++) acc += at(i);
    const n = 2 * r + 1;
    for (let i = 0; i < len; i++) {
      tmp[i * 4 + c] = acc / n;
      acc += at(i + r + 1) - at(i - r);
    }
  }
  for (let i = 0; i < len; i++) for (let c = 0; c < 4; c++) d[start + i * step + c] = tmp[i * 4 + c];
}

/** Pixelate (mosaic) in place; block in px. Works on a region. */
export function pixelate(d: Uint8ClampedArray, w: number, h: number, block: number, region?: { x: number; y: number; w: number; h: number }): void {
  const b = Math.max(2, Math.round(block));
  const rx = region ? clamp(Math.round(region.x), 0, w - 1) : 0;
  const ry = region ? clamp(Math.round(region.y), 0, h - 1) : 0;
  const rw = region ? clamp(Math.round(region.w), 1, w - rx) : w;
  const rh = region ? clamp(Math.round(region.h), 1, h - ry) : h;
  for (let by = ry; by < ry + rh; by += b) for (let bx = rx; bx < rx + rw; bx += b) {
    const ex = Math.min(rx + rw, bx + b), ey = Math.min(ry + rh, by + b);
    const sum = [0, 0, 0, 0]; let n = 0;
    for (let y = by; y < ey; y++) for (let x = bx; x < ex; x++) { const i = (y * w + x) * 4; sum[0] += d[i]; sum[1] += d[i + 1]; sum[2] += d[i + 2]; sum[3] += d[i + 3]; n++; }
    for (let y = by; y < ey; y++) for (let x = bx; x < ex; x++) { const i = (y * w + x) * 4; d[i] = sum[0] / n; d[i + 1] = sum[1] / n; d[i + 2] = sum[2] / n; d[i + 3] = sum[3] / n; }
  }
}

/** 3x3 convolution (sharpen / emboss / edge). Returns new buffer. */
export function convolve(d: Uint8ClampedArray, w: number, h: number, k: number[], bias = 0, mix = 1): Uint8ClampedArray {
  const out = new Uint8ClampedArray(d);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4;
    for (let c = 0; c < 3; c++) {
      let acc = 0;
      for (let ky = -1; ky <= 1; ky++) for (let kx = -1; kx <= 1; kx++) {
        const sx = clamp(x + kx, 0, w - 1), sy = clamp(y + ky, 0, h - 1);
        acc += d[(sy * w + sx) * 4 + c] * k[(ky + 1) * 3 + (kx + 1)];
      }
      out[o + c] = d[o + c] + (acc + bias - d[o + c]) * mix;
    }
  }
  return out;
}
export const K_SHARPEN = [0, -1, 0, -1, 5, -1, 0, -1, 0];
/* ---------------- background removal (local, no upload) ---------------- */
/** Average colour of the image border (a good guess for a plain background). */
export function edgeColor(d: Uint8ClampedArray, w: number, h: number): [number, number, number] {
  let r = 0, g = 0, b = 0, n = 0;
  const add = (x: number, y: number) => { const i = (y * w + x) * 4; if (d[i + 3] < 10) return; r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; };
  const step = Math.max(1, Math.floor(Math.min(w, h) / 200));
  for (let x = 0; x < w; x += step) { add(x, 0); add(x, h - 1); }
  for (let y = 0; y < h; y += step) { add(0, y); add(w - 1, y); }
  return n ? [r / n, g / n, b / n] : [255, 255, 255];
}
/**
 * Remove a plain background: flood-fill from the edges over pixels close to
 * the key colour (tolerance 0..100), then soften the cut by `feather` px.
 * Returns the alpha mask (0..255) and writes it into d.
 */
export function removeBackground(d: Uint8ClampedArray, w: number, h: number, tolerance: number, key: [number, number, number] | null, feather = 2): Uint8Array {
  const [kr, kg, kb] = key || edgeColor(d, w, h);
  const tol = (clamp(tolerance, 0, 100) / 100) * 441; // max rgb distance
  const bg = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  let sp = 0;
  const close = (p: number) => {
    const i = p * 4;
    if (d[i + 3] < 10) return true;
    const dr = d[i] - kr, dg = d[i + 1] - kg, db = d[i + 2] - kb;
    return Math.sqrt(dr * dr + dg * dg + db * db) <= tol;
  };
  const push = (p: number) => { if (!bg[p] && close(p)) { bg[p] = 1; stack[sp++] = p; } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (sp) {
    const p = stack[--sp]; const x = p % w; const y = (p - x) / w;
    if (x > 0) push(p - 1); if (x < w - 1) push(p + 1);
    if (y > 0) push(p - w); if (y < h - 1) push(p + w);
  }
  const mask = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) mask[p] = bg[p] ? 0 : 255;
  if (feather > 0) {
    const tmp = new Uint8ClampedArray(w * h * 4);
    for (let p = 0; p < w * h; p++) tmp[p * 4 + 3] = mask[p];
    boxBlur(tmp, w, h, feather, 2);
    for (let p = 0; p < w * h; p++) mask[p] = tmp[p * 4 + 3];
  }
  for (let p = 0; p < w * h; p++) d[p * 4 + 3] = Math.min(d[p * 4 + 3], mask[p]);
  return mask;
}

/* ---------------- export helpers ---------------- */
export type OutFormat = 'jpeg' | 'png' | 'webp';
export const MIME: Record<OutFormat, string> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
export const EXT: Record<OutFormat, string> = { jpeg: 'jpg', png: 'png', webp: 'webp' };
/** Guess the output format from the input file (keeps PNG transparency). */
export function defaultFormat(type: string, name: string): OutFormat {
  if (/png/i.test(type) || /\.png$/i.test(name)) return 'png';
  if (/webp/i.test(type) || /\.webp$/i.test(name)) return 'webp';
  return 'jpeg';
}
/** Resize presets useful for Indian online forms (px). */
export const SIZE_PRESETS: { id: string; label: string; w: number; h: number }[] = [
  { id: 'passport', label: 'Passport 3.5×4.5 cm', w: 413, h: 531 },
  { id: 'photo-200', label: 'Form photo 200×230', w: 200, h: 230 },
  { id: 'sign', label: 'Signature 140×60', w: 140, h: 60 },
  { id: 'ssc-photo', label: 'SSC photo 100×120', w: 100, h: 120 },
  { id: 'hd', label: 'HD 1280×720', w: 1280, h: 720 },
  { id: 'fhd', label: 'Full HD 1920×1080', w: 1920, h: 1080 },
  { id: 'insta', label: 'Instagram 1080×1080', w: 1080, h: 1080 },
  { id: 'story', label: 'Story 1080×1920', w: 1080, h: 1920 },
];
export const CROP_RATIOS: { id: string; label: string; r: number | null }[] = [
  { id: 'free', label: 'Free', r: null },
  { id: '1:1', label: '1:1', r: 1 },
  { id: '4:3', label: '4:3', r: 4 / 3 },
  { id: '3:4', label: '3:4', r: 3 / 4 },
  { id: '16:9', label: '16:9', r: 16 / 9 },
  { id: '9:16', label: '9:16', r: 9 / 16 },
  { id: 'passport', label: 'Passport', r: 35 / 45 },
  { id: 'sign', label: 'Sign 7:3', r: 7 / 3 },
];
