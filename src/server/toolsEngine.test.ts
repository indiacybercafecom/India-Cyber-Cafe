/**
 * Local-first engine tests. Gemini is mocked at fetch(); every locally
 * resolvable message must produce ZERO Gemini calls.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import {
  commitTurn, createChatState, resolveLocal, registerTool, unregisterTool, getTool, listTools, describePlan, geminiToolDeclarations,
  type ChatState, type FileInfo, type ToolPlan, type ToolDefinition,
} from './toolsPlanCore.ts';
import { createToolsIntentRouter, toolsStats } from './toolsIntentService.ts';

const PDF10: FileInfo[] = [{ name: 'notes.pdf', type: 'application/pdf', size: 1000, pages: 10 }];
const IMGS: FileInfo[] = [{ name: 'b.jpg', type: 'image/jpeg', size: 10 }, { name: 'a.png', type: 'image/png', size: 10 }];
const TWO_PDFS: FileInfo[] = [{ name: 'bill.pdf', type: 'application/pdf', size: 1, pages: 3 }, { name: 'marksheet.pdf', type: 'application/pdf', size: 1, pages: 8 }];

/* ---------- mocked Gemini ---------- */
let geminiCalls = 0;
let geminiAnswer: any = { steps: [{ type: 'model_output', content: [{ type: 'text', text: 'I can convert PDF to images and photos to PDF.' }] }] };
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: any, opts?: any) => {
  if (String(url).includes('generativelanguage.googleapis.com')) {
    geminiCalls++;
    return new Response(JSON.stringify(geminiAnswer), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  return realFetch(url, opts);
}) as typeof fetch;
process.env.GEMINI_API_KEY = 'test-key';

const app = express();
app.use(express.json());
app.use(createToolsIntentRouter());
const server = app.listen(0);
const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(() => server.close());

let localCount = 0, geminiCount = 0;

/** One chat turn through the real HTTP endpoint (server runs the local engine first). */
async function turn(state: ChatState, text: string, files: FileInfo[]) {
  const before = geminiCalls;
  const res = await realFetch(`${base()}/api/tools/intent`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: text, files, context: state.plan, previousPlans: state.previousPlans, history: state.instructions }),
  });
  const data: any = await res.json();
  const usedGemini = geminiCalls > before;
  if (usedGemini) geminiCount++; else localCount++;
  const action = data.action;
  const result = action.tool === 'reply'
    ? { kind: 'reply' as const, source: 'rules' as const, message: action.args.message }
    : { kind: 'plan' as const, source: 'rules' as const, plan: { tool: action.tool, args: action.args } as ToolPlan };
  const next = commitTurn(state, text, result, data.status === 'GEMINI' ? 'UNRESOLVED' : data.status, usedGemini ? 'gemini' : 'local');
  return { data, usedGemini, state: next, pages: (action.args as any).pages, args: action.args };
}

/** Multi-turn chat through the local engine only (no network). */
function local(files: FileInfo[], turns: string[]) {
  let st = createChatState();
  return turns.map(t => {
    const o = resolveLocal(t, files, st);
    st = commitTurn(st, t, o.result, o.status, 'local');
    localCount++;
    return o;
  });
}
const pg = (o: any) => o.result.plan?.args?.pages;

test('IMPORTANT SCENARIO via HTTP: zero Gemini calls, correct pages', async () => {
  let st = createChatState();
  const expect = [['Only page 2 and 3 chahiye', '2-3'], ['Ek 5 bhi chahiye', '2-3,5'], ['7 and 8 bhi chahiye', '2-3,5,7-8'], ['Page 5 hata do', '2-3,7-8'], ['Sirf page 9 chahiye', '9']];
  const start = geminiCalls;
  for (const [msg, pages] of expect) {
    const r = await turn(st, msg, PDF10);
    st = r.state;
    assert.equal(r.data.source, 'local', msg);
    assert.equal(r.pages, pages, msg);
  }
  assert.equal(geminiCalls - start, 0, 'Gemini must never be called');
});

test('all spec examples resolve locally (HTTP) with no Gemini call', async () => {
  let st = createChatState();
  const start = geminiCalls;
  const steps: [string, (a: any) => void][] = [
    ['PDF ko JPG mein karo', a => { assert.equal(a.format, 'jpeg'); assert.equal(a.pages, 'all'); }],
    ['Only page 2 chahiye', a => assert.equal(a.pages, '2')],
    ['Page 3 bhi add karo', a => assert.equal(a.pages, '2-3')],
    ['Ek 5 bhi chahiye', a => assert.equal(a.pages, '2-3,5')],
    ['7 aur 8 bhi chahiye', a => assert.equal(a.pages, '2-3,5,7-8')],
    ['2 se 8 tak', a => assert.equal(a.pages, '2-8')],
    ['Sirf 4, 6 aur 9', a => assert.equal(a.pages, '4,6,9')],
    ['Page 6 hata do', a => assert.equal(a.pages, '4,9')],
    ['Ab PNG mein chahiye', a => { assert.equal(a.format, 'png'); assert.equal(a.pages, '4,9'); }],
    ['Quality normal kar do', a => { assert.equal(a.quality, 'normal'); assert.equal(a.format, 'png'); }],
    ['Quality high kar do', a => assert.equal(a.quality, 'high')],
    ['Pehle wali setting rakho', a => assert.equal(a.quality, 'normal')],
    ['Sabhi pages convert karo', a => { assert.equal(a.pages, 'all'); assert.equal(a.format, 'png'); }],
    ['Only page 3', a => assert.equal(a.pages, '3')],
    ['Selection reset kar do', a => { assert.equal(a.pages, 'all'); assert.equal(a.format, 'png'); }],
  ];
  for (const [msg, check] of steps) {
    const r = await turn(st, msg, PDF10);
    st = r.state;
    assert.equal(r.data.source, 'local', msg);
    check(r.args);
  }
  assert.equal(geminiCalls - start, 0);
});

test('Hindi (Devanagari) and spelling mistakes', () => {
  const r = local(PDF10, ['पीडीएफ को फोटो बनाओ', 'सिर्फ पेज ३ और ४', 'पेज ६ भी चाहिए', 'पेज ३ हटाओ']);
  assert.deepEqual(r.map(pg), ['all', '3-4', '3-4,6', '4,6']);
  const t = local(PDF10, ['pdf ko jpg me convet kro', 'srf pej 2 aur 3 chaiye', 'pej 5 bhe', 'pnd me do', 'qulity hight']);
  assert.ok(t.every(o => o.status === 'RESOLVED'), JSON.stringify(t.map(o => o.reason)));
  assert.deepEqual(t.map(pg), ['all', '2-3', '2-3,5', '2-3,5', '2-3,5']);
  assert.equal(t[3].result.kind === 'plan' && (t[3].result.plan.args as any).format, 'png');
  assert.equal(t[4].result.kind === 'plan' && (t[4].result.plan.args as any).quality, 'high');
});

test('English, singular/plural, written numbers', () => {
  const r = local(PDF10, ['convert pdf to images', 'only pages two and three', 'also page five', 'remove page 2', 'first 3 pages', 'last page']);
  assert.deepEqual(r.map(pg), ['all', '2-3', '2-3,5', '3,5', '1-3', '10']);
});

test('duplicates, invalid pages, removing everything', () => {
  const r = local(PDF10, ['page 2 2 and 3', '3 bhi', '2 bhi chahiye']);
  assert.deepEqual(r.map(pg), ['2-3', '2-3', '2-3']);
  const bad = local(PDF10, ['only page 15']);
  assert.equal(bad[0].status, 'NEEDS_CLARIFICATION');
  const all = local(PDF10, ['sirf page 4', 'page 4 hata do']);
  assert.equal(all[1].status, 'NEEDS_CLARIFICATION');
  assert.equal(pg(all[0]), '4');
});

test('missing files, ambiguous tool, multiple files', () => {
  assert.equal(resolveLocal('pdf ko jpg karo', [], null).status, 'NEEDS_CLARIFICATION');
  const mixed = [...PDF10, ...IMGS];
  assert.equal(resolveLocal('convert karo', mixed, null).status, 'NEEDS_CLARIFICATION');
  const which = resolveLocal('jpg me do', TWO_PDFS, null);
  assert.equal(which.status, 'NEEDS_CLARIFICATION');
  const byName = resolveLocal('marksheet ko jpg me do page 5', TWO_PDFS, null);
  assert.equal(byName.status, 'RESOLVED');
  assert.equal(byName.result.kind === 'plan' && (byName.result.plan.args as any).fileIndex, 1);
  const byNum = local(TWO_PDFS, ['file 2 ko png me karo', 'sirf page 7']);
  assert.equal(byNum[1].result.kind === 'plan' && (byNum[1].result.plan.args as any).fileIndex, 1, 'file choice kept');
  assert.equal(pg(byNum[1]), '7');
});

test('tool switching keeps each tool separate; images follow-ups', () => {
  const r = local(IMGS, ['make pdf same size as image', 'ulta order', 'a4 kar do', 'pehle wali setting']);
  assert.deepEqual(r.map(o => (o.result as any).plan.args), [
    { pageSize: 'fit', orientation: 'auto', turns: '', order: 'as_uploaded', sequence: '' }, { pageSize: 'fit', orientation: 'auto', turns: '', order: 'reverse', sequence: '' }, { pageSize: 'a4', orientation: 'auto', turns: '', order: 'reverse', sequence: '' }, { pageSize: 'fit', orientation: 'auto', turns: '', order: 'reverse', sequence: '' },
  ]);
  const mixed = [...PDF10, ...IMGS];
  const s = local(mixed, ['pdf to png page 2', 'photos ko ek pdf bana do']);
  assert.equal((s[1].result as any).plan.tool, 'images_to_pdf');
  assert.deepEqual((s[1].result as any).plan.args, { pageSize: 'a4', orientation: 'auto', turns: '', order: 'as_uploaded', sequence: '' });
});

test('greetings, unsupported, known commands never UNRESOLVED', () => {
  for (const m of ['hi', 'namaste', 'thanks', 'help', 'compress this pdf', 'word to pdf']) {
    assert.notEqual(resolveLocal(m, PDF10, null).status, 'UNRESOLVED', m);
  }
});

test('unknown commands -> UNRESOLVED -> Gemini once (cached for repeats)', async () => {
  geminiAnswer = { steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Sorry, I can only convert files.' }] }] };
  const st = createChatState();
  const before = geminiCalls;
  const r1 = await turn(st, 'mausam kaisa rahega kal Indore mein', PDF10);
  assert.equal(r1.usedGemini, true);
  assert.equal(r1.data.source, 'ai');
  const r2 = await turn(st, 'mausam kaisa rahega kal Indore mein', PDF10);
  assert.equal(r2.usedGemini, false, 'same unresolved message must not call Gemini again');
  assert.equal(geminiCalls - before, 1);
  // backend safeguard: a client claiming "unresolved" for a known command is ignored
  const res = await realFetch(`${base()}/api/tools/intent`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: 'sirf page 2', files: PDF10, unresolved: true }) });
  const data: any = await res.json();
  assert.equal(data.source, 'local');
  assert.equal(geminiCalls - before, 1);
  assert.ok(toolsStats.blockedResolved >= 1);
});

test('stats endpoint exposes counts and no secrets', async () => {
  const res = await realFetch(`${base()}/api/tools/stats`);
  const text = await res.text();
  assert.ok(!text.includes('test-key'));
  const { stats } = JSON.parse(text);
  assert.ok(stats.totalMessages > 0 && stats.local > 0 && stats.geminiCalls >= 1);
  assert.ok(typeof stats.localResolutionRate === 'number');
});

test('future tool registration works without engine changes', () => {
  const QR: ToolDefinition = {
    id: 'text_to_qr' as any, name: 'Text to QR', aliases: ['qr code'], description: 'Make a QR code image from a .txt file.',
    accepts: f => /\.txt$/i.test(f.name), inputLabel: 'a text file', input: { min: 1, single: true }, outputs: ['png'], operations: ['generate'],
    params: [{ name: 'size', kind: 'enum', values: ['small', 'large'], default: 'small', description: 'QR size.', read: s => (/\b(bada|large|big)\b/.test(s) ? 'large' : /\b(chhota|small)\b/.test(s) ? 'small' : undefined), label: v => v }],
    intentPatterns: [/\bqr\b/], synonyms: /\bqr\b/, messages: { needInput: 'Attach a .txt file.', wrongInput: 'Need a .txt file.' }, ui: { button: 'Text to QR', icon: 'qr' },
  };
  registerTool(QR);
  try {
    const files = [{ name: 'link.txt', type: 'text/plain', size: 5 }];
    const r = local(files, ['qr code bana do', 'bada kar do']);
    assert.equal((r[0].result as any).plan.tool, 'text_to_qr');
    assert.equal((r[1].result as any).plan.args.size, 'large');
    assert.deepEqual(describePlan((r[1].result as any).plan), ['Text to QR', 'large']);
    assert.ok(geminiToolDeclarations().some((t: any) => t.name === 'text_to_qr'));
    assert.ok(listTools().length >= 3 && getTool('text_to_qr'));
  } finally { unregisterTool('text_to_qr'); }
});

test('summary: local vs Gemini counts', () => {
  console.log(`\n[tools-engine] messages handled locally: ${localCount}, needed Gemini: ${geminiCount}`);
  assert.equal(geminiCount, 1);
});
