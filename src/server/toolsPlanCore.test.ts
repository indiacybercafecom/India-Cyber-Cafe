import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  guessIntent, validateAiAction, checkPlan, normalisePages, extractPageRequest, sanitizePlan, readCommand,
  type FileInfo, type ToolPlan, type IntentResult,
} from './toolsPlanCore.ts';

const PDF10: FileInfo[] = [{ name: 'notes.pdf', type: 'application/pdf', size: 1000, pages: 10 }];
const PDF5: FileInfo[] = [{ name: 'a.pdf', type: 'application/pdf', size: 1000, pages: 5 }];
const IMGS: FileInfo[] = [{ name: 'b.jpg', type: 'image/jpeg', size: 10 }, { name: 'a.png', type: 'image/png', size: 10 }];

function plan(r: IntentResult): ToolPlan {
  assert.equal(r.kind, 'plan', `expected a plan, got: ${JSON.stringify(r)}`);
  return (r as any).plan;
}
/** Run a multi-turn chat through the rule engine, returning the plan after each turn. */
function chat(files: FileInfo[], turns: string[]): ToolPlan[] {
  let prev: ToolPlan | null = null;
  return turns.map(t => { prev = plan(guessIntent(t, files, prev)); return prev; });
}
/** Same, but each turn goes through the AI validator with a given fake AI answer. */
function aiChat(files: FileInfo[], turns: [string, any][]): ToolPlan[] {
  let prev: ToolPlan | null = null;
  return turns.map(([t, ai]) => { prev = plan(validateAiAction(ai, t, files, prev)); return prev; });
}
const pages = (p: ToolPlan) => (p as any).args.pages;

test('page spec normalisation: dedupe, sort, merge ranges, fix reversed', () => {
  assert.equal(normalisePages('3,2,2,1'), '1-3');
  assert.equal(normalisePages('5-2'), '2-5');
  assert.equal(normalisePages('1-3,2-4,9'), '1-4,9');
  assert.equal(normalisePages('0,1'), '1');
  assert.equal(normalisePages('1-10', 10), 'all');
  assert.equal(normalisePages('8-12', 10), '8-10');
  assert.equal(normalisePages('garbage'), 'all');
});

test('explicit replace: "only page 7 and 8" replaces earlier pages', () => {
  const [a, b, c] = chat(PDF10, ['convert to png page 2 and 3', 'page 5 bhi', 'only page 7 and 8']);
  assert.equal(pages(a), '2-3');
  assert.equal(pages(b), '2-3,5');
  assert.equal(pages(c), '7-8');
  assert.equal((c as any).args.format, 'png', 'format kept across turns');
});

test('Hinglish follow-ups keep and merge settings', () => {
  const r = chat(PDF10, ['pdf ko photo bana do', 'png me do', 'sirf page 2 aur 5', '7 bhi', 'page 2 hatao', 'high quality']);
  assert.deepEqual(r.map(pages), ['all', 'all', '2,5', '2,5,7', '5,7', '5,7']);
  assert.equal((r[5] as any).args.format, 'png');
  assert.equal((r[5] as any).args.quality, 'high');
});

test('Hindi (Devanagari) commands', () => {
  const r = chat(PDF10, ['पीडीएफ को फोटो बनाओ', 'सिर्फ पेज ३ और ४', 'पेज ६ भी', 'पेज ३ हटाओ']);
  assert.deepEqual(r.map(pages), ['all', '3-4', '3-4,6', '4,6']);
});

test('ranges and remove-from-all', () => {
  assert.equal(pages(plan(guessIntent('page 2 se 5 jpg', PDF10, null))), '2-5');
  assert.equal(pages(plan(guessIntent('all pages except 3', PDF10, null))), '1-2,4-10');
  assert.equal(pages(plan(guessIntent('page 3 ko chhod ke sab', PDF10, null))), '1-2,4-10');
  assert.equal(pages(plan(guessIntent('last 3 pages', PDF10, null))), '8-10');
  assert.equal(pages(plan(guessIntent('page 1 and last page', PDF10, null))), '1,10');
  assert.equal(pages(plan(guessIntent('odd pages', PDF5, null))), '1,3,5');
  assert.equal(pages(plan(guessIntent('page 2 2 2 and 3', PDF10, null))), '2-3');
});

test('out-of-range pages are reported, not silently turned into "all"', () => {
  const r = guessIntent('only page 7 and 8', PDF5, null);
  assert.equal(r.kind, 'reply');
  const partial = guessIntent('page 4 and 9', PDF5, null);
  assert.equal(pages(plan(partial)), '4');
  assert.match((partial as any).note, /only 5 pages/);
  // editor typed an impossible page
  const bad = checkPlan({ tool: 'pdf_to_image', args: { format: 'jpeg', quality: 'high', pages: '9', fileIndex: 0 } }, PDF5);
  assert.equal(bad.kind, 'reply');
});

test('conflicting settings: negation and last mention win', () => {
  assert.equal((plan(guessIntent('png nahi jpg chahiye', PDF10, null)) as any).args.format, 'jpeg');
  assert.equal((plan(guessIntent('jpg chahiye, png nahi', PDF10, null)) as any).args.format, 'jpeg');
  assert.equal((plan(guessIntent('not png', PDF10, null)) as any).args.format, 'jpeg');
  // a format negation must not turn a page list into "remove"
  const p = plan(guessIntent('sirf page 2 aur 3, png nahi', PDF10, { tool: 'pdf_to_image', args: { format: 'png', quality: 'high', pages: '5', fileIndex: 0 } }));
  assert.equal(pages(p), '2-3');
  assert.equal((p as any).args.format, 'jpeg');
  // "full quality" is not "all pages"
  const q = plan(guessIntent('full quality', PDF10, { tool: 'pdf_to_image', args: { format: 'png', quality: 'normal', pages: '4', fileIndex: 0 } }));
  assert.equal(pages(q), '4');
  assert.equal((q as any).args.quality, 'high');
});

test('AI answers are validated: defaults echoed by AI never wipe previous settings', () => {
  const r = aiChat(PDF10, [
    ['page 2 and 3 png', { tool: 'pdf_to_image', args: { format: 'png', pages: '2,3' } }],
    // AI forgets and echoes defaults
    ['high quality me do', { tool: 'pdf_to_image', args: { format: 'jpeg', quality: 'high', pages: 'all' } }],
    // AI says add but invents page 9
    ['page 5 bhi', { tool: 'pdf_to_image', args: { pages: '2,3,5,9', pages_mode: 'replace' } }],
    ['only page 7 and 8', { tool: 'pdf_to_image', args: { pages: '7,8', pages_mode: 'add' } }],
  ]);
  assert.deepEqual(r.map(pages), ['2-3', '2-3', '2-3,5', '7-8']);
  assert.equal((r[3] as any).args.format, 'png');
});

test('AI tool/file mismatch and bad output', () => {
  assert.equal(validateAiAction({ tool: 'pdf_to_image', args: {} }, 'convert', IMGS, null).kind, 'reply');
  assert.equal(validateAiAction({ tool: 'images_to_pdf', args: {} }, 'convert', PDF10, null).kind, 'reply');
  // empty reply from AI -> rules
  assert.equal(validateAiAction({ tool: 'reply', args: { message: '' } }, 'png me', PDF10, null).kind, 'plan');
  // garbage args
  const p = plan(validateAiAction({ tool: 'pdf_to_image', args: { format: 'gif', quality: 99, pages: 'abc', fileIndex: 7 } }, 'convert', PDF10, null));
  assert.deepEqual((p as any).args, { format: 'jpeg', quality: 'high', pages: 'all', fileIndex: 0 });
});

test('images to PDF follow-ups keep page size and order', () => {
  const r = chat(IMGS, ['make pdf same size as image', 'ulta order', 'a4 kar do']);
  assert.deepEqual(r.map(p => (p as any).args), [
    { pageSize: 'fit', orientation: 'auto', turns: '', order: 'as_uploaded', sequence: '' },
    { pageSize: 'fit', orientation: 'auto', turns: '', order: 'reverse', sequence: '' },
    { pageSize: 'a4', orientation: 'auto', turns: '', order: 'reverse', sequence: '' },
  ]);
});

test('context from client is sanitised', () => {
  assert.equal(sanitizePlan({ tool: 'rm -rf', args: {} }, PDF10), null);
  assert.equal(pages(sanitizePlan({ tool: 'pdf_to_image', args: { pages: '3,3,1-2' } }, PDF10)!), '1-3');
});

test('existing behaviour: greetings, unsupported, missing files', () => {
  assert.equal(guessIntent('hi', [], null).kind, 'reply');
  assert.equal(guessIntent('compress this', PDF10, null).kind, 'reply');
  assert.equal(guessIntent('png me do', [], { tool: 'pdf_to_image', args: { format: 'jpeg', quality: 'high', pages: 'all', fileIndex: 0 } }).kind, 'reply');
  assert.equal(extractPageRequest('png me do', 10), null);
});

test('more follow-up edge cases', () => {
  const r = chat(PDF10, ['page 2,3,4 png', '3 nahi', 'aur page 9', 'also page 9', 'sab pages', 'page do']);
  assert.deepEqual(r.map(pages), ['2-4', '2,4', '2,4,9', '2,4,9', 'all', 'all']);
  assert.ok(r.every(p => (p as any).args.format === 'png'));
  // switching tools does not leak settings
  const mixed: FileInfo[] = [...PDF10, ...IMGS];
  const p1 = plan(guessIntent('pdf to png page 2', mixed, null));
  const p2 = plan(guessIntent('photos ko ek pdf bana do', mixed, p1));
  assert.deepEqual((p2 as any).args, { pageSize: 'a4', orientation: 'auto', turns: '', order: 'as_uploaded', sequence: '' });
});

test('wrong file for the request is explained locally', async () => {
  const { resolveLocal } = await import('./toolsPlanCore.ts');
  const IMG1: FileInfo[] = [{ name: 'shot.jpg', type: 'image/jpeg', size: 10 }];
  for (const t of ['Only page 2 as PNG', 'page 2 chahiye', 'pdf to image', 'isko png me do page 3']) {
    const o = resolveLocal(t, IMG1, null);
    assert.equal(o.status, 'NEEDS_CLARIFICATION', t);
    assert.equal(o.result.kind, 'reply', t);
    assert.match((o.result as any).message, /upload a PDF/, t);
  }
  assert.match((resolveLocal('page 3 hata do', IMGS, null).result as any).message, /tap × on it/);
  const p = resolveLocal('photos to pdf', PDF5, null);
  assert.match((p.result as any).message, /upload photos/);
  // normal requests still work
  assert.equal(resolveLocal('make pdf', IMGS, null).result.kind, 'plan');
  assert.equal(resolveLocal('page 2 png', PDF5, null).result.kind, 'plan');
  assert.equal(resolveLocal('page 2 png', [...PDF5, ...IMGS], null).result.kind, 'plan');
});

test('readCommand: start / cancel / change on a waiting card, nothing else', () => {
  for (const t of ['Start', 'Ha karo start', 'haan kar do', 'ok', 'yes please', 'chalo shuru karo', 'theek hai', 'Convert']) assert.equal(readCommand(t), 'confirm', t);
  for (const t of ['cancel karo', 'rehne do', 'nahi', 'stop']) assert.equal(readCommand(t), 'cancel', t);
  assert.equal(readCommand('theek hai na'), 'confirm');
  for (const t of ['change karo', 'settings badlo']) assert.equal(readCommand(t), 'edit', t);
  for (const t of ['page 2 start', 'png me do', 'high quality karo', 'pdf banao', 'only page 3']) assert.equal(readCommand(t), null, t);
});

test('corrections: "1 nhi 2 hata do" redoes the last change with the new page', async () => {
  const { resolveLocal, createChatState, commitTurn } = await import('./toolsPlanCore.ts');
  const run = (ts: string[]) => {
    let st = createChatState(); let last: any;
    for (const t of ts) { const r = resolveLocal(t, PDF5, st); last = r.result; st = commitTurn(st, t, r.result, r.status, 'local'); }
    return last.plan.args;
  };
  assert.equal(run(['pdf to image', '1 hata do', '1 nhi 2 hata do']).pages, '1,3-5');
  assert.equal(run(['pdf to image', 'only page 3', '3 nahi 4']).pages, '4');
  assert.equal(run(['pdf to image', 'page 2', '2 ki jagah 5 do']).pages, '5');
  const a = run(['pdf to image', 'png me do', '1 nahi balki 2 hata do']);
  assert.equal(a.format, 'png'); assert.equal(a.pages, '1,3-5');
});
