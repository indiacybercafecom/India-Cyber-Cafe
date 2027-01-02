/**
 * Merge PDF + Split PDF: local engine (chat) and the real pdf-lib handlers.
 * Every known phrase must be understood WITHOUT the AI.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import {
  commitTurn, createChatState, resolveLocal, getTool, listTools, defaultArgs, geminiToolDeclarations, checkPlan, sanitizePlan,
  readGroups, groupsToPages, describePlan, type FileInfo,
} from './toolsPlanCore.ts';
import { mergePdfs, splitPdf, pdfPageTotal } from '../utils/pdfMergeSplit.ts';

const P = (n: number, pages = 10): FileInfo[] => Array.from({ length: n }, (_, i) => ({ name: `doc${i + 1}.pdf`, type: 'application/pdf', size: 10, pages }));
const IMG2: FileInfo[] = [1, 2].map(i => ({ name: `p${i}.jpg`, type: 'image/jpeg', size: 1 }));
type Case = [FileInfo[], string[], string | null, Record<string, string>];

function run(files: FileInfo[], turns: string[]) {
  let st = createChatState(); let o: any;
  for (const m of turns) { o = resolveLocal(m, files, st); st = commitTurn(st, m, o.result, o.status, 'local'); }
  return o;
}
function check(cases: Case[]) {
  for (const [files, turns, tool, want] of cases) {
    const o = run(files, turns);
    const label = turns.join(' | ');
    assert.notEqual(o.status, 'UNRESOLVED', `${label} must not need the AI`);
    assert.equal(o.result.plan?.tool ?? null, tool, `${label} -> ${o.reason} ${o.result.message || ''}`);
    for (const [k, v] of Object.entries(want)) assert.equal(String(o.result.plan?.args?.[k]), v, `${label}: ${k}`);
  }
}

/* ---------- registry ---------- */
test('registry: merge_pdf and split_pdf are registered with defaults and Gemini declarations', () => {
  assert.ok(getTool('merge_pdf') && getTool('split_pdf'));
  assert.deepEqual(listTools().map(t => t.id), ['pdf_to_image', 'images_to_pdf', 'merge_pdf', 'split_pdf', 'compress_pdf', 'pdf_to_office', 'protect_pdf', 'unlock_pdf', 'edit_pdf', 'edit_image', 'image_converter']);
  assert.deepEqual(defaultArgs(getTool('merge_pdf')!), { order: 'as_uploaded', sequence: '' });
  assert.deepEqual(defaultArgs(getTool('split_pdf')!), { mode: 'each', pages: 'all', groups: '', fileIndex: 0 });
  assert.deepEqual(defaultArgs(getTool('pdf_to_image')!), { format: 'jpeg', quality: 'high', pages: 'all', fileIndex: 0 });
  const names = geminiToolDeclarations().map((t: any) => t.name);
  for (const n of ['pdf_to_image', 'images_to_pdf', 'merge_pdf', 'split_pdf', 'compress_pdf', 'reply']) assert.ok(names.includes(n), n);
  assert.deepEqual(describePlan({ tool: 'split_pdf', args: { mode: 'groups', pages: 'all', groups: '1-3;4-6', fileIndex: 0 } } as any), ['Split PDF', 'Page groups', 'Parts 1-3 | 4-6']);
});

/* ---------- Merge PDF in chat ---------- */
test('Merge PDF: phrases, order and custom sequence', () => {
  check([
    [P(2), ['merge karo'], 'merge_pdf', {}], [P(3), ['pdf jodo'], 'merge_pdf', {}], [P(2), ['combine these pdfs'], 'merge_pdf', {}],
    [P(2), ['dono pdf ek pdf me kar do'], 'merge_pdf', {}], [P(2), ['merge pdf'], 'merge_pdf', {}], [P(2), ['pdf milao'], 'merge_pdf', {}],
    [P(2), ['join these files'], 'merge_pdf', {}], [P(2), ['मर्ज करो'], null, {}],
    [P(3), ['merge pdf', 'pdf 3 ko pehle'], 'merge_pdf', { sequence: '3,1,2' }], [P(3), ['merge', 'ulta order'], 'merge_pdf', { order: 'reverse', sequence: '' }],
    [P(3), ['pdf milao naam se'], 'merge_pdf', { order: 'by_name' }], [P(3), ['merge karo', 'dusri pdf last me'], 'merge_pdf', { sequence: '1,3,2' }],
    [P(3), ['merge', 'order 2 3 1'], 'merge_pdf', { sequence: '2,3,1' }], [P(3), ['merge', '1 aur 3 swap karo'], 'merge_pdf', { sequence: '3,2,1' }],
    [P(3), ['merge', 'pdf 3 ko pehle', 'same order'], 'merge_pdf', { sequence: '' }],
  ].filter(c => c[2] !== null) as Case[]);
});
test('Merge PDF: needs 2+ PDFs, never auto-picked with one PDF, photos keep Images to PDF', () => {
  assert.equal(run(P(1), ['merge karo']).reason, 'need_more_files');
  check([
    [P(1), ['pdf ko jpg me'], 'pdf_to_image', {}], [P(1), ['convert to 3 images'], 'pdf_to_image', {}], [P(1), ['png me'], 'pdf_to_image', { format: 'png' }],
    [IMG2, ['merge karo'], 'images_to_pdf', {}], [IMG2, ['combine karo'], 'images_to_pdf', {}], [IMG2, ['pdf bana do'], 'images_to_pdf', {}],
  ]);
  assert.equal(run(P(2), ['pdf ko jpg me']).reason, 'which_file');
  const bad = checkPlan({ tool: 'merge_pdf', args: { order: 'as_uploaded' } } as any, P(1));
  assert.equal(bad.kind, 'reply');
});
test('Merge PDF: sanitize rejects bad sequences', () => {
  assert.equal((sanitizePlan({ tool: 'merge_pdf', args: { sequence: '3,1,2' } }, P(3)) as any).args.sequence, '3,1,2');
  assert.equal((sanitizePlan({ tool: 'merge_pdf', args: { sequence: '4,1' } }, P(3)) as any).args.sequence, '');
  assert.equal((sanitizePlan({ tool: 'merge_pdf', args: { sequence: '1,1,2' } }, P(3)) as any).args.sequence, '');
  assert.equal((sanitizePlan({ tool: 'merge_pdf', args: { sequence: '1,2,3' } }, P(3)) as any).args.sequence, '');
  assert.equal((sanitizePlan({ tool: 'merge_pdf', args: { sequence: '<script>' } }, P(3)) as any).args.sequence, '');
});

/* ---------- Split PDF in chat ---------- */
test('Split PDF: every page / selected pages / groups', () => {
  check([
    [P(1), ['split pdf'], 'split_pdf', { mode: 'each' }], [P(1), ['pdf split karo'], 'split_pdf', { mode: 'each' }], [P(1), ['har page ki alag pdf'], 'split_pdf', { mode: 'each' }],
    [P(1), ['pdf ke sab page alag alag kar do'], 'split_pdf', { mode: 'each' }], [P(1), ['separate every page'], 'split_pdf', { mode: 'each' }],
    [P(1), ['page 2 se 5 ki pdf'], 'split_pdf', { mode: 'extract', pages: '2-5' }], [P(1), ['page 3 ki alag pdf bana do'], 'split_pdf', { mode: 'extract', pages: '3' }],
    [P(1), ['extract pages 2-4 as pdf'], 'split_pdf', { mode: 'extract', pages: '2-4' }], [P(1), ['pdf se page 1 aur 3 nikalo'], 'split_pdf', { mode: 'extract', pages: '1,3' }],
    [P(1), ['1-3 aur 4-6 alag pdf'], 'split_pdf', { mode: 'groups', groups: '1-3;4-6' }], [P(1), ['split into 1-5 and 6-10'], 'split_pdf', { mode: 'groups', groups: '1-5;6-10' }],
    [P(1), ['har 2 page ki alag pdf'], 'split_pdf', { mode: 'groups', groups: '1-2;3-4;5-6;7-8;9-10' }], [P(1), ['split every 3 pages'], 'split_pdf', { mode: 'groups', groups: '1-3;4-6;7-9;10' }],
    [P(1), ['pdf ko 2 parts me tod do'], 'split_pdf', { mode: 'groups', groups: '1-5;6-10' }],
    [P(1), ['split', 'sirf page 2 se 3'], 'split_pdf', { mode: 'extract', pages: '2-3' }], [P(1), ['page 2 se 5 ki pdf', 'har page alag'], 'split_pdf', { mode: 'each' }],
    [P(1), ['split karo', 'page 4 bhi'], 'split_pdf', {}], [P(2), ['file 2 split karo'], 'split_pdf', { fileIndex: '1' }],
    [P(1), ['page 2 se 4'], 'pdf_to_image', { pages: '2-4' }], [P(1), ['page 2 png'], 'pdf_to_image', { pages: '2', format: 'png' }],
    [P(1), ['extract pages 2 as images'], 'pdf_to_image', {}],
  ]);
  assert.equal(run(P(2), ['split karo']).reason, 'which_file');
  assert.equal(run(IMG2, ['split karo']).reason, 'wrong_file_for_tool');
});
test('Split PDF: groups reader and page groups', () => {
  assert.equal(readGroups('har 4 page', 10), '1-4;5-8;9-10');
  assert.equal(readGroups('3 parts', 9), '1-3;4-6;7-9');
  assert.equal(readGroups('split 1-3 and 4-20', 10), '1-3;4-10');
  assert.equal(readGroups('page 2 chahiye', 10), undefined);
  assert.deepEqual(groupsToPages('1-3;5;7-8', 10), [[1, 2, 3], [5], [7, 8]]);
  assert.deepEqual(groupsToPages('', 10), []);
});

/* ---------- real handlers (pdf-lib) ---------- */
async function makePdf(name: string, pages: number, w = 200): Promise<File> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([w + i, 300]);
  return new File([await doc.save() as BlobPart], name, { type: 'application/pdf' });
}
const widths = async (b: Blob) => (await PDFDocument.load(await b.arrayBuffer())).getPages().map(p => Math.round(p.getWidth()));

test('mergePdfs joins in the given order', async () => {
  const a = await makePdf('a.pdf', 2, 100), b = await makePdf('b.pdf', 3, 500);
  const out = await mergePdfs([b, a]);
  assert.equal(out.pages, 5);
  assert.deepEqual(await widths(out.blob), [500, 501, 502, 100, 101]);
  await assert.rejects(mergePdfs([a]), /2 or more/);
  await assert.rejects(mergePdfs([a, new File([new Uint8Array([1, 2, 3])], 'bad.pdf', { type: 'application/pdf' })]), /could not be opened/);
});
test('splitPdf: each page, extract, groups, out of range', async () => {
  const f = await makePdf('notes.pdf', 6, 100);
  assert.equal(await pdfPageTotal(f), 6);
  const each = await splitPdf(f, [1, 2, 3, 4, 5, 6].map(p => [p]));
  assert.equal(each.length, 6);
  assert.deepEqual(each.map(p => p.name), [1, 2, 3, 4, 5, 6].map(p => `notes-page-${p}.pdf`));
  const ex = await splitPdf(f, [[2, 3, 4]]);
  assert.equal(ex[0].pages, 3); assert.equal(ex[0].name, 'notes-pages-2-4.pdf');
  assert.deepEqual(await widths(ex[0].blob), [101, 102, 103]);
  const gr = await splitPdf(f, groupsToPages('1-2;5-9', 6));
  assert.deepEqual(gr.map(p => p.pages), [2, 2]);
  await assert.rejects(splitPdf(f, [[9, 10]]), /only 6 pages/);
});
