/**
 * Edit Image - pure model + pixel maths (no DOM). Shared by the page,
 * the canvas editor and the node tests (src/server/toolsEditImage.test.ts).
 *
 * Coordinates:
 *  - crop / perspective corners are normalised (0..1) on the image AFTER
 *    rotate / flip / straighten ("geo stage").
 *  - overlay objects (text, logo, drawings, annotations, blur boxes) are
 *    normalised on the CONTENT image (after crop + resize, before padding /
 *    border / frame). Sizes (font, stroke) are relative to content height.
 *  - padding / border / radius are % of the content's shorter side, so the
 *    live preview and the full-size export look the same.
 */

export type Rot = 0 | 90 | 180 | 270;
export type Box = { x: number; y: number; w: number; h: number };
export type Pt = [number, number];

/* ---------------- overlay objects ---------------- */
interface ObjBase { id: string; x: number; y: number; w: number; h: number }
export type ImgFont = 'sans' | 'serif' | 'mono' | 'hand' | 'impact';
export interface ImgTextObj extends ObjBase {
  type: 'text'; text: string; size: number; color: string; font: ImgFont;
  bold?: boolean; italic?: boolean; align: 'left' | 'center' | 'right';
  bg?: string; stroke?: string; shadow?: boolean; opacity?: number; angle?: number;
}
export interface ImgPicObj extends ObjBase {
  type: 'image'; src: string; opacity?: number; blend?: BlendMode; radius?: number; angle?: number;
}
export interface ImgDrawObj extends ObjBase { type: 'draw'; strokes: number[][]; color: string; width: number; marker?: boolean }
export interface ImgShapeObj extends ObjBase { type: 'rect' | 'ellipse'; stroke: string; width: number; fill?: string }
export interface ImgLineObj extends ObjBase { type: 'line' | 'arrow'; color: string; width: number; dir: 0 | 1; rev?: boolean }
export interface ImgMarkObj extends ObjBase { type: 'highlight'; color: string }
export interface ImgBadgeObj extends ObjBase { type: 'badge'; n: number; color: string }
export interface ImgRegionObj extends ObjBase { type: 'blur' | 'pixelate'; amount: number }
export type ImgObj = ImgTextObj | ImgPicObj | ImgDrawObj | ImgShapeObj | ImgLineObj | ImgMarkObj | ImgBadgeObj | ImgRegionObj;
export type BlendMode = 'source-over' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten';

/* ---------------- state ---------------- */
export interface Adjust {
  brightness: number; contrast: number; saturation: number; hue: number;
  warmth: number; exposure: number; highlights: number; shadows: number;
  sharpen: number; vignette: number; fade: number;
}
export interface Effects { invert: boolean; posterize: number; emboss: boolean; sketch: boolean; noise: number; solarize: boolean; duotone: null | [string, string] }
export type FilterName =
  | 'none' | 'vivid' | 'warm' | 'cool' | 'vintage' | 'sepia' | 'fade' | 'dramatic'
  | 'noir' | 'lomo' | 'chrome' | 'retro' | 'summer' | 'winter' | 'matte' | 'pop';
export type FrameName = 'none' | 'simple' | 'double' | 'polaroid' | 'shadow' | 'classic' | 'dashed' | 'film' | 'neon';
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
  /** source quad (tl, tr, br, bl) on geo stage, normalised; null = off */
  persp: null | [Pt, Pt, Pt, Pt];
  crop: null | Box;
  resize: null | { w: number; h: number };
  adj: Adjust;
  filter: FilterName; filterStrength: number;
  gray: boolean; bw: null | number;
  fx: Effects;
  blur: number; pixelate: number;
  bg: Background;
  padding: number; padColor: string;
  border: number; borderColor: string;
  radius: number;
  frame: FrameName; frameColor: string;
  watermark: Watermark;
  objects: ImgObj[];
}

export const DEFAULT_ADJ: Adjust = { brightness: 0, contrast: 0, saturation: 0, hue: 0, warmth: 0, exposure: 0, highlights: 0, shadows: 0, sharpen: 0, vignette: 0, fade: 0 };
export const DEFAULT_FX: Effects = { invert: false, posterize: 0, emboss: false, sketch: false, noise: 0, solarize: false, duotone: null };

export const DEFAULT_STATE: ImgState = {
  rot: 0, flipH: false, flipV: false, angle: 0, persp: null, crop: null, resize: null,
  adj: DEFAULT_ADJ, filter: 'none', filterStrength: 100, gray: false, bw: null, fx: DEFAULT_FX,
  blur: 0, pixelate: 0,
  bg: { remove: false, tolerance: 30, feather: 2, key: null, fill: null },
  padding: 0, padColor: '#FFFFFF', border: 0, borderColor: '#000000', radius: 0,
  frame: 'none', frameColor: '#000080',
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
  if (s.persp) n++;
  if (s.crop) n++;
  if (s.resize) n++;
  if (Object.values(s.adj).some(v => v !== 0)) n++;
  if (s.filter !== 'none') n++;
  if (s.gray || s.bw !== null) n++;
  if (s.fx.invert || s.fx.posterize || s.fx.emboss || s.fx.sketch || s.fx.noise || s.fx.solarize || s.fx.duotone) n++;
  if (s.blur || s.pixelate) n++;
  if (s.bg.remove || s.bg.fill) n++;
  if (s.padding || s.border || s.radius) n++;
  if (s.frame !== 'none') n++;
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
/** Extra space a frame adds on each side: [top, right, bottom, left] in px. */
export function frameInsets(frame: FrameName, cw: number, ch: number): [number, number, number, number] {
  const m = Math.min(cw, ch);
  switch (frame) {
    case 'simple': { const t = Math.round(m * 0.03); return [t, t, t, t]; }
    case 'double': { const t = Math.round(m * 0.05); return [t, t, t, t]; }
    case 'polaroid': { const t = Math.round(m * 0.05); return [t, t, Math.round(m * 0.2), t]; }
    case 'shadow': { const t = Math.round(m * 0.06); return [t, t, t, t]; }
    case 'classic': { const t = Math.round(m * 0.08); return [t, t, t, t]; }
    case 'dashed': { const t = Math.round(m * 0.04); return [t, t, t, t]; }
    case 'film': { const t = Math.round(m * 0.1); return [Math.round(m * 0.02), t, Math.round(m * 0.02), t]; }
    case 'neon': { const t = Math.round(m * 0.06); return [t, t, t, t]; }
    default: return [0, 0, 0, 0];
  }
}
/** Final output size. */
export function outputSize(cw: number, ch: number, s: Pick<ImgState, 'padding' | 'border' | 'frame'>): { w: number; h: number; pad: number; border: number; inset: [number, number, number, number] } {
  const pad = decoPx(cw, ch, s.padding);
  const border = decoPx(cw, ch, s.border);
  const inset = frameInsets(s.frame, cw + 2 * (pad + border), ch + 2 * (pad + border));
  return { w: cw + 2 * (pad + border) + inset[1] + inset[3], h: ch + 2 * (pad + border) + inset[0] + inset[2], pad, border, inset };
}

/* ---------------- perspective (homography) ---------------- */
/** 3x3 homography mapping unit square corners (0,0)(1,0)(1,1)(0,1) -> quad. */
export function squareToQuad(q: [Pt, Pt, Pt, Pt]): number[] {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2;
  const sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
  let g = 0, h = 0;
  if (Math.abs(sx) > 1e-12 || Math.abs(sy) > 1e-12) {
    const den = dx1 * dy2 - dx2 * dy1;
    g = (sx * dy2 - dx2 * sy) / den;
    h = (dx1 * sy - sx * dy1) / den;
  }
  const a = x1 - x0 + g * x1, b = x3 - x0 + h * x3, c = x0;
  const d = y1 - y0 + g * y1, e = y3 - y0 + h * y3, f = y0;
  return [a, b, c, d, e, f, g, h, 1];
}
export function applyH(m: number[], u: number, v: number): Pt {
  const w = m[6] * u + m[7] * v + m[8];
  return [(m[0] * u + m[1] * v + m[2]) / w, (m[3] * u + m[4] * v + m[5]) / w];
}
/** Output size for a perspective quad (pixels on a W×H source). */
export function perspectiveSize(q: [Pt, Pt, Pt, Pt], W: number, H: number): { w: number; h: number } {
  const P = q.map(([x, y]) => [x * W, y * H]);
  const d = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const w = Math.max(d(P[0], P[1]), d(P[3], P[2]));
  const h = Math.max(d(P[0], P[3]), d(P[1], P[2]));
  return { w: clamp(Math.round(w), 1, 12000), h: clamp(Math.round(h), 1, 12000) };
}
/** Warp the quad of src (RGBA) into a dw×dh rectangle (bilinear). */
export function warpPerspective(src: Uint8ClampedArray, sw: number, sh: number, q: [Pt, Pt, Pt, Pt], dw: number, dh: number): Uint8ClampedArray {
  const m = squareToQuad(q);
  const out = new Uint8ClampedArray(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const v = (y + 0.5) / dh;
    for (let x = 0; x < dw; x++) {
      const [nx, ny] = applyH(m, (x + 0.5) / dw, v);
      const fx = nx * sw - 0.5, fy = ny * sh - 0.5;
      const o = (y * dw + x) * 4;
      if (fx < -0.5 || fy < -0.5 || fx > sw - 0.5 || fy > sh - 0.5) continue;
      const x0 = clamp(Math.floor(fx), 0, sw - 1), y0 = clamp(Math.floor(fy), 0, sh - 1);
      const x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1);
      const ax = clamp(fx - x0, 0, 1), ay = clamp(fy - y0, 0, 1);
      const i00 = (y0 * sw + x0) * 4, i10 = (y0 * sw + x1) * 4, i01 = (y1 * sw + x0) * 4, i11 = (y1 * sw + x1) * 4;
      for (let k = 0; k < 4; k++) {
        const top = src[i00 + k] + (src[i10 + k] - src[i00 + k]) * ax;
        const bot = src[i01 + k] + (src[i11 + k] - src[i01 + k]) * ax;
        out[o + k] = top + (bot - top) * ay;
      }
    }
  }
  return out;
}
export const FULL_QUAD: [Pt, Pt, Pt, Pt] = [[0, 0], [1, 0], [1, 1], [0, 1]];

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
  lomo: { label: 'Lomo', adj: { saturation: 30, contrast: 25, vignette: 60 } },
  chrome: { label: 'Chrome', adj: { contrast: 20, saturation: 20, highlights: 15 } },
  retro: { label: 'Retro', adj: { saturation: -10, fade: 20 }, tint: [255, 180, 90, 0.18] },
  summer: { label: 'Summer', adj: { brightness: 10, saturation: 25, warmth: 20 } },
  winter: { label: 'Winter', adj: { brightness: 5, saturation: -20, warmth: -25 } },
  matte: { label: 'Matte', adj: { contrast: -15, fade: 30 } },
  pop: { label: 'Pop', adj: { saturation: 70, contrast: 30 } },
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
 * grayscale, black & white, invert, posterize, solarize, duotone, noise.
 */
export function applyColor(d: Uint8ClampedArray, s: Pick<ImgState, 'adj' | 'filter' | 'filterStrength' | 'gray' | 'bw' | 'fx'>, seed = 1): void {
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
  const post = s.fx.posterize > 1 ? Math.round(s.fx.posterize) : 0;
  const duo = s.fx.duotone ? [hexToRgb(s.fx.duotone[0]), hexToRgb(s.fx.duotone[1])] : null;
  let rnd = seed >>> 0 || 1;
  const noise = s.fx.noise;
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
    if (gray || s.bw !== null || duo) { const L = lum(r, g, b); r = g = b = L; }
    if (s.bw !== null) { const v = r >= s.bw ? 255 : 0; r = g = b = v; }
    if (duo) { const t = clamp(r, 0, 255) / 255; r = duo[0][0] + (duo[1][0] - duo[0][0]) * t; g = duo[0][1] + (duo[1][1] - duo[0][1]) * t; b = duo[0][2] + (duo[1][2] - duo[0][2]) * t; }
    if (s.fx.solarize) { if (r > 128) r = 255 - r; if (g > 128) g = 255 - g; if (b > 128) b = 255 - b; }
    if (s.fx.invert) { r = 255 - r; g = 255 - g; b = 255 - b; }
    if (post) { const st = 255 / (post - 1); r = Math.round(clamp(r, 0, 255) / st) * st; g = Math.round(clamp(g, 0, 255) / st) * st; b = Math.round(clamp(b, 0, 255) / st) * st; }
    if (noise) { rnd = (rnd * 1664525 + 1013904223) >>> 0; const n = ((rnd / 4294967296) - 0.5) * noise * 1.6; r += n; g += n; b += n; }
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
export const K_EMBOSS = [-2, -1, 0, -1, 1, 1, 0, 1, 2];
export const K_EDGE = [-1, -1, -1, -1, 8, -1, -1, -1, -1];

/** Pencil sketch: grayscale edges inverted on white. Returns new buffer. */
export function sketch(d: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray {
  const g = new Uint8ClampedArray(d);
  for (let i = 0; i < g.length; i += 4) { const L = lum(g[i], g[i + 1], g[i + 2]); g[i] = g[i + 1] = g[i + 2] = L; }
  const e = convolve(g, w, h, K_EDGE);
  for (let i = 0; i < e.length; i += 4) { const v = 255 - clamp(e[i] * 1.6, 0, 255); e[i] = e[i + 1] = e[i + 2] = v; e[i + 3] = d[i + 3]; }
  return e;
}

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

/* ---------------- multi-image: merge / side by side / collage ---------------- */
export type CombineLayout = 'horizontal' | 'vertical' | 'grid' | 'collage-2' | 'collage-3' | 'collage-4' | 'collage-5' | 'collage-6';
export interface CombineOpts { layout: CombineLayout; gap: number; bg: string; equal: boolean; radius: number; cell: number }
export const DEFAULT_COMBINE: CombineOpts = { layout: 'horizontal', gap: 10, bg: '#FFFFFF', equal: true, radius: 0, cell: 1000 };

/**
 * Cell rects (px) for combining images. sizes = natural sizes in order.
 * horizontal = side-by-side (same height), vertical = merger stack (same
 * width), grid = auto columns, collage-N = fixed templates (cover-fit).
 */
export function combineLayout(sizes: { w: number; h: number }[], o: CombineOpts): { W: number; H: number; cells: { x: number; y: number; w: number; h: number; fit: 'stretch' | 'cover' }[] } {
  const n = sizes.length; const g = Math.max(0, Math.round(o.gap));
  if (!n) return { W: 1, H: 1, cells: [] };
  if (o.layout === 'horizontal') {
    const H = o.equal ? Math.min(o.cell * 1.5, Math.max(...sizes.map(s => s.h))) : Math.max(...sizes.map(s => s.h));
    let x = g; const cells = sizes.map(s => { const w = o.equal ? Math.round((s.w * H) / s.h) : s.w; const h = o.equal ? H : s.h; const c = { x, y: g + (o.equal ? 0 : Math.round((H - h) / 2)), w, h, fit: 'stretch' as const }; x += w + g; return c; });
    return { W: x, H: Math.round(H) + 2 * g, cells };
  }
  if (o.layout === 'vertical') {
    const W = o.equal ? Math.min(o.cell * 1.5, Math.max(...sizes.map(s => s.w))) : Math.max(...sizes.map(s => s.w));
    let y = g; const cells = sizes.map(s => { const h = o.equal ? Math.round((s.h * W) / s.w) : s.h; const w = o.equal ? W : s.w; const c = { x: g + (o.equal ? 0 : Math.round((W - w) / 2)), y, w, h, fit: 'stretch' as const }; y += h + g; return c; });
    return { W: Math.round(W) + 2 * g, H: y, cells };
  }
  const C = o.cell;
  if (o.layout === 'grid') {
    const cols = Math.ceil(Math.sqrt(n)); const rows = Math.ceil(n / cols);
    const cells = sizes.map((_, i) => ({ x: g + (i % cols) * (C + g), y: g + Math.floor(i / cols) * (C + g), w: C, h: C, fit: 'cover' as const }));
    return { W: g + cols * (C + g), H: g + rows * (C + g), cells };
  }
  // collage templates on a square canvas of 2C
  const S = 2 * C + 3 * g;
  const T: Record<string, number[][]> = {
    'collage-2': [[0, 0, 0.5, 1], [0.5, 0, 0.5, 1]],
    'collage-3': [[0, 0, 0.6, 1], [0.6, 0, 0.4, 0.5], [0.6, 0.5, 0.4, 0.5]],
    'collage-4': [[0, 0, 0.5, 0.5], [0.5, 0, 0.5, 0.5], [0, 0.5, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]],
    'collage-5': [[0, 0, 0.5, 0.6], [0.5, 0, 0.5, 0.6], [0, 0.6, 1 / 3, 0.4], [1 / 3, 0.6, 1 / 3, 0.4], [2 / 3, 0.6, 1 / 3, 0.4]],
    'collage-6': [[0, 0, 1 / 3, 0.5], [1 / 3, 0, 1 / 3, 0.5], [2 / 3, 0, 1 / 3, 0.5], [0, 0.5, 1 / 3, 0.5], [1 / 3, 0.5, 1 / 3, 0.5], [2 / 3, 0.5, 1 / 3, 0.5]],
  };
  const tpl = T[o.layout] || T['collage-4'];
  const inner = S - 2 * g;
  const cells = tpl.slice(0, Math.max(1, Math.min(n, tpl.length))).map(([x, y, w, h]) => {
    const px = g + x * inner, py = g + y * inner, pw = w * inner, ph = h * inner;
    const l = x > 0 ? g / 2 : 0, t = y > 0 ? g / 2 : 0, r = x + w < 0.999 ? g / 2 : 0, b = y + h < 0.999 ? g / 2 : 0;
    return { x: Math.round(px + l), y: Math.round(py + t), w: Math.round(pw - l - r), h: Math.round(ph - t - b), fit: 'cover' as const };
  });
  return { W: Math.round(S), H: Math.round(S), cells };
}
/** How many images a layout uses. */
export function layoutCapacity(l: CombineLayout): number {
  const m = /collage-(\d)/.exec(l);
  return m ? Number(m[1]) : Infinity;
}
/** Source rect for cover-fitting an image into a cell. */
export function coverRect(iw: number, ih: number, cw: number, ch: number): { sx: number; sy: number; sw: number; sh: number } {
  const k = Math.max(cw / iw, ch / ih);
  const sw = cw / k, sh = ch / k;
  return { sx: (iw - sw) / 2, sy: (ih - sh) / 2, sw, sh };
}

/* ---------------- splitter ---------------- */
/** Tile rects (px) for splitting a W×H image into rows × cols. */
export function splitRects(W: number, H: number, rows: number, cols: number): { x: number; y: number; w: number; h: number; r: number; c: number }[] {
  const R = clamp(Math.round(rows), 1, 20), C = clamp(Math.round(cols), 1, 20);
  const out: { x: number; y: number; w: number; h: number; r: number; c: number }[] = [];
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
    const x = Math.round((c * W) / C), y = Math.round((r * H) / R);
    const x2 = Math.round(((c + 1) * W) / C), y2 = Math.round(((r + 1) * H) / R);
    out.push({ x, y, w: Math.max(1, x2 - x), h: Math.max(1, y2 - y), r, c });
  }
  return out;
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
