/**
 * Edit Image chat: text readers (Hinglish / English / Hindi / typos) and planToState (pure).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  readBW, readBgFill, readBgKey, readBgRemove, readEditImage, readFlip, readGray, readImgFilter, readImgRotate, readKB,
  readPhotoText, readPreset, readSize, readWatermark, readWmPos, normaliseText as N,
} from './toolsText';
import { exportOpts, needsEditor, planToState, planToast, toHex } from '../utils/tools/editImagePlan';
import { DEFAULT_STATE } from '../utils/tools/editImageModel';

test('bg remove readers', () => {
  for (const m of ['bg hatao', 'background remove karo', 'remove background', 'white part hata do', 'is image me jo white part hai use remove karo', 'फोटो का बैकग्राउंड हटाओ', 'bakground hatao', 'baikgraund nikal do'])
    assert.equal(readBgRemove(N(m)), true, m);
  for (const m of ['bg blue kar do', 'watermark lagao', 'photo 50 kb']) assert.equal(readBgRemove(N(m)), false, m);
  assert.equal(readBgKey(N('white part hata do')), 'white');
  assert.equal(readBgKey(N('bg hatao')), 'auto');
});

test('bg fill readers', () => {
  assert.equal(readBgFill(N('bg blue kar do')), '#1E63D6');
  assert.equal(readBgFill(N('background ko white kar do')), '#FFFFFF');
  assert.equal(readBgFill(N('blue background lagao')), '#1E63D6');
  assert.equal(readBgFill(N('bg #ff0000 karo')), '#FF0000');
  assert.equal(readBgFill(N('transparent background chahiye')), 'transparent');
  assert.equal(readBgFill(N('bg hatao')), undefined);
});

test('watermark + text readers keep the user words', () => {
  assert.equal(readWatermark('watermark lagao India Cyber Cafe'), 'India Cyber Cafe');
  assert.equal(readWatermark('watermark "ICC" add karo'), 'ICC');
  assert.equal(readWatermark('is photo par watermark India Cyber Cafe lagao'), 'India Cyber Cafe');
  assert.equal(readWatermark('watermark add karo ICC'), 'ICC');
  assert.equal(readWatermark('watermark lagao'), '');
  assert.equal(readWatermark('bg hatao'), undefined);
  assert.equal(readWmPos(N('neeche right')), 'br');
  assert.equal(readWmPos(N('poore photo par')), 'tile');
  assert.equal(readPhotoText('upar likho Happy Birthday'), 'Happy Birthday');
  assert.equal(readPhotoText('is par likho Shubh Vivah'), 'Shubh Vivah');
  assert.equal(readPhotoText('text add karo "Hello"'), 'Hello');
});

test('size, kb, preset readers', () => {
  assert.equal(readKB(N('photo 50 kb me chahiye')), 50);
  assert.equal(readKB(N('फोटो 50 केबी में')), 50);
  assert.equal(readKB(N('1 mb')), 1024);
  assert.equal(readKB(N('20kb')), 20);
  assert.deepEqual(readSize(N('200x230 kar do')), { width: 200, height: 230 });
  assert.deepEqual(readSize(N('200 × 230')), { width: 200, height: 230 });
  assert.equal(readPreset(N('passport size photo bana do')), 'passport');
  assert.equal(readPreset(N('pasport size')), 'passport');
  assert.equal(readPreset(N('पासपोर्ट साइज')), 'passport');
  assert.equal(readPreset(N('signature resize karo')), 'sign');
  assert.equal(readPreset(N('ssc photo')), 'ssc-photo');
  assert.equal(readPreset(N('form photo')), 'photo-200');
});

test('rotate, flip, colour readers', () => {
  assert.equal(readImgRotate(N('left ghumao')), 'left');
  assert.equal(readImgRotate(N('right rotate karo')), 'right');
  assert.equal(readImgRotate(N('ulta karo')), '180');
  assert.equal(readImgRotate(N('bg hatao')), undefined);
  assert.equal(readFlip(N('mirror kar do')), 'h');
  assert.equal(readFlip(N('ulta left right')), 'h');
  for (const m of ['black and white', 'B&W', 'blak and white', 'black & white karo', 'श्वेत श्याम']) assert.equal(readBW(N(m)), true, m);
  assert.equal(readGray(N('grayscale')), true);
  assert.equal(readGray(N('bg grey karo')), false);
  assert.equal(readImgFilter(N('vintage filter')), 'vintage');
  assert.equal(readImgFilter(N('sepia look')), 'sepia');
});

test('readEditImage: full args + action', () => {
  assert.deepEqual(readEditImage('photo 50 kb me chahiye'), { maxKB: 50, action: 'run', ops: 'max_kb' });
  assert.equal(readEditImage('bright karo').brightness, 30);
  assert.equal(readEditImage('dark karo').brightness, -30);
  assert.equal(readEditImage('contrast badhao').contrast, 30);
  assert.equal(readEditImage('colour tez karo').saturation, 30);
  assert.equal(readEditImage('crop karna hai').action, 'editor');
  assert.equal(readEditImage('chehra chhupao').action, 'editor');
  assert.equal(readEditImage('png me chahiye').format, 'png');
  assert.equal(readEditImage('photo compress karo').maxKB, 200);
  const combo = readEditImage('bg hatao aur blue karo, 50 kb me');
  assert.equal(combo.bgRemove, 1); assert.equal(combo.maxKB, 50);
  assert.deepEqual(readEditImage('hello'), {});
  assert.equal(readEditImage('border lagao').border, 3);
  assert.equal(readEditImage('round corner karo').radius, 12);
});

test('planToState: each op', () => {
  const s0 = DEFAULT_STATE;
  assert.equal(planToState({ rotate: 'right' }).rot, 90);
  assert.equal(planToState({ rotate: 'left' }).rot, 270);
  assert.equal(planToState({ rotate: '180' }).rot, 180);
  assert.equal(planToState({ flip: 'h' }).flipH, true);
  const bg = planToState({ bgRemove: 1, bgKey: 'white' });
  assert.equal(bg.bg.remove, true); assert.equal(bg.bg.key, '#FFFFFF');
  assert.equal(planToState({ bgRemove: 1, bgKey: 'auto' }).bg.key, null);
  assert.deepEqual(planToState({ bgFill: 'blue' }).bg.fill, { kind: 'color', color: '#1E63D6' });
  assert.equal(planToState({ bgFill: 'transparent' }).bg.fill, null);
  assert.equal(planToState({ bw: 1 }).bw, 128);
  assert.equal(planToState({ gray: 1 }).gray, true);
  assert.equal(planToState({ filter: 'vintage' }).filter, 'vintage');
  assert.equal(planToState({ filter: 'bogus' as any }).filter, 'none');
  assert.equal(planToState({ brightness: 500 }).adj.brightness, 100);
  assert.equal(planToState({ blur: 30 }).blur, 30);
  assert.equal(planToState({ border: 3, radius: 12, padding: 5 }).radius, 12);
  const wm = planToState({ wmText: 'ICC', wmPos: 'br' });
  assert.equal(wm.watermark.enabled, true); assert.equal(wm.watermark.text, 'ICC'); assert.equal(wm.watermark.position, 'br'); assert.equal(wm.watermark.tile, false);
  assert.equal(planToState({ wmText: '' , ops: 'watermark' }).watermark.text, 'India Cyber Cafe');
  assert.equal(planToState({ wmText: 'X', wmPos: 'tile' }).watermark.tile, true);
  const tx = planToState({ text: 'Happy Birthday', textPos: 'top' });
  assert.equal(tx.objects.length, 1); assert.equal((tx.objects[0] as any).text, 'Happy Birthday'); assert.ok(tx.objects[0].y < 0.1);
  assert.deepEqual(planToState({ width: 200, height: 230 }).resize, { w: 200, h: 230 });
  const pp = planToState({ preset: 'passport' }, s0, { w: 1000, h: 1000 });
  assert.deepEqual(pp.resize, { w: 413, h: 531 });
  assert.ok(pp.crop && Math.abs(pp.crop.w * 1000 / (pp.crop.h * 1000) - 413 / 531) < 0.01);
  assert.equal(planToState({ preset: 'passport' }).crop, null);
  assert.equal(s0.rot, 0, 'base state not mutated');
  assert.equal(s0.objects.length, 0);
});

test('exportOpts, toast, helpers', () => {
  assert.deepEqual(exportOpts({ maxKB: 50 }), { format: 'jpeg', maxKB: 50 });
  assert.deepEqual(exportOpts({ bgRemove: 1 }), { format: 'png', maxKB: 0 });
  assert.deepEqual(exportOpts({ bgRemove: 1, bgFill: '#FFFFFF' }), { format: 'jpeg', maxKB: 0 });
  assert.deepEqual(exportOpts({ format: 'webp' }, 'png'), { format: 'webp', maxKB: 0 });
  assert.equal(planToast({ ops: 'bg_remove,watermark' }), 'Background removed · Watermark added');
  assert.equal(toHex('#abc'), '#AABBCC'); assert.equal(toHex('nope'), '');
  assert.equal(needsEditor({ action: 'editor' }), true);
});

test('editor handoff: tab for the ask + one-shot pending', async () => {
  const { tabForArgs, setPendingEditImage, takePendingEditImage } = await import('../utils/tools/editImageHandoff');
  assert.equal(tabForArgs({}, 'crop karna hai'), 'crop');
  assert.equal(tabForArgs({}, 'chehra chhupao'), 'blur');
  assert.equal(tabForArgs({ ops: 'watermark' }), 'watermark');
  assert.equal(tabForArgs({ ops: 'bg_remove' }), 'background');
  assert.equal(tabForArgs({ ops: 'preset' }), 'resize');
  assert.equal(tabForArgs({}), 'select');
  const file = { name: 'a.jpg' } as unknown as File;
  setPendingEditImage({ file, args: { ops: 'bw' }, tab: 'filters' });
  assert.equal(takePendingEditImage()?.tab, 'filters');
  assert.equal(takePendingEditImage(), null);
});
