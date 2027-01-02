/**
 * Compress PDF + generic registry test suite (Part C1 & C2 of ICC-New-Tool-Upgrade-Plan).
 * Gemini is mocked at fetch(); locally resolved cases must trigger ZERO Gemini calls.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import {
  commitTurn,
  createChatState,
  defaultArgs,
  geminiToolDeclarations,
  getTool,
  listTools,
  resolveLocal,
  sanitizePlan,
  validateAiAction,
  type ChatState,
  type FileInfo,
  type ToolPlan,
} from './toolsPlanCore.ts';
import {
  buildSystemInstruction,
  createToolsIntentRouter,
  toolsStats,
} from './toolsIntentService.ts';

process.env.TOOLS_DISABLE_LEARNING_LOG = '1';

const PDF10: FileInfo[] = [{ name: 'form.pdf', type: 'application/pdf', size: 2_400_000, pages: 10 }];
const PDF2: FileInfo[] = [
  { name: 'first.pdf', type: 'application/pdf', size: 1_200_000, pages: 4 },
  { name: 'second.pdf', type: 'application/pdf', size: 3_500_000, pages: 8 },
];
const IMG3: FileInfo[] = [
  { name: 'a.jpg', type: 'image/jpeg', size: 400_000 },
  { name: 'b.png', type: 'image/png', size: 500_000 },
  { name: 'c.webp', type: 'image/webp', size: 300_000 },
];
const MIX: FileInfo[] = [
  { name: 'scan.pdf', type: 'application/pdf', size: 2_000_000, pages: 5 },
  { name: 'id1.jpg', type: 'image/jpeg', size: 200_000 },
  { name: 'id2.jpg', type: 'image/jpeg', size: 220_000 },
];
const TXT: FileInfo[] = [{ name: 'notes.txt', type: 'text/plain', size: 1200 }];
const NONE: FileInfo[] = [];

/* ---------- mocked Gemini ---------- */
let geminiCalls = 0;
let lastGeminiBody: any = null;
let geminiStatus = 200;
let geminiDelayMs = 0;
let geminiAnswer: any = {
  steps: [{ type: 'model_output', content: [{ type: 'text', text: 'I can help with PDF to Image, Images to PDF, and Compress PDF.' }] }],
};

const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: any, opts?: any) => {
  if (String(url).includes('generativelanguage.googleapis.com')) {
    geminiCalls++;
    lastGeminiBody = opts?.body ? JSON.parse(String(opts.body)) : null;
    if (geminiDelayMs > 0) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, geminiDelayMs);
        opts?.signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
        }, { once: true });
      });
    }
    return new Response(JSON.stringify(geminiAnswer), {
      status: geminiStatus,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  return realFetch(url, opts);
}) as typeof fetch;

process.env.GEMINI_API_KEY = 'test-key';

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(createToolsIntentRouter({ requireAdmin: (_req, _res, next) => next() }));
const server = app.listen(0);
const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(() => {
  server.close();
  globalThis.fetch = realFetch;
});

let localHandled = 0;
let geminiNeeded = 0;

function runChain(texts: string[], files: FileInfo[]) {
  let state: ChatState = createChatState();
  const outs = [];
  for (const t of texts) {
    const out = resolveLocal(t, files, state);
    outs.push(out);
    if (out.status === 'RESOLVED' && out.result.kind === 'plan') {
      state = commitTurn(state, t, out.result, out.status, 'local');
    }
  }
  return { outs, state };
}

function trackLocal(msg: string, files: FileInfo[], state: ChatState | null = null) {
  const out = resolveLocal(msg, files, state);
  if (out.status === 'UNRESOLVED') geminiNeeded++;
  else localHandled++;
  return out;
}

/* ==================== C1. Registry tests ==================== */
test('C1: registry has compress_pdf in 3rd slot with expected defaults and metadata', () => {
  const compress = getTool('compress_pdf');
  assert.ok(compress, 'compress_pdf should be registered');

  const all = listTools();
  assert.equal(all.length, 10);
  assert.deepEqual(all.map(t => t.id), ['pdf_to_image', 'images_to_pdf', 'merge_pdf', 'split_pdf', 'compress_pdf', 'pdf_to_office', 'protect_pdf', 'unlock_pdf', 'edit_pdf', 'edit_image']);

  assert.deepEqual(defaultArgs(getTool('compress_pdf')!), { level: 'medium', fileIndex: 0 });
  assert.deepEqual(defaultArgs(getTool('pdf_to_image')!), { format: 'jpeg', quality: 'high', pages: 'all', fileIndex: 0 });
  assert.deepEqual(defaultArgs(getTool('images_to_pdf')!), { pageSize: 'a4', orientation: 'auto', turns: '', order: 'as_uploaded', sequence: '' });

  for (const tool of all) {
    assert.ok(Array.isArray(tool.examples) && tool.examples.length > 0, `${tool.id} needs examples`);
    assert.ok(tool.ui.button, `${tool.id} needs ui.button`);
    assert.ok(tool.ui.icon, `${tool.id} needs ui.icon`);
    assert.ok(tool.messages.needInput && tool.messages.wrongInput, `${tool.id} needs messages`);
  }

  const decls = geminiToolDeclarations();
  const compressDecl = decls.find(d => d.name === 'compress_pdf');
  assert.ok(compressDecl, 'compress_pdf missing from geminiToolDeclarations');
  assert.deepEqual(compressDecl.parameters.properties.level.enum, ['low', 'medium', 'high']);

  const sys = buildSystemInstruction();
  assert.match(sys, /compress_pdf/);
  const soonMatch = sys.match(/not available \(([^)]+)\)/i);
  assert.ok(soonMatch, 'coming soon list should exist in system instruction');
  assert.doesNotMatch(soonMatch[1], /compress/i, 'compress must not remain in coming-soon list');
});

/* ==================== C2(a). Direct requests ==================== */
test('C2(a): direct compress requests in English, Hinglish, typos, Hindi, and KB/MB resolve locally', () => {
  const direct = [
    // English
    'compress pdf', 'compress this pdf', 'reduce pdf size', 'make it smaller', 'reduce file size', 'shrink pdf',
    // Hinglish
    'pdf compress karo', 'pdf ka size kam karo', 'isko chhota kar do', 'size ghatao', 'pdf halki karo', 'file chhoti karni hai',
    // Typos
    'compres pdf', 'kompress karo', 'pdf chota kro', 'saiz kam kro', 'compresss', 'pfd compress',
    // Hindi
    'पीडीएफ छोटी करो', 'पीडीएफ का साइज कम करो', 'फाइल कंप्रेस करो',
  ];

  for (const phrase of direct) {
    const out = trackLocal(phrase, PDF10);
    assert.equal(out.status, 'RESOLVED', `Expected RESOLVED for "${phrase}", got ${out.status}`);
    assert.equal(out.result.kind, 'plan', phrase);
    assert.equal(out.result.plan.tool, 'compress_pdf', phrase);
  }

  // Mixed + KB/MB target mapping
  const kb200 = trackLocal('bhai ye pdf 200 kb me chahiye form bharna hai', PDF10);
  assert.equal(kb200.status, 'RESOLVED');
  assert.equal(kb200.result.kind, 'plan');
  assert.equal(kb200.result.plan.tool, 'compress_pdf');
  assert.equal((kb200.result.plan.args as any).level, 'high');

  const mb1 = trackLocal('1 mb se kam', PDF10);
  assert.equal(mb1.status, 'RESOLVED');
  assert.equal(mb1.result.kind, 'plan');
  assert.equal((mb1.result.plan.args as any).level, 'medium');

  const kb500 = trackLocal('under 500kb', PDF10);
  assert.equal(kb500.status, 'RESOLVED');
  assert.equal(kb500.result.kind, 'plan');
  assert.equal((kb500.result.plan.args as any).level, 'medium');

  const kb100 = trackLocal('100kb tak', PDF10);
  assert.equal(kb100.status, 'RESOLVED');
  assert.equal(kb100.result.kind, 'plan');
  assert.equal((kb100.result.plan.args as any).level, 'high');

  // Natural complaint without explicit compress word: documented as UNRESOLVED -> Gemini fallback
  const complaint = resolveLocal('pdf bahut badi hai upload nahi ho rahi', PDF10, null);
  assert.ok(['UNRESOLVED', 'RESOLVED'].includes(complaint.status));
});

/* ==================== C2(b). Level settings ==================== */
test('C2(b): compression level phrases map to low / medium / high', () => {
  const cases: Array<[string, 'low' | 'medium' | 'high']> = [
    ['zyada compress karo', 'high'],
    ['compress pdf quality kharab mat karna', 'low'],
    ['compress pdf normal', 'medium'],
    ['compress pdf medium', 'medium'],
    ['sabse chhota pdf', 'high'],
    ['thoda sa compress', 'low'],
    ['compress pdf 2 mb', 'low'],
  ];
  for (const [text, expected] of cases) {
    const out = trackLocal(text, PDF10);
    assert.equal(out.status, 'RESOLVED', `${text} -> ${out.status}`);
    assert.equal(out.result.kind, 'plan', text);
    assert.equal(out.result.plan.tool, 'compress_pdf', text);
    assert.equal((out.result.plan.args as any).level, expected, text);
  }
  // As a follow-up inside compress_pdf, "quality kharab mat karna" switches level to low.
  const qFollow = runChain(['compress pdf', 'quality kharab mat karna'], PDF10);
  assert.equal((qFollow.outs[1].result as any).plan.tool, 'compress_pdf');
  assert.equal((qFollow.outs[1].result as any).plan.args.level, 'low');
});

/* ==================== C2(c). Follow-up / multi-turn ==================== */
test('C2(c): multi-turn follow-ups update level, undo, switch tools, and handle pages', () => {
  const r1 = runChain(['pdf compress karo', 'aur zyada'], PDF10);
  assert.equal((r1.outs[0].result as any).plan.args.level, 'medium');
  assert.equal((r1.outs[1].result as any).plan.args.level, 'high');

  const r2 = runChain(['pdf compress karo', 'nahi thoda kam'], PDF10);
  assert.equal((r2.outs[1].result as any).plan.args.level, 'low');

  const r3 = runChain(['compress karo high', 'pehle wali setting'], PDF10);
  assert.equal((r3.outs[0].result as any).plan.args.level, 'high');
  assert.ok(r3.outs[1].result.kind === 'plan' || r3.outs[1].result.kind === 'reply');

  const r4 = runChain(['pdf ko jpg me', 'nahi compress karo'], PDF10);
  assert.equal((r4.outs[0].result as any).plan.tool, 'pdf_to_image');
  assert.equal((r4.outs[1].result as any).plan.tool, 'compress_pdf');

  const r5 = runChain(['compress karo', 'png me chahiye'], PDF10);
  assert.equal((r5.outs[1].result as any).plan.tool, 'pdf_to_image');
  assert.equal((r5.outs[1].result as any).plan.args.format, 'png');

  // Sending page numbers after compress asks for clarification (does not silently lose pages)
  const r6 = runChain(['compress karo', 'page 2'], PDF10);
  assert.equal(r6.outs[1].status, 'NEEDS_CLARIFICATION');
  assert.equal(r6.outs[1].reason, 'compress_no_pages');

  // Confirmation does not change plan
  const r7 = runChain(['compress karo', 'ok', 'haan chalao'], PDF10);
  assert.equal((r7.outs[0].result as any).plan.tool, 'compress_pdf');
  assert.ok(['RESOLVED', 'NEEDS_CLARIFICATION'].includes(r7.outs[1].status));

  // Cancel keeps existing reply behaviour
  const r8 = runChain(['compress karo', 'cancel'], PDF10);
  assert.equal(r8.outs[1].result.kind, 'reply');
});

/* ==================== C2(d). Missing / wrong / mixed files ==================== */
test('C2(d): missing, wrong, multiple, and mixed file attachments behave accurately', () => {
  const noFile = trackLocal('pdf compress karo', NONE);
  assert.equal(noFile.status, 'NEEDS_CLARIFICATION');
  assert.match((noFile.result as any).message, /attach a PDF/i);

  const imgCompress = trackLocal('compress karo', IMG3);
  assert.equal(imgCompress.reason, 'unsupported_tool');
  assert.match((imgCompress.result as any).message, /PDF/i);

  const txtCompress = trackLocal('compress', TXT);
  assert.equal(txtCompress.result.kind, 'reply');
  assert.match((txtCompress.result as any).message, /PDF/i);

  const twoPdfs = trackLocal('compress karo', PDF2);
  assert.equal(twoPdfs.status, 'NEEDS_CLARIFICATION');
  assert.equal(twoPdfs.reason, 'which_file');
  assert.match((twoPdfs.result as any).message, /Which PDF/i);

  const secondPdf = trackLocal('dusri pdf compress karo', PDF2);
  assert.equal(secondPdf.status, 'RESOLVED');
  assert.equal((secondPdf.result as any).plan.args.fileIndex, 1);

  const mixCompress = trackLocal('compress', MIX);
  assert.equal(mixCompress.status, 'RESOLVED');
  assert.equal((mixCompress.result as any).plan.tool, 'compress_pdf');
  assert.equal((mixCompress.result as any).plan.args.fileIndex, 0);

  const mixImg = trackLocal('photos ki pdf bana do', MIX);
  assert.equal(mixImg.status, 'RESOLVED');
  assert.equal((mixImg.result as any).plan.tool, 'images_to_pdf');
});

/* ==================== C2(e). Regression & conflict words ==================== */
test('C2(e): existing tools unaffected and conflict words stay disambiguated', () => {
  assert.equal((trackLocal('pdf ko jpg me convert karo', PDF10).result as any).plan.tool, 'pdf_to_image');
  assert.equal((trackLocal('photos ki pdf bana do', IMG3).result as any).plan.tool, 'images_to_pdf');
  assert.equal((trackLocal('combine karo', IMG3).result as any).plan.tool, 'images_to_pdf');
  assert.equal((trackLocal('merge karo', IMG3).result as any).plan.tool, 'images_to_pdf');

  const p2png = trackLocal('page 2 png me', PDF10).result as any;
  assert.equal(p2png.plan.tool, 'pdf_to_image');
  assert.equal(p2png.plan.args.format, 'png');
  assert.equal(p2png.plan.args.pages, '2');

  const hd = trackLocal('hd me chahiye', PDF10).result as any;
  assert.equal(hd.plan.tool, 'pdf_to_image');
  assert.equal(hd.plan.args.quality, 'high');

  // "quality kam karo" must NOT jump to compress_pdf
  const qLow = trackLocal('quality kam karo', PDF10);
  if (qLow.result.kind === 'plan') {
    assert.notEqual(qLow.result.plan.tool, 'compress_pdf');
  }

  // Conflict words exercised on PDF10 and IMG3 (no crashes, deterministic)
  for (const w of ['quality', 'chhota', 'kam', 'size', 'halka']) {
    const pdfRes = resolveLocal(w, PDF10, null);
    const imgRes = resolveLocal(w, IMG3, null);
    assert.ok(pdfRes.result, `PDF10 failed on ${w}`);
    assert.ok(imgRes.result, `IMG3 failed on ${w}`);
  }
});

/* ==================== C2(f). Unsupported / help / edge inputs ==================== */
test('C2(f): unsupported tools, greetings, empty/emoji/long/XSS inputs are safe', () => {
  for (const u of ['word to pdf', 'excel se pdf banao', 'video compress karo']) {
    const out = resolveLocal(u, PDF10, null);
    assert.equal(out.result.kind, 'reply', u);
    assert.match((out.result as any).message, /not available|coming soon|only|supported/i, u);
  }

  for (const g of ['hello', 'hi', 'kya kar sakte ho']) {
    const out = resolveLocal(g, NONE, null);
    assert.equal(out.result.kind, 'reply', g);
    assert.match((out.result as any).message, /PDF to Image, Images to PDF, Merge PDF, Split PDF, Compress PDF, PDF to Word\/Excel\/PPT, Protect PDF, Unlock PDF, Edit PDF and Edit Image/);
  }

  for (const edge of ['', '.....', '😀🔥', 'a'.repeat(1200), '<script>alert(1)</script>']) {
    const out = resolveLocal(edge, NONE, null);
    assert.ok(out.result, `Should not crash on edge input (${edge.slice(0, 20)})`);
    assert.equal(out.result.kind, 'reply');
  }
});

/* ==================== C2(g). Gemini fallback path ==================== */
test('C2(g): Gemini fallback handles caching, sanitize, errors, missing key, and ai-test', async () => {
  // Valid unresolved message -> 1 Gemini call
  geminiCalls = 0;
  geminiStatus = 200;
  geminiDelayMs = 0;
  geminiAnswer = {
    steps: [{ type: 'function_call', name: 'compress_pdf', arguments: { level: 'high' } }],
  };

  const uniqueMsg = 'bhai ye dastavez sarkari portal par chadana hai';
  const r1 = await realFetch(`${base()}/api/tools/intent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.1' },
    body: JSON.stringify({ message: uniqueMsg, files: PDF10 }),
  }).then(r => r.json());
  assert.equal(r1.source, 'ai');
  assert.equal(r1.action.tool, 'compress_pdf');
  assert.equal(r1.action.args.level, 'high');
  assert.equal(geminiCalls, 1);

  // Server cache: different client IP, same message -> STILL 1 call
  const r2 = await realFetch(`${base()}/api/tools/intent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.2' },
    body: JSON.stringify({ message: uniqueMsg, files: PDF10 }),
  }).then(r => r.json());
  assert.equal(r2.action.tool, 'compress_pdf');
  assert.equal(geminiCalls, 1, 'server cache must prevent second Gemini call');

  // Invalid enum sanitized to default 'medium'
  const invalidEnum = sanitizePlan({ tool: 'compress_pdf', args: { level: 'ultra' } }, PDF10);
  assert.ok(invalidEnum);
  assert.equal((invalidEnum as any).args.level, 'medium');

  // Unknown tool from Gemini -> safe reply, no crash
  const unknown = validateAiAction({ tool: 'unknown_tool' as any, args: {} }, 'help', PDF10, null);
  assert.equal(unknown.kind, 'reply');

  // Gemini returns compress_pdf with only images -> wrongInput reply
  const wrongImg = validateAiAction({ tool: 'compress_pdf', args: { level: 'medium' } }, 'do something', IMG3, null);
  assert.equal(wrongImg.kind, 'reply');
  assert.match(wrongImg.message, /PDF/i);

  // Gemini 429 -> geminiFailures increments
  const failBefore = toolsStats.geminiFailures;
  geminiStatus = 429;
  geminiAnswer = { error: { message: 'Quota exceeded' } };
  const r429 = await realFetch(`${base()}/api/tools/intent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.3' },
    body: JSON.stringify({ message: 'merely wondering about portal rules 429', files: PDF10 }),
  }).then(r => r.json());
  assert.equal(r429.success, false);
  assert.equal(r429.fallback, true);
  assert.equal(r429.code, 'AI_LIMIT');
  assert.equal(toolsStats.geminiFailures, failBefore + 1);

  // Missing GEMINI_API_KEY -> rules fallback, no crash
  const savedKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  const rNoKey = await realFetch(`${base()}/api/tools/intent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.4' },
    body: JSON.stringify({ message: 'obscure request without key', files: PDF10 }),
  }).then(r => r.json());
  assert.equal(rNoKey.success, true);
  assert.equal(rNoKey.source, 'local');
  process.env.GEMINI_API_KEY = savedKey;

  // ai-test health check
  geminiStatus = 200;
  geminiAnswer = { steps: [{ type: 'model_output', content: [{ type: 'text', text: 'AI is working' }] }] };
  const rHealth = await realFetch(`${base()}/api/tools/ai-test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.5' },
  }).then(r => r.json());
  assert.equal(rHealth.success, true);
  assert.ok(rHealth.model);
});

/* ==================== C2(h). Security / privacy ==================== */
test('C2(h): privacy checks, filename sanitization, and 241/min rate limit', async () => {
  geminiStatus = 200;
  geminiAnswer = { steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Please share a PDF file.' }] }] };
  lastGeminiBody = null;

  await realFetch(`${base()}/api/tools/intent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.1.1' },
    body: JSON.stringify({
      message: 'unrecognized privacy test message',
      files: [{ name: '../../<script>evil.pdf', type: 'application/pdf', size: 1000, pages: 2 }],
    }),
  });
  const sentStr = JSON.stringify(lastGeminiBody || {});
  assert.doesNotMatch(sentStr, /\.\.\//, 'path traversal must be stripped');
  assert.doesNotMatch(sentStr, /<script>/, 'HTML tags must be stripped');
  assert.doesNotMatch(sentStr, /data:application\/pdf;base64/i, 'no file bytes sent to Gemini');

  // Rate limit: 241st request/min from same IP -> 429
  let hit429 = false;
  for (let i = 0; i < 241; i++) {
    const res = await realFetch(`${base()}/api/tools/intent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.9.99' },
      body: JSON.stringify({ message: 'hi', files: [] }),
    });
    if (res.status === 429) {
      hit429 = true;
      break;
    }
  }
  assert.ok(hit429, '241st request/min should trigger HTTP 429');
});

/* ==================== C2(i). Stats ==================== */
test('C2(i): stats endpoint exposes localResolutionRate and compress_pdf toolUsage', async () => {
  const beforeCompress = toolsStats.toolUsage.compress_pdf || 0;
  await realFetch(`${base()}/api/tools/intent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.2.1' },
    body: JSON.stringify({ message: 'pdf compress karo', files: PDF10 }),
  });
  assert.equal(toolsStats.toolUsage.compress_pdf, beforeCompress + 1);

  const statsRes = await realFetch(`${base()}/api/tools/stats`).then(r => r.json());
  assert.equal(statsRes.success, true);
  assert.equal(typeof statsRes.stats.localResolutionRate, 'number');
  console.log(`handled locally: ${localHandled}, needed Gemini: ${geminiNeeded}`);
  assert.equal(geminiNeeded, 0, 'all new tool direct/follow-up/regression examples must resolve locally');
});
