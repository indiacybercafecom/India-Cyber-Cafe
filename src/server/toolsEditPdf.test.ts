/**
 * Edit PDF tests: rotation-aware geometry, page numbers, and a real pdf-lib
 * export (page order, rotation, blank pages, duplicates, vector objects,
 * page numbers, metadata). Canvas-based objects (text/draw/watermark) are
 * covered in the browser.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, degrees } from 'pdf-lib';
import {
  DEFAULT_OPTIONS, anchorForCentre, displaySize, displayToPdf, fitStrokes, formatPageNumber, normRot, numberAnchor,
  pageNumberFor, placeBox, reorderPages, totalRot, type EditOptions, type PageItem,
} from '../utils/tools/editPdfModel';
import { buildEditedPdf } from '../utils/tools/editPdf';

const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('geometry: displayToPdf maps corners for every rotation', () => {
  const W = 600, H = 800;
  // display top-left corner
  assert.deepEqual(displayToPdf(0, 0, W, H, 0), { x: 0, y: 800 });
  assert.deepEqual(displayToPdf(0, 0, W, H, 90), { x: 0, y: 0 });
  assert.deepEqual(displayToPdf(0, 0, W, H, 180), { x: 600, y: 0 });
  assert.deepEqual(displayToPdf(0, 0, W, H, 270), { x: 600, y: 800 });
  // display bottom-right corner is the opposite corner
  assert.deepEqual(displayToPdf(1, 1, W, H, 0), { x: 600, y: 0 });
  assert.deepEqual(displayToPdf(1, 1, W, H, 90), { x: 600, y: 800 });
  assert.deepEqual(displayToPdf(1, 1, W, H, 180), { x: 0, y: 800 });
  assert.deepEqual(displayToPdf(1, 1, W, H, 270), { x: 0, y: 0 });
  // crop offsets
  assert.deepEqual(displayToPdf(0, 1, W, H, 0, 10, 20), { x: 10, y: 20 });
});

test('geometry: placeBox covers the same area after rotation', () => {
  const box = { x: 0.1, y: 0.2, w: 0.3, h: 0.1 };
  for (const r of [0, 90, 180, 270] as const) {
    const W = 600, H = 800;
    const p = placeBox(box, { W, H, r });
    const dW = r % 180 ? H : W; const dH = r % 180 ? W : H;
    close(p.width, box.w * dW); close(p.height, box.h * dH);
    assert.equal(p.rotate, r);
    // the far corner (anchor + rotated width/height) equals display top-right mapped
    const t = (r * Math.PI) / 180;
    const fx = p.x + p.width * Math.cos(t) - p.height * Math.sin(t);
    const fy = p.y + p.width * Math.sin(t) + p.height * Math.cos(t);
    const expect = displayToPdf(box.x + box.w, box.y, W, H, r);
    close(fx, expect.x, 1e-6); close(fy, expect.y, 1e-6);
  }
});

test('geometry: anchorForCentre puts the item centre on the point', () => {
  for (const th of [0, 45, 90, 135, -45, 270]) {
    const a = anchorForCentre(300, 400, 200, 50, th);
    const t = (th * Math.PI) / 180;
    const cx = a.x + 100 * Math.cos(t) - 25 * Math.sin(t);
    const cy = a.y + 100 * Math.sin(t) + 25 * Math.cos(t);
    close(cx, 300); close(cy, 400);
  }
});

test('rotation helpers', () => {
  assert.equal(normRot(-90), 270);
  assert.equal(normRot(450), 90);
  assert.equal(totalRot({ baseRotation: 90, rotation: 270 }), 0);
  assert.deepEqual(displaySize({ w: 100, h: 200, baseRotation: 90, rotation: 0 }), { w: 200, h: 100 });
  assert.deepEqual(displaySize({ w: 100, h: 200, baseRotation: 90, rotation: 90 }), { w: 100, h: 200 });
});

test('page numbers: formats, start, skip cover', () => {
  assert.equal(formatPageNumber('n', 3, 9), '3');
  assert.equal(formatPageNumber('page_n', 3, 9), 'Page 3');
  assert.equal(formatPageNumber('n_of_total', 3, 9), '3 / 9');
  assert.equal(formatPageNumber('page_n_of_total', 3, 9), 'Page 3 of 9');
  assert.equal(formatPageNumber('dash', 3, 9), '- 3 -');
  const o = { ...DEFAULT_OPTIONS.numbers, enabled: true };
  assert.deepEqual(pageNumberFor(o, 0, 5), { n: 1, total: 5 });
  assert.deepEqual(pageNumberFor({ ...o, start: 10 }, 2, 5), { n: 12, total: 14 });
  assert.equal(pageNumberFor({ ...o, skipFirst: true }, 0, 5), null);
  assert.deepEqual(pageNumberFor({ ...o, skipFirst: true }, 1, 5), { n: 1, total: 4 });
  assert.equal(pageNumberFor({ ...o, enabled: false }, 1, 5), null);
  const bc = numberAnchor('bc', 20, 10, 600, 800, 24);
  close(bc.u, 290 / 600); close(bc.v, 776 / 800);
  const tr = numberAnchor('tr', 20, 10, 600, 800, 24);
  close(tr.u, 556 / 600); close(tr.v, 34 / 800);
});

test('fitStrokes normalises points into their bounding box', () => {
  const f = fitStrokes([[0.2, 0.2, 0.4, 0.6]], 0);
  close(f.x, 0.2); close(f.y, 0.2); close(f.w, 0.2); close(f.h, 0.4);
  assert.deepEqual(f.strokes[0].map(v => Math.round(v * 1000) / 1000), [0, 0, 1, 1]);
});

test('reorderPages moves one item', () => {
  assert.deepEqual(reorderPages([1, 2, 3, 4], 0, 2), [2, 3, 1, 4]);
  assert.deepEqual(reorderPages([1, 2, 3, 4], 3, 0), [4, 1, 2, 3]);
  assert.deepEqual(reorderPages([1, 2, 3], 1, 1), [1, 2, 3]);
});

async function samplePdf(n: number, rotateFirst = 0): Promise<ArrayBuffer> {
  const d = await PDFDocument.create();
  for (let i = 0; i < n; i++) {
    const p = d.addPage([300 + i * 10, 400]);
    p.drawText(`P${i + 1}`, { x: 20, y: 350, size: 20 });
  }
  if (rotateFirst) d.getPage(0).setRotation(degrees(rotateFirst));
  const bytes = await d.save();
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

const item = (doc: number, index: number, w: number, extra: Partial<PageItem> = {}): PageItem =>
  ({ key: `k${doc}-${index}-${Math.random()}`, src: { kind: 'pdf', doc, index }, w, h: 400, baseRotation: 0, rotation: 0, objects: [], ...extra });

test('export: order, rotation, delete, duplicate, blank page, second PDF, metadata', async () => {
  const a = await samplePdf(3, 90);
  const b = await samplePdf(1);
  const pages: PageItem[] = [
    item(0, 2, 320, { rotation: 90 }),
    item(0, 0, 300, { baseRotation: 90, rotation: 90 }),
    item(0, 0, 300, { baseRotation: 90 }), // duplicate
    { key: 'blank', src: { kind: 'blank' }, w: 200, h: 100, baseRotation: 0, rotation: 0, objects: [] },
    item(1, 0, 300, { rotation: 270 }),
  ];
  const opts: EditOptions = { ...DEFAULT_OPTIONS, meta: { title: 'My Title', author: 'Sanjay', subject: '', keywords: 'a, b' } };
  let last = 0;
  const bytes = await buildEditedPdf([{ name: 'a.pdf', bytes: a }, { name: 'b.pdf', bytes: b }], pages, opts, d => { last = d; });
  assert.equal(last, 5);
  const out = await PDFDocument.load(bytes);
  assert.equal(out.getPageCount(), 5);
  const sizes = out.getPages().map(p => [Math.round(p.getWidth()), Math.round(p.getHeight()), p.getRotation().angle]);
  assert.deepEqual(sizes, [[320, 400, 90], [300, 400, 180], [300, 400, 90], [200, 100, 0], [300, 400, 270]]);
  assert.equal(out.getTitle(), 'My Title');
  assert.equal(out.getAuthor(), 'Sanjay');
});

test('export: vector objects + page numbers produce content on each page', async () => {
  const a = await samplePdf(2);
  const base = await PDFDocument.load(a);
  const baseLen = base.getPages().map(p => p.node.Contents()?.toString().length || 0);
  const pages: PageItem[] = [
    item(0, 0, 300, { objects: [
      { id: 'w', type: 'whiteout', x: 0.05, y: 0.05, w: 0.3, h: 0.1, color: '#FFFFFF' },
      { id: 'h', type: 'highlight', x: 0.1, y: 0.3, w: 0.5, h: 0.05, color: '#FDE047' },
      { id: 'r', type: 'rect', x: 0.2, y: 0.5, w: 0.3, h: 0.2, stroke: '#DC2626', width: 0.005 },
      { id: 'e', type: 'ellipse', x: 0.5, y: 0.5, w: 0.3, h: 0.2, stroke: '#000080', width: 0.005, fill: '#86EFAC' },
    ] }),
    item(0, 1, 310, { rotation: 90 }),
  ];
  const opts: EditOptions = { ...DEFAULT_OPTIONS, numbers: { ...DEFAULT_OPTIONS.numbers, enabled: true, format: 'page_n_of_total' } };
  const bytes = await buildEditedPdf([{ name: 'a.pdf', bytes: a }], pages, opts);
  assert.ok(bytes.length > a.byteLength, 'output should grow with edits');
  const out = await PDFDocument.load(bytes);
  assert.equal(out.getPageCount(), 2);
  assert.ok(baseLen.length === 2);
  const pdfjs: any = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), disableWorker: true, isEvalSupported: false }).promise;
  for (const n of [1, 2]) {
    const tc = await (await doc.getPage(n)).getTextContent();
    const text = tc.items.map((i: any) => i.str).join(' ');
    assert.match(text, new RegExp(`Page ${n} of 2`), `page ${n} number text`);
    assert.match(text, new RegExp(`P${n}`), `page ${n} original text kept`);
  }
});

test('export: empty page list and locked PDF give clear errors', async () => {
  await assert.rejects(() => buildEditedPdf([], [], DEFAULT_OPTIONS), /No pages left/);
  await assert.rejects(
    () => buildEditedPdf([{ name: 'x.pdf', bytes: new TextEncoder().encode('not a pdf').buffer as ArrayBuffer }], [item(0, 0, 300)], DEFAULT_OPTIONS),
    /could not be opened/,
  );
});

/* ---------------- chat engine (edit_pdf) ---------------- */
import { resolveLocal, createChatState, commitTurn, getTool, defaultArgs, describePlan } from './toolsPlanCore';
import { buildSystemInstruction } from './toolsIntentService';

const PDF10 = [{ name: 'a.pdf', type: 'application/pdf', size: 2_400_000, pages: 10 }];
const IMG3 = [1, 2, 3].map(i => ({ name: `p${i}.jpg`, type: 'image/jpeg', size: 100_000 }));
const plan = (t: string, files: any = PDF10) => { const r = (resolveLocal(t, files, null) as any).result; return r.kind === 'plan' ? r.plan : r; };

test('chat: edit_pdf registered with defaults and in the AI prompt', () => {
  const def = getTool('edit_pdf');
  assert.ok(def);
  assert.equal(def!.route, '/tools/pdf/edit-pdf');
  assert.deepEqual(defaultArgs(def!), { action: 'editor', angle: 'right', pages: 'all', fileIndex: 0 });
  const prompt = buildSystemInstruction();
  assert.match(prompt, /edit_pdf/);
  assert.doesNotMatch(prompt, /coming soon\)?[^\n]*\bedit\b/i);
});

test('chat: edit phrases (English, Hinglish, Hindi, typos)', () => {
  const cases: [string, string, string?, string?][] = [
    ['edit pdf', 'editor'], ['pdf edit karna hai', 'editor'], ['पीडीएफ एडिट करो', 'editor'], ['eidt pdf', 'editor'],
    ['pdf par sign karna hai', 'editor'], ['watermark lagao', 'editor'], ['text likhna hai pdf me', 'editor'],
    ['pdf rotate karo', 'rotate', 'right', 'all'], ['rotat pdf', 'rotate', 'right', 'all'], ['page 2 ghumao', 'rotate', 'right', '2'],
    ['page 2 left rotate', 'rotate', 'left', '2'], ['rotate 180', 'rotate', '180', 'all'], ['page 1 anticlockwise ghumao', 'rotate', 'left', '1'],
    ['page 3 delete karo', 'delete', undefined, '1-2,4-10'], ['delete page 3 and 5', 'delete', undefined, '1-2,4,6-10'],
    ['sirf page 2 rakho baaki delete', 'delete', undefined, '2'],
    ['page number lagao', 'numbers'], ['page numbers add karo', 'numbers'], ['पेज नंबर लगाओ', 'numbers'],
  ];
  for (const [t, action, angle, pages] of cases) {
    const p = plan(t);
    assert.equal(p.tool, 'edit_pdf', t);
    assert.equal(p.args.action, action, t);
    if (angle) assert.equal(p.args.angle, angle, t);
    if (pages) assert.equal(p.args.pages, pages, t);
  }
});

test('chat: old tools are not affected by edit words', () => {
  assert.equal(plan('page 5 hata do').tool, 'pdf_to_image');
  assert.equal(plan('page no. 7').tool, 'pdf_to_image');
  assert.equal(plan('pdf ko jpg me convert karo').tool, 'pdf_to_image');
  assert.equal(plan('quality kam karo').tool, 'pdf_to_image');
  assert.equal(plan('compress pdf').tool, 'compress_pdf');
  assert.equal(plan('split pdf').tool, 'split_pdf');
  assert.equal(plan('photos ki pdf bana do', IMG3).tool, 'images_to_pdf');
  const r = plan('rotate karo', IMG3);
  assert.equal(r.kind, 'reply');
});

test('chat: follow-ups keep and switch edit settings', () => {
  let st = createChatState();
  const steps: [string, any][] = [
    ['page 2 ghumao', { action: 'rotate', angle: 'right', pages: '2' }],
    ['left', { action: 'rotate', angle: 'left', pages: '2' }],
    ['page 4 bhi', { action: 'rotate', angle: 'left', pages: '2,4' }],
    ['page 3 delete karo', { action: 'delete', pages: '1-2,4-10' }],
    ['page number lagao', { action: 'numbers', pages: 'all' }],
  ];
  for (const [t, want] of steps) {
    const o = resolveLocal(t, PDF10, st) as any;
    st = commitTurn(st, t, o.result, o.status, 'local');
    assert.equal(o.result.kind, 'plan', t);
    for (const k of Object.keys(want)) assert.equal(o.result.plan.args[k], want[k], `${t}: ${k}`);
  }
});

test('chat: delete without pages asks which page; badges per action', () => {
  const r = plan('delete karo');
  assert.equal(r.kind, 'reply');
  assert.match(r.message, /Which page to delete/);
  assert.deepEqual(describePlan({ tool: 'edit_pdf', args: { action: 'rotate', angle: 'left', pages: '2', fileIndex: 0 } } as any), ['Edit PDF', 'Rotate', 'Left 90°', 'Pages 2']);
  assert.deepEqual(describePlan({ tool: 'edit_pdf', args: { action: 'numbers', angle: 'right', pages: 'all', fileIndex: 0 } } as any), ['Edit PDF', 'Add page numbers']);
});
