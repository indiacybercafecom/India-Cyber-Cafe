/** PDF to Word / Excel / PPT / Text: chat phrases (no AI) and the file writers. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commitTurn, createChatState, resolveLocal, getTool, defaultArgs, type FileInfo } from './toolsPlanCore.ts';
import { buildDocx, buildPptx, buildXlsx, itemsToRows, zip } from '../utils/officeWriter.ts';

const P = (n: number): FileInfo[] => Array.from({ length: n }, (_, i) => ({ name: `doc${i + 1}.pdf`, type: 'application/pdf', size: 10, pages: 10 }));
const IMG: FileInfo[] = [{ name: 'a.jpg', type: 'image/jpeg', size: 1 }];
const run = (files: FileInfo[], turns: string[]) => { let st = createChatState(); let o: any; for (const m of turns) { o = resolveLocal(m, files, st); st = commitTurn(st, m, o.result, o.status, 'local'); } return o; };

test('registry: pdf_to_office defaults', () => {
  assert.deepEqual(defaultArgs(getTool('pdf_to_office')!), { target: 'docx', pages: 'all', fileIndex: 0 });
});

test('chat: Word / Excel / PPT / Text phrases resolve locally', () => {
  const cases: [FileInfo[], string[], string | null, Record<string, string>][] = [
    [P(1), ['pdf to word'], 'pdf_to_office', { target: 'docx' }], [P(1), ['pdf ko word me convert karo'], 'pdf_to_office', { target: 'docx' }],
    [P(1), ['word file chahiye'], 'pdf_to_office', { target: 'docx' }], [P(1), ['excel me chahiye'], 'pdf_to_office', { target: 'xlsx' }],
    [P(1), ['pdf ko exel bana do'], 'pdf_to_office', { target: 'xlsx' }], [P(1), ['table excel me nikalo'], 'pdf_to_office', { target: 'xlsx' }],
    [P(1), ['ppt bana do'], 'pdf_to_office', { target: 'pptx' }], [P(1), ['powerpoint me convert'], 'pdf_to_office', { target: 'pptx' }],
    [P(1), ['pdf to docx'], 'pdf_to_office', { target: 'docx' }], [P(1), ['text nikalo'], 'pdf_to_office', { target: 'txt' }],
    [P(1), ['page 2 se 4 word me'], 'pdf_to_office', { target: 'docx', pages: '2-4' }], [P(1), ['word me', 'nahi excel me'], 'pdf_to_office', { target: 'xlsx' }],
    [P(1), ['word me', 'sirf page 3'], 'pdf_to_office', { pages: '3' }], [P(1), ['word me', 'png me'], 'pdf_to_image', { format: 'png' }],
    [P(1), ['pdf ko jpg'], 'pdf_to_image', {}], [P(1), ['page 2'], 'pdf_to_image', {}], [P(2), ['merge'], 'merge_pdf', {}], [P(1), ['split'], 'split_pdf', {}],
    [IMG, ['word me convert karo'], null, {}], [P(1), ['word to pdf'], null, {}],
  ];
  for (const [files, turns, tool, want] of cases) {
    const o = run(files, turns); const label = turns.join(' | ');
    assert.notEqual(o.status, 'UNRESOLVED', label);
    assert.equal(o.result.plan?.tool ?? null, tool, `${label} -> ${o.reason}`);
    for (const [k, v] of Object.entries(want)) assert.equal(String(o.result.plan?.args?.[k]), v, `${label}: ${k}`);
  }
  assert.equal(run(P(1), ['word to pdf']).reason, 'office_to_pdf');
});

const text = (b: Uint8Array) => new TextDecoder().decode(b);
test('writers: valid zip with the right parts, escaped text, numbers as numbers', () => {
  const z = zip([{ name: 'a.txt', data: 'hi' }]);
  assert.equal(z[0], 0x50); assert.equal(z[1], 0x4b);
  const d = text(buildDocx([['Hello <World> & Co', 'दूसरी लाइन'], ['Page 2']]));
  assert.match(d, /word\/document\.xml/); assert.match(d, /Hello &lt;World&gt; &amp; Co/); assert.match(d, /w:br w:type="page"/);
  const x = text(buildXlsx([{ name: 'Page 1', rows: [['Name', 'Age'], ['Ram', '25']] }]));
  assert.match(x, /<c r="B2"><v>25<\/v><\/c>/); assert.match(x, /inlineStr"><is><t xml:space="preserve">Ram/);
  const p = text(buildPptx([{ jpeg: new Uint8Array([255, 216, 255, 217]), w: 100, h: 140 }]));
  assert.match(p, /ppt\/slides\/slide1\.xml/); assert.match(p, /ppt\/media\/image1\.jpeg/);
});

test('itemsToRows: lines by y, cells by x gap', () => {
  assert.deepEqual(itemsToRows([{ str: 'Name', x: 10, y: 700, w: 30 }, { str: 'Age', x: 200, y: 700, w: 20 }, { str: 'Ram', x: 10, y: 680, w: 25 }, { str: '25', x: 200, y: 681, w: 12 }]), [['Name', 'Age'], ['Ram', '25']]);
  assert.deepEqual(itemsToRows([{ str: 'Hello', x: 10, y: 500, w: 25 }, { str: 'world', x: 37, y: 500, w: 25 }]), [['Hello world']]);
});

/* ---------- Compress PDF chat integration review (2027-01-01) ---------- */
test('Compress PDF: chat phrases, follow-ups and page mix-ups', () => {
  const C = [{ name: 'doc.pdf', type: 'application/pdf', size: 2400000, pages: 10 }];
  const cases: [string[], string | null, Record<string, string>][] = [
    [['compress pdf'], 'compress_pdf', { level: 'medium' }], [['pdf ka size kam karo'], 'compress_pdf', {}], [['isko chhota kar do'], 'compress_pdf', {}],
    [['pdf 200 kb me chahiye'], 'compress_pdf', { level: 'high' }], [['पीडीएफ छोटी करो'], 'compress_pdf', {}], [['zyada compress karo'], 'compress_pdf', { level: 'high' }],
    [['compress', 'aur zyada'], 'compress_pdf', { level: 'high' }], [['compress high', 'thoda kam'], 'compress_pdf', { level: 'low' }],
    [['compress karo', 'png me'], 'pdf_to_image', {}], [['pdf ko jpg', 'nahi compress karo'], 'compress_pdf', {}], [['quality kam karo'], 'pdf_to_image', { quality: 'normal' }],
    [['1 mb se kam'], 'compress_pdf', { level: 'medium' }], [['100kb tak'], 'compress_pdf', { level: 'high' }], [['compress', 'reset'], 'compress_pdf', { level: 'medium' }],
    [['chhota page 2'], null, {}], [['compress', 'page 2'], null, {}], [['size kam karo word me'], 'pdf_to_office', {}],
  ];
  for (const [turns, tool, want] of cases) {
    const o = run(C, turns); const label = turns.join(' | ');
    assert.notEqual(o.status, 'UNRESOLVED', label);
    assert.equal(o.result.plan?.tool ?? null, tool, `${label} -> ${o.reason}`);
    for (const [k, v] of Object.entries(want)) assert.equal(String(o.result.plan?.args?.[k]), v, `${label}: ${k}`);
  }
  assert.equal(run(C, ['chhota page 2']).reason, 'compress_no_pages');
});
