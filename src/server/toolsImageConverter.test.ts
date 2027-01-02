/**
 * Image Converter: registry, pure-JS ICO codec, and local chat planner routing + regressions.
 * Every supported browser-native conversion pair must resolve locally WITHOUT Gemini.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  commitTurn, createChatState, defaultArgs, geminiToolDeclarations, getTool, resolveLocal,
  type FileInfo,
} from './toolsPlanCore.ts';
import { buildSystemInstruction } from './toolsIntentService.ts';
import {
  OUTPUT_FORMATS,
  encodePngsToIco,
  extractBestIcoEntry,
  getDisabledOutputFormat,
  inputLabelToOutputFormat,
  parseIcoEntries,
  pickFallbackOutputFormat,
} from '../utils/tools/imageConverter.ts';

const JPG1: FileInfo[] = [{ name: 'photo.jpg', type: 'image/jpeg', size: 120_000 }];
const PNG1: FileInfo[] = [{ name: 'logo.png', type: 'image/png', size: 80_000 }];
const WEBP1: FileInfo[] = [{ name: 'banner.webp', type: 'image/webp', size: 60_000 }];
const AVIF1: FileInfo[] = [{ name: 'pic.avif', type: 'image/avif', size: 50_000 }];
const SVG1: FileInfo[] = [{ name: 'mark.svg', type: 'image/svg+xml', size: 4_000 }];
const GIF1: FileInfo[] = [{ name: 'anim.gif', type: 'image/gif', size: 90_000 }];
const BMP1: FileInfo[] = [{ name: 'scan.bmp', type: 'image/bmp', size: 200_000 }];
const ICO1: FileInfo[] = [{ name: 'favicon.ico', type: 'image/x-icon', size: 12_000 }];
const HEIC1: FileInfo[] = [{ name: 'iphone.heic', type: 'image/heic', size: 300_000 }];
const TIFF1: FileInfo[] = [{ name: 'raw.tiff', type: 'image/tiff', size: 500_000 }];
const PDF1: FileInfo[] = [{ name: 'doc.pdf', type: 'application/pdf', size: 400_000, pages: 4 }];
const NONE: FileInfo[] = [];

const toolOf = (o: any) => o.result.plan?.tool ?? null;
const argsOf = (o: any) => o.result.plan?.args ?? {};

function chain(files: FileInfo[], turns: string[]) {
  let st = createChatState();
  let last: any;
  for (const m of turns) {
    last = resolveLocal(m, files, st);
    st = commitTurn(st, m, last.result, last.status, 'local');
  }
  return last;
}

/* ---------- 1. Registry & Gemini declarations ---------- */
test('registry: image_converter registered with defaults, metadata, and Gemini prompt', () => {
  const def = getTool('image_converter');
  assert.ok(def, 'image_converter should be registered');
  assert.equal(def!.category, 'image');
  assert.equal(def!.route, '/tools/image/image-converter');
  assert.equal(def!.hideSeoSections, true);
  assert.deepEqual(defaultArgs(def!), {
    format: 'png',
    quality: 'high',
    bg: 'white',
    icoSize: 'multi',
  });

  const decl = geminiToolDeclarations().find((d: any) => d.name === 'image_converter');
  assert.ok(decl, 'image_converter missing from geminiToolDeclarations');
  assert.deepEqual(decl.parameters.properties.format.enum, ['jpeg', 'png', 'webp', 'avif', 'ico']);

  const prompt = buildSystemInstruction();
  assert.match(prompt, /image_converter/);
});

/* ---------- 2. Pure-JS ICO codec ---------- */
test('ICO codec: encodePngsToIco -> parseIcoEntries -> extractBestIcoEntry round-trip', () => {
  const fakePng = (tag: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, tag, tag + 1, tag + 2]);
  const buf = encodePngsToIco([
    { width: 16, height: 16, png: fakePng(1) },
    { width: 32, height: 32, png: fakePng(2) },
    { width: 256, height: 256, png: fakePng(3) },
  ]);

  // 256px must be stored as byte 0 in ICONDIRENTRY
  assert.equal(buf[6 + 2 * 16], 0);
  assert.equal(buf[6 + 2 * 16 + 1], 0);

  const entries = parseIcoEntries(buf);
  assert.equal(entries.length, 3);
  assert.deepEqual(entries.map(e => e.width), [16, 32, 256]);
  assert.ok(entries.every(e => e.isPng));

  const best = extractBestIcoEntry(buf);
  assert.equal(best.entry.width, 256);
  assert.equal(best.entry.height, 256);
  assert.deepEqual(best.payload, fakePng(3));
});

test('ICO codec: rejects empty/corrupt buffers', () => {
  assert.throws(() => encodePngsToIco([]));
  assert.throws(() => parseIcoEntries(new Uint8Array([1, 2, 3])));
  assert.throws(() => parseIcoEntries(new Uint8Array([0, 0, 9, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])));
});

/* ---------- 3. Local routing for all browser-native format pairs ---------- */
test('Image Converter: all supported browser-native pairs resolve locally', () => {
  const cases: [FileInfo[], string, string][] = [
    [JPG1, 'jpg to png', 'png'],
    [PNG1, 'png to jpg', 'jpeg'],
    [JPG1, 'jpg to webp', 'webp'],
    [PNG1, 'png to webp', 'webp'],
    [WEBP1, 'webp to jpg', 'jpeg'],
    [WEBP1, 'webp to png', 'png'],
    [JPG1, 'jpg to avif', 'avif'],
    [PNG1, 'png to avif', 'avif'],
    [AVIF1, 'avif to jpg', 'jpeg'],
    [AVIF1, 'avif to png', 'png'],
    [SVG1, 'svg to png', 'png'],
    [SVG1, 'svg to jpg', 'jpeg'],
    [GIF1, 'gif to png', 'png'],
    [GIF1, 'gif to jpg', 'jpeg'],
    [BMP1, 'bmp to png', 'png'],
    [BMP1, 'bmp to jpg', 'jpeg'],
    [ICO1, 'ico to png', 'png'],
    [PNG1, 'png to ico', 'ico'],
  ];

  for (const [files, msg, format] of cases) {
    const o = resolveLocal(msg, files, createChatState());
    assert.equal(o.status, 'RESOLVED', `${msg} -> ${o.reason} ${JSON.stringify(o.result)}`);
    assert.equal(toolOf(o), 'image_converter', msg);
    assert.equal(argsOf(o).format, format, `${msg} format`);
  }
});

/* ---------- 4. Hinglish, typos, settings, and follow-ups ---------- */
test('Image Converter: Hinglish, typos, settings, and multi-turn follow-ups', () => {
  const a = (files: FileInfo[], msg: string) => {
    const o = resolveLocal(msg, files, createChatState());
    assert.equal(o.status, 'RESOLVED', `${msg} -> ${o.reason}`);
    assert.equal(toolOf(o), 'image_converter', msg);
    return argsOf(o);
  };

  assert.equal(a(JPG1, 'webp me convert karo').format, 'webp');
  assert.equal(a(PNG1, 'favicon bana do').format, 'ico');
  assert.equal(a(JPG1, 'avif me chahiye').format, 'avif');
  assert.equal(a(PNG1, 'png ko jpg me low quality black bg').quality, 'low');
  assert.equal(a(PNG1, 'png ko jpg me black bg').bg, 'black');
  assert.equal(a(PNG1, 'png to ico 64px').icoSize, '64');
  assert.equal(a(JPG1, 'convert to webp medium quality').quality, 'medium');

  let o = chain(JPG1, ['jpg to png', 'webp me']);
  assert.equal(toolOf(o), 'image_converter');
  assert.equal(argsOf(o).format, 'webp');

  o = chain(PNG1, ['png to ico', '64']);
  assert.equal(toolOf(o), 'image_converter');
  assert.equal(argsOf(o).format, 'ico');
  assert.equal(argsOf(o).icoSize, '64');
});

/* ---------- 5. HEIC/TIFF rejection, missing file, wrong file ---------- */
test('Image Converter: rejects HEIC/TIFF and handles missing/wrong files cleanly', () => {
  for (const [files, msg] of [
    [HEIC1, 'heic to jpg'],
    [TIFF1, 'tiff to png'],
    [JPG1, 'convert heic to jpg'],
  ] as [FileInfo[], string][]) {
    const o = resolveLocal(msg, files, createChatState());
    assert.equal(o.status, 'NEEDS_CLARIFICATION', msg);
    assert.match(String((o.result as any).message || ''), /HEIC|TIFF/i, msg);
  }

  const missing = resolveLocal('jpg to webp', NONE, createChatState());
  assert.equal(missing.status, 'NEEDS_CLARIFICATION');
  assert.equal((missing.result as any).message, getTool('image_converter')!.messages.needInput);

  const wrong = resolveLocal('webp me convert karo', PDF1, createChatState());
  assert.equal(wrong.status, 'NEEDS_CLARIFICATION');
});

/* ---------- 6. Non-regression boundaries ---------- */
test('regressions: PDF tools and Edit Image keep priority over Image Converter', () => {
  assert.equal(toolOf(resolveLocal('pdf to jpg', PDF1, createChatState())), 'pdf_to_image');
  assert.equal(toolOf(resolveLocal('photo to pdf', JPG1, createChatState())), 'images_to_pdf');
  assert.equal(toolOf(resolveLocal('bg hatao', JPG1, createChatState())), 'edit_image');
  assert.equal(toolOf(resolveLocal('bg hatao png me do', JPG1, createChatState())), 'edit_image');
});

/* ---------- 7. Output dropdown disabling & fallback helpers ---------- */
test('dropdown helpers: disables single uploaded output format and keeps all enabled for mixed/input-only batches', () => {
  assert.deepEqual(OUTPUT_FORMATS, ['jpeg', 'png', 'webp', 'avif', 'ico']);

  // Single output-format uploads disable that format
  assert.equal(getDisabledOutputFormat(JPG1), 'jpeg');
  assert.equal(getDisabledOutputFormat(PNG1), 'png');
  assert.equal(getDisabledOutputFormat(WEBP1), 'webp');
  assert.equal(getDisabledOutputFormat(AVIF1), 'avif');
  assert.equal(getDisabledOutputFormat(ICO1), 'ico');

  // Multiple files of the exact same format still disable that format
  assert.equal(getDisabledOutputFormat([
    { name: 'a.jpg', type: 'image/jpeg' },
    { name: 'b.jpeg', type: 'image/jpeg' },
  ]), 'jpeg');

  // Mixed batches keep all enabled
  assert.equal(getDisabledOutputFormat([...JPG1, ...PNG1]), null);
  assert.equal(getDisabledOutputFormat([...WEBP1, ...ICO1]), null);

  // Empty and input-only formats (SVG, GIF, BMP) keep all enabled
  assert.equal(getDisabledOutputFormat([]), null);
  assert.equal(getDisabledOutputFormat(SVG1), null);
  assert.equal(getDisabledOutputFormat(GIF1), null);
  assert.equal(getDisabledOutputFormat(BMP1), null);

  // Mapping helper
  assert.equal(inputLabelToOutputFormat('JPG'), 'jpeg');
  assert.equal(inputLabelToOutputFormat('PNG'), 'png');
  assert.equal(inputLabelToOutputFormat('WebP'), 'webp');
  assert.equal(inputLabelToOutputFormat('AVIF'), 'avif');
  assert.equal(inputLabelToOutputFormat('ICO'), 'ico');
  assert.equal(inputLabelToOutputFormat('SVG'), null);
  assert.equal(inputLabelToOutputFormat('GIF'), null);
  assert.equal(inputLabelToOutputFormat('BMP'), null);

  // Fallback helper never returns disabledFormat or unavailable AVIF
  assert.equal(pickFallbackOutputFormat('jpeg', true), 'png');
  assert.equal(pickFallbackOutputFormat('png', true), 'jpeg');
  assert.equal(pickFallbackOutputFormat('avif', false), 'jpeg');
  assert.equal(pickFallbackOutputFormat(null, true), 'jpeg');
});
