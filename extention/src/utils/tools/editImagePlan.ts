/**
 * Edit Image - chat plan -> editor state (PURE, no DOM). Used by the chat handler (direct run),
 * the editor handoff and the node tests (src/server/toolsEditImagePlan.test.ts).
 */
import type { EditImageArgs } from '../../server-shared/toolsText';
import {
  DEFAULT_STATE, FILTERS, SIZE_PRESETS, aspectCrop, clamp, normRot, rotatedSize, uid,
  type FilterName, type ImgState, type ImgTextObj, type OutFormat, type WmPos,
} from './editImageModel';

const num = (v: unknown, lo: number, hi: number, d = 0) => { const n = Number(v); return Number.isFinite(n) ? clamp(n, lo, hi) : d; };
const NAMED: Record<string, string> = { white: '#FFFFFF', black: '#000000', blue: '#1E63D6', red: '#E53935', green: '#2E7D32', yellow: '#FDD835', gray: '#9E9E9E', grey: '#9E9E9E' };
/** '#abc' | '#aabbcc' | 'white' -> '#AABBCC'; anything else -> ''. */
export function toHex(c: unknown): string {
  const s = String(c ?? '').trim().toLowerCase();
  if (NAMED[s]) return NAMED[s];
  const m = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (!m) return '';
  const h = m[1].length === 3 ? m[1].split('').map(x => x + x).join('') : m[1];
  return '#' + h.toUpperCase();
}
const has = (args: EditImageArgs, op: string) => String(args.ops || '').split(',').map(x => x.trim()).includes(op);

/** Should the plan open the editor (hand work) instead of running straight away? */
export function needsEditor(args: EditImageArgs): boolean {
  return args.action === 'editor';
}

/**
 * Plan args -> ImgState. `src` is the source image size; needed for preset crops
 * (a passport photo is centre-cropped to 35:45 before resizing). Without it, presets only resize.
 */
export function planToState(args: EditImageArgs, base: ImgState = DEFAULT_STATE, src?: { w: number; h: number }): ImgState {
  const s: ImgState = JSON.parse(JSON.stringify(base));
  const a = args || {};

  // rotate / flip
  if (a.rotate === 'right') s.rot = normRot(s.rot + 90);
  else if (a.rotate === 'left') s.rot = normRot(s.rot - 90);
  else if (a.rotate === '180') s.rot = normRot(s.rot + 180);
  if (a.flip === 'h') s.flipH = !s.flipH;
  else if (a.flip === 'v') s.flipV = !s.flipV;

  // background
  if (Number(a.bgRemove) === 1 || has(a, 'bg_remove')) {
    s.bg.remove = true;
    const k = String(a.bgKey || 'auto');
    s.bg.key = k === 'auto' || !k ? null : (toHex(k) || null);
  }
  if (a.bgFill) {
    if (a.bgFill === 'transparent') { s.bg.remove = true; s.bg.fill = null; }
    else { const c = toHex(a.bgFill); if (c) { s.bg.remove = true; s.bg.fill = { kind: 'color', color: c }; } }
  }

  // colour
  if (Number(a.bw) === 1) { s.bw = 128; s.gray = false; }
  else if (Number(a.gray) === 1) { s.gray = true; s.bw = null; }
  if (a.filter && a.filter in FILTERS) s.filter = a.filter as FilterName;
  if (a.brightness !== undefined) s.adj = { ...s.adj, brightness: num(a.brightness, -100, 100) };
  if (a.contrast !== undefined) s.adj = { ...s.adj, contrast: num(a.contrast, -100, 100) };
  if (a.saturation !== undefined) s.adj = { ...s.adj, saturation: num(a.saturation, -100, 100) };
  if (a.blur !== undefined) s.blur = num(a.blur, 0, 100);
  if (a.pixelate !== undefined) s.pixelate = num(a.pixelate, 0, 100);

  // decoration
  if (a.border !== undefined) s.border = num(a.border, 0, 50);
  if (a.padding !== undefined) s.padding = num(a.padding, 0, 50);
  if (a.radius !== undefined) s.radius = num(a.radius, 0, 50);

  // watermark
  if (a.wmText !== undefined || has(a, 'watermark')) {
    const text = String(a.wmText || '').trim() || s.watermark.text || 'India Cyber Cafe';
    const pos = String(a.wmPos || '');
    s.watermark = {
      ...s.watermark, enabled: true, text,
      tile: pos === 'tile' || (!pos && s.watermark.tile),
      position: (['center', 'tl', 'tr', 'bl', 'br'].includes(pos) ? pos : (pos === 'tile' ? 'center' : s.watermark.position)) as WmPos,
    };
    if (pos && pos !== 'tile') s.watermark.tile = false;
  }

  // text
  if (a.text && String(a.text).trim()) {
    const pos = a.textPos || 'bottom';
    const y = pos === 'top' ? 0.04 : pos === 'center' ? 0.42 : 0.8;
    const o: ImgTextObj = {
      id: uid('t'), type: 'text', text: String(a.text).trim().slice(0, 80), x: 0.05, y, w: 0.9, h: 0.16,
      size: 0.08, color: '#FFFFFF', font: 'sans', bold: true, align: 'center', stroke: '#000000',
    };
    s.objects = [...s.objects, o];
  }

  // size: preset (crop to its ratio + resize) or explicit width x height
  const pr = a.preset ? SIZE_PRESETS.find(p => p.id === a.preset) : undefined;
  const W = pr ? pr.w : num(a.width, 0, 12000);
  const H = pr ? pr.h : num(a.height, 0, 12000);
  if (W > 0 && H > 0) {
    if (src && src.w > 0 && src.h > 0) {
      const g = rotatedSize(src.w, src.h, s.rot);
      const r = W / H;
      if (Math.abs(g.w / g.h - r) > 0.01) s.crop = aspectCrop(g.w, g.h, r);
    }
    s.resize = { w: Math.round(W), h: Math.round(H) };
  }
  return s;
}

/** Export options from the plan; format falls back to the input's (PNG when the background becomes transparent). */
export function exportOpts(args: EditImageArgs, fallback: OutFormat = 'jpeg'): { format: OutFormat; maxKB: number } {
  const a = args || {};
  let format: OutFormat = (['jpeg', 'png', 'webp'].includes(String(a.format)) ? a.format : fallback) as OutFormat;
  const transparent = (Number(a.bgRemove) === 1 && !a.bgFill) || a.bgFill === 'transparent';
  if (!a.format && transparent && format === 'jpeg') format = 'png';
  const maxKB = Math.round(num(a.maxKB, 0, 50 * 1024));
  return { format, maxKB };
}

/** Short toast for a finished direct run. */
export function planToast(args: EditImageArgs): string {
  const ops = String(args?.ops || '').split(',').filter(Boolean);
  const L: Record<string, string> = {
    bg_remove: 'Background removed', bg_fill: 'Background changed', watermark: 'Watermark added', text: 'Text added', max_kb: `Under ${args?.maxKB} KB`,
    preset: 'Resized', resize: 'Resized', rotate: 'Rotated', flip: 'Flipped', bw: 'Black & white', gray: 'Grayscale', filter: 'Filter applied',
    adjust: 'Adjusted', blur: 'Blurred', pixelate: 'Pixelated', border: 'Border added',
  };
  const out = ops.map(o => L[o]).filter(Boolean);
  return out.length ? out.join(' · ') : 'Photo ready';
}
