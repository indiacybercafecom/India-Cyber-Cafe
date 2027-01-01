/**
 * Edit PDF - shared model + pure geometry (no DOM, unit-testable in Node).
 *
 * Every overlay object is stored in DISPLAY coordinates, normalised 0..1 of the
 * page as the user sees it (after rotation). At export time we map the display
 * box back to the page's unrotated PDF space, so edits always land where the
 * user placed them, whatever the page rotation.
 */

export type Rot = 0 | 90 | 180 | 270;

interface ObjBase { id: string; x: number; y: number; w: number; h: number }

export type FontFamily = 'sans' | 'serif' | 'mono' | 'hand';

export interface TextObj extends ObjBase {
  type: 'text';
  text: string;
  color: string;
  /** font size as a fraction of the display page height */
  size: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  font: FontFamily;
  align: 'left' | 'center' | 'right';
  bg?: string;
}
export interface DrawObj extends ObjBase {
  type: 'draw';
  /** strokes, each a flat list [x0,y0,x1,y1,...] normalised inside the box */
  strokes: number[][];
  color: string;
  /** stroke width as a fraction of the display page width */
  width: number;
}
export interface ImageObj extends ObjBase { type: 'image'; src: string; opacity?: number }
export interface ShapeObj extends ObjBase {
  type: 'rect' | 'ellipse';
  stroke: string;
  fill?: string;
  /** border width as a fraction of display page width */
  width: number;
}
export interface MarkObj extends ObjBase { type: 'highlight' | 'whiteout'; color: string }
export interface LineObj extends ObjBase {
  type: 'line';
  /** direction inside the box: 0 = top-left -> bottom-right, 1 = bottom-left -> top-right */
  dir: 0 | 1;
  color: string;
  width: number;
  arrow?: boolean;
  /** true when the line was drawn right-to-left (arrow head at the left end) */
  rev?: boolean;
}
export type EditObj = TextObj | DrawObj | ImageObj | ShapeObj | MarkObj | LineObj;

export type PageSource =
  | { kind: 'pdf'; doc: number; index: number }
  | { kind: 'blank' }
  | { kind: 'image'; src: string };

export interface PageItem {
  key: string;
  src: PageSource;
  /** unrotated page size in PDF points (crop box) */
  w: number;
  h: number;
  /** rotation stored in the source PDF (/Rotate) */
  baseRotation: Rot;
  /** rotation added by the user */
  rotation: Rot;
  objects: EditObj[];
}

export type NumberPosition = 'tl' | 'tc' | 'tr' | 'bl' | 'bc' | 'br';
export type NumberFormat = 'n' | 'page_n' | 'n_of_total' | 'page_n_of_total' | 'dash';

export interface PageNumberOpts {
  enabled: boolean;
  position: NumberPosition;
  format: NumberFormat;
  start: number;
  size: number; // pt
  color: string;
  skipFirst: boolean;
  margin: number; // pt
}
export interface WatermarkOpts {
  enabled: boolean;
  text: string;
  size: number; // pt
  opacity: number; // 0..1
  color: string;
  angle: number; // degrees, counter-clockwise on screen
}
export interface HeaderFooterOpts {
  header: string;
  footer: string;
  size: number; // pt
  color: string;
  align: 'left' | 'center' | 'right';
}
export interface MetaOpts { title: string; author: string; subject: string; keywords: string }

export interface EditOptions {
  numbers: PageNumberOpts;
  watermark: WatermarkOpts;
  headerFooter: HeaderFooterOpts;
  meta: MetaOpts;
}

export const DEFAULT_OPTIONS: EditOptions = {
  numbers: { enabled: false, position: 'bc', format: 'n', start: 1, size: 11, color: '#000000', skipFirst: false, margin: 24 },
  watermark: { enabled: false, text: 'CONFIDENTIAL', size: 60, opacity: 0.18, color: '#FF0000', angle: 45 },
  headerFooter: { header: '', footer: '', size: 10, color: '#333333', align: 'center' },
  meta: { title: '', author: '', subject: '', keywords: '' },
};

export const A4: [number, number] = [595.28, 841.89];

export const normRot = (r: number): Rot => ((((Math.round(r / 90) * 90) % 360) + 360) % 360) as Rot;
export const totalRot = (p: Pick<PageItem, 'baseRotation' | 'rotation'>): Rot => normRot(p.baseRotation + p.rotation);

/** Display size (points) of a page after rotation. */
export function displaySize(p: Pick<PageItem, 'w' | 'h' | 'baseRotation' | 'rotation'>): { w: number; h: number } {
  const r = totalRot(p);
  return r === 90 || r === 270 ? { w: p.h, h: p.w } : { w: p.w, h: p.h };
}

/**
 * Map a normalised display point (u,v; top-left origin) to unrotated PDF
 * space (x,y; bottom-left origin) for a page box of W x H and clockwise
 * rotation r. Offsets ox/oy are the crop box origin.
 */
export function displayToPdf(u: number, v: number, W: number, H: number, r: Rot, ox = 0, oy = 0): { x: number; y: number } {
  let x: number; let y: number;
  switch (r) {
    case 90: x = v * W; y = u * H; break;
    case 180: x = (1 - u) * W; y = v * H; break;
    case 270: x = (1 - v) * W; y = (1 - u) * H; break;
    default: x = u * W; y = (1 - v) * H;
  }
  return { x: x + ox, y: y + oy };
}

/**
 * Where to anchor (bottom-left, pdf-lib style) a w x h item whose CENTRE must
 * sit at (cx, cy) in PDF space, rotated theta degrees counter-clockwise.
 */
export function anchorForCentre(cx: number, cy: number, w: number, h: number, thetaDeg: number): { x: number; y: number } {
  const t = (thetaDeg * Math.PI) / 180;
  const c = Math.cos(t); const s = Math.sin(t);
  const hx = w / 2; const hy = h / 2;
  return { x: cx - (hx * c - hy * s), y: cy - (hx * s + hy * c) };
}

/**
 * Placement of a display box (normalised) as a pdf-lib draw call:
 * anchor point (bottom-left of the item), width/height in points and the
 * counter-clockwise rotation to pass to pdf-lib so it looks upright on screen.
 */
export function placeBox(
  box: { x: number; y: number; w: number; h: number },
  page: { W: number; H: number; r: Rot; ox?: number; oy?: number },
): { x: number; y: number; width: number; height: number; rotate: number } {
  const { W, H, r } = page;
  const dW = r === 90 || r === 270 ? H : W;
  const dH = r === 90 || r === 270 ? W : H;
  const a = displayToPdf(box.x, box.y + box.h, W, H, r, page.ox || 0, page.oy || 0);
  return { x: a.x, y: a.y, width: box.w * dW, height: box.h * dH, rotate: r };
}

/** Text for one page number. */
export function formatPageNumber(fmt: NumberFormat, n: number, total: number): string {
  switch (fmt) {
    case 'page_n': return `Page ${n}`;
    case 'n_of_total': return `${n} / ${total}`;
    case 'page_n_of_total': return `Page ${n} of ${total}`;
    case 'dash': return `- ${n} -`;
    default: return String(n);
  }
}

/** Number for page index i (0-based) or null when that page gets none. */
export function pageNumberFor(opts: PageNumberOpts, i: number, count: number): { n: number; total: number } | null {
  if (!opts.enabled) return null;
  if (opts.skipFirst && i === 0) return null;
  const start = Number.isFinite(opts.start) ? Math.trunc(opts.start) : 1;
  const n = start + (opts.skipFirst ? i - 1 : i);
  const total = start + (opts.skipFirst ? count - 2 : count - 1);
  return { n, total };
}

/** Normalised display position (left/baseline) for a page number text of given size. */
export function numberAnchor(pos: NumberPosition, textW: number, textH: number, dW: number, dH: number, margin: number): { u: number; v: number } {
  const m = Math.max(0, margin);
  const left = pos[1] === 'l' ? m : pos[1] === 'r' ? dW - m - textW : (dW - textW) / 2;
  const baseline = pos[0] === 't' ? m + textH : dH - m;
  return { u: left / dW, v: baseline / dH };
}

export function hexToRgb01(hex: string): { r: number; g: number; b: number } {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec((hex || '').trim());
  if (!m) return { r: 0, g: 0, b: 0 };
  let h = m[1];
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  const n = parseInt(h, 16);
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
}

/** Recompute a draw object's box to the bounding box of its strokes (page-normalised input). */
export function fitStrokes(pageStrokes: number[][], pad: number, aspect = 1): { x: number; y: number; w: number; h: number; strokes: number[][] } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of pageStrokes) for (let i = 0; i + 1 < s.length; i += 2) {
    minX = Math.min(minX, s[i]); maxX = Math.max(maxX, s[i]);
    minY = Math.min(minY, s[i + 1]); maxY = Math.max(maxY, s[i + 1]);
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, w: 0, h: 0, strokes: [] };
  const padY = pad * aspect;
  minX -= pad; maxX += pad; minY -= padY; maxY += padY;
  const w = Math.max(maxX - minX, 0.002); const h = Math.max(maxY - minY, 0.002);
  const strokes = pageStrokes.map(s => s.map((v, i) => (i % 2 === 0 ? (v - minX) / w : (v - minY) / h)));
  return { x: minX, y: minY, w, h, strokes };
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

let idSeq = 0;
export const uid = (p = 'o') => `${p}${Date.now().toString(36)}${(idSeq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Apply a page-level operation list (used by chat handler + tests). */
export function reorderPages<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || from >= list.length) return list;
  const next = list.slice();
  const [item] = next.splice(from, 1);
  next.splice(clamp(to, 0, next.length), 0, item);
  return next;
}
