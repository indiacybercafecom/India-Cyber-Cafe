/**
 * Edit Image tests: geometry (rotate / straighten / crop / resize / padding),
 * colour pipeline (filters, grayscale, black & white), blur, pixelate,
 * sharpen, vignette and local background removal. Canvas drawing itself
 * (text, logo, watermark) is covered in the browser.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CROP_RATIOS, DEFAULT_STATE, FILTERS, SIZE_PRESETS, applyColor, applyVignette, aspectCrop, boxBlur, contentSize, convolve,
  cropRect, decoPx, defaultFormat, edgeColor, editCount, effectiveAdjust, fitBox, hexToRgb, isPristine, K_SHARPEN,
  normRot, outputSize, pixelate, removeBackground, resizeDims, rgbToHex, rotatedSize, straightenSize,
  type ImgState,
} from '../utils/tools/editImageModel';

const img = (w: number, h: number, fn: (x: number, y: number) => [number, number, number, number?]) => {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [r, g, b, a = 255] = fn(x, y); const i = (y * w + x) * 4;
    d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = a;
  }
  return d;
};
const px = (d: Uint8ClampedArray, w: number, x: number, y: number) => Array.from(d.slice((y * w + x) * 4, (y * w + x) * 4 + 4));
const st = (p: Partial<ImgState>): ImgState => ({ ...DEFAULT_STATE, ...p });

test('default state is pristine with 0 edits', () => {
  assert.equal(isPristine(DEFAULT_STATE), true);
  assert.equal(editCount(DEFAULT_STATE), 0);
  assert.equal(editCount(st({ rot: 90, crop: { x: 0, y: 0, w: 0.5, h: 0.5 }, gray: true })), 3);
});

test('rotation and straighten sizes', () => {
  assert.deepEqual(rotatedSize(400, 300, 90), { w: 300, h: 400 });
  assert.deepEqual(rotatedSize(400, 300, 180), { w: 400, h: 300 });
  assert.deepEqual(straightenSize(100, 100, 0), { w: 100, h: 100 });
  const s = straightenSize(100, 50, 90);
  assert.deepEqual(s, { w: 50, h: 100 });
  assert.equal(normRot(-90), 270);
  assert.equal(normRot(450), 90);
});

test('crop rect stays inside and >= 1px', () => {
  assert.deepEqual(cropRect(1000, 500, null), { x: 0, y: 0, w: 1000, h: 500 });
  assert.deepEqual(cropRect(1000, 500, { x: 0.25, y: 0.5, w: 0.5, h: 0.5 }), { x: 250, y: 250, w: 500, h: 250 });
  const r = cropRect(100, 100, { x: 0.999, y: 0.999, w: 0.5, h: 0.5 });
  assert.ok(r.x + r.w <= 100 && r.y + r.h <= 100 && r.w >= 1 && r.h >= 1);
  const b = fitBox({ x: 0.9, y: -0.2, w: 0.5, h: 0.3 });
  assert.ok(b.x + b.w <= 1 && b.y >= 0);
});

test('aspect crop gives exact ratio (passport 35:45, 1:1, 16:9)', () => {
  for (const r of CROP_RATIOS.filter(c => c.r)) {
    const c = aspectCrop(1200, 800, r.r!);
    const ratio = (c.w * 1200) / (c.h * 800);
    assert.ok(Math.abs(ratio - r.r!) < 1e-6, r.id);
    assert.ok(c.w <= 1 && c.h <= 1 && c.x >= 0 && c.y >= 0, r.id);
  }
});

test('resize keeps ratio when locked', () => {
  assert.deepEqual(resizeDims(1000, 500, 200, null, true), { w: 200, h: 100 });
  assert.deepEqual(resizeDims(1000, 500, null, 250, true), { w: 500, h: 250 });
  assert.deepEqual(resizeDims(1000, 500, 300, 300, false), { w: 300, h: 300 });
  assert.deepEqual(resizeDims(10, 10, 99999, null, true), { w: 12000, h: 12000 });
  const pass = SIZE_PRESETS.find(p => p.id === 'passport')!;
  assert.deepEqual(contentSize(3000, 2000, st({ resize: { w: pass.w, h: pass.h } })), { w: 413, h: 531 });
});

test('content + output size with crop, padding and border', () => {
  const s = st({ rot: 90, crop: { x: 0, y: 0, w: 0.5, h: 0.5 } });
  assert.deepEqual(contentSize(400, 200, s), { w: 100, h: 200 });
  assert.equal(decoPx(100, 200, 10), 10);
  const o = outputSize(100, 200, { padding: 10, border: 5 });
  assert.deepEqual({ w: o.w, h: o.h, pad: o.pad, border: o.border }, { w: 130, h: 230, pad: 10, border: 5 });
});

test('grayscale and black & white', () => {
  const d = img(2, 1, x => (x ? [200, 50, 50] : [10, 240, 10]));
  applyColor(d, st({ gray: true }));
  assert.equal(d[0], d[1]); assert.equal(d[1], d[2]);
  const b = img(2, 1, x => (x ? [250, 250, 250] : [5, 5, 5]));
  applyColor(b, st({ bw: 128 }));
  assert.deepEqual(px(b, 2, 0, 0).slice(0, 3), [0, 0, 0]);
  assert.deepEqual(px(b, 2, 1, 0).slice(0, 3), [255, 255, 255]);
});

test('brightness / contrast / saturation move pixels the right way', () => {
  const base = () => img(1, 1, () => [100, 120, 140]);
  const br = base(); applyColor(br, st({ adj: { ...DEFAULT_STATE.adj, brightness: 50 } }));
  assert.ok(br[0] > 100 && br[1] > 120 && br[2] > 140);
  const dk = base(); applyColor(dk, st({ adj: { ...DEFAULT_STATE.adj, brightness: -50 } }));
  assert.ok(dk[0] < 100);
  const ds = base(); applyColor(ds, st({ adj: { ...DEFAULT_STATE.adj, saturation: -100 } }));
  assert.ok(Math.abs(ds[0] - ds[2]) <= 1);
  const same = base(); applyColor(same, DEFAULT_STATE);
  assert.deepEqual(px(same, 1, 0, 0), [100, 120, 140, 255]);
  // transparent pixels untouched
  const t = img(1, 1, () => [10, 20, 30, 0]); applyColor(t, st({ adj: { ...DEFAULT_STATE.adj, brightness: 80 } }));
  assert.deepEqual(px(t, 1, 0, 0), [10, 20, 30, 0]);
});

test('every filter runs and strength 0 = original', () => {
  for (const f of Object.keys(FILTERS) as (keyof typeof FILTERS)[]) {
    const d = img(4, 4, (x, y) => [x * 60, y * 60, 128]);
    applyColor(d, st({ filter: f }));
    assert.ok(d.every(v => Number.isFinite(v)), f);
    const z = img(2, 2, () => [90, 100, 110]);
    applyColor(z, st({ filter: f, filterStrength: 0 }));
    if (!FILTERS[f].gray) assert.deepEqual(px(z, 2, 0, 0), [90, 100, 110, 255], f);
  }
  const e = effectiveAdjust(st({ filter: 'vivid', filterStrength: 50 }));
  assert.equal(e.saturation, 22.5);
});

test('blur smooths an edge, pixelate makes blocks, region only', () => {
  const w = 20, h = 10;
  const d = img(w, h, x => (x < 10 ? [0, 0, 0] : [255, 255, 255]));
  boxBlur(d, w, h, 3);
  const mid = px(d, w, 10, 5)[0];
  assert.ok(mid > 40 && mid < 215, `mid ${mid}`);
  const p = img(8, 8, (x, y) => [x * 30, y * 30, 0]);
  pixelate(p, 8, 8, 4);
  assert.deepEqual(px(p, 8, 0, 0), px(p, 8, 3, 3));
  assert.notDeepEqual(px(p, 8, 0, 0), px(p, 8, 4, 4));
  const r = img(10, 10, (x) => [x * 25, 0, 0]);
  const before = px(r, 10, 9, 9);
  pixelate(r, 10, 10, 5, { x: 0, y: 0, w: 5, h: 5 });
  assert.deepEqual(px(r, 10, 9, 9), before);
});

test('sharpen keeps flat areas, vignette darkens corners', () => {
  const f = img(5, 5, () => [100, 100, 100]);
  assert.deepEqual(Array.from(convolve(f, 5, 5, K_SHARPEN)).slice(0, 4), [100, 100, 100, 255]);
  const v = img(21, 21, () => [200, 200, 200]);
  applyVignette(v, 21, 21, 80);
  assert.ok(px(v, 21, 0, 0)[0] < px(v, 21, 10, 10)[0]);
});

test('remove background: plain white removed, subject kept', () => {
  const w = 30, h = 30;
  const d = img(w, h, (x, y) => ((x - 15) ** 2 + (y - 15) ** 2 < 64 ? [200, 20, 20] : [250, 250, 250]));
  assert.deepEqual(edgeColor(d, w, h).map(Math.round), [250, 250, 250]);
  removeBackground(d, w, h, 20, null, 0);
  assert.equal(px(d, w, 0, 0)[3], 0);
  assert.equal(px(d, w, 15, 15)[3], 255);
  // enclosed white inside subject is NOT removed (flood from edges only)
  const e = img(w, h, (x, y) => (x > 5 && x < 25 && y > 5 && y < 25 ? ((x > 12 && x < 18 && y > 12 && y < 18) ? [250, 250, 250] : [0, 0, 200]) : [250, 250, 250]));
  removeBackground(e, w, h, 20, hexToRgb('#FAFAFA'), 0);
  assert.equal(px(e, w, 15, 15)[3], 255);
});

test('colour helpers and output format', () => {
  assert.deepEqual(hexToRgb('#000080'), [0, 0, 128]);
  assert.deepEqual(hexToRgb('fff'), [255, 255, 255]);
  assert.equal(rgbToHex(0, 0, 128), '#000080');
  assert.equal(defaultFormat('image/png', 'a.png'), 'png');
  assert.equal(defaultFormat('image/jpeg', 'a.jpg'), 'jpeg');
  assert.equal(defaultFormat('', 'a.webp'), 'webp');
});
