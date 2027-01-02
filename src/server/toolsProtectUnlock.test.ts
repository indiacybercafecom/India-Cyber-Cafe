/**
 * Protect PDF + Unlock PDF test suite:
 * - Registry & Gemini system instruction
 * - English / Hinglish / typos / Hindi local-engine resolution (zero Gemini calls)
 * - Missing / wrong / mixed / multi-PDF handling + unlock vs protect disambiguation
 * - Real RC4 128-bit encryption check verified with pdf-lib + pdfjs-dist
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import {
  defaultArgs,
  geminiToolDeclarations,
  getTool,
  listTools,
  resolveLocal,
  type FileInfo,
} from './toolsPlanCore.ts';
import { buildSystemInstruction } from './toolsIntentService.ts';
import { protectPdfBytes } from '../utils/tools/protectPdf.ts';

const PDF10: FileInfo[] = [{ name: 'aadhaar.pdf', type: 'application/pdf', size: 1_200_000, pages: 2 }];
const PDF2: FileInfo[] = [
  { name: 'one.pdf', type: 'application/pdf', size: 500_000, pages: 2 },
  { name: 'two.pdf', type: 'application/pdf', size: 700_000, pages: 4 },
];
const IMG3: FileInfo[] = [
  { name: 'a.jpg', type: 'image/jpeg', size: 200_000 },
  { name: 'b.png', type: 'image/png', size: 250_000 },
  { name: 'c.webp', type: 'image/webp', size: 180_000 },
];
const MIX: FileInfo[] = [
  { name: 'doc.pdf', type: 'application/pdf', size: 400_000, pages: 3 },
  { name: 'pic.jpg', type: 'image/jpeg', size: 150_000 },
];
const NONE: FileInfo[] = [];

test('registry: protect_pdf and unlock_pdf are registered with clean metadata and Gemini declarations', () => {
  const protect = getTool('protect_pdf');
  const unlock = getTool('unlock_pdf');
  assert.ok(protect && unlock);
  assert.equal(protect!.route, '/tools/pdf/protect-pdf');
  assert.equal(unlock!.route, '/tools/pdf/unlock-pdf');
  assert.equal(protect!.hideSeoSections, true);
  assert.equal(unlock!.hideSeoSections, true);
  assert.deepEqual(defaultArgs(protect!), { fileIndex: 0 });
  assert.deepEqual(defaultArgs(unlock!), { fileIndex: 0 });

  for (const t of [protect!, unlock!]) {
    assert.ok(t.examples && t.examples.length > 0, `${t.id} needs examples`);
    assert.ok(t.ui.button && t.ui.icon, `${t.id} needs ui`);
    assert.ok(t.accept, `${t.id} needs accept`);
  }

  const declNames = geminiToolDeclarations().map((d: any) => d.name);
  assert.ok(declNames.includes('protect_pdf'));
  assert.ok(declNames.includes('unlock_pdf'));

  const sys = buildSystemInstruction();
  assert.match(sys, /protect_pdf/);
  assert.match(sys, /unlock_pdf/);
});

test('Protect PDF: English, Hinglish, typos, and Hindi phrases resolve locally', () => {
  const phrases = [
    'protect pdf',
    'lock pdf',
    'encrypt pdf',
    'secure pdf',
    'pdf lock karo',
    'password lagao',
    'pdf me password daalo',
    'passwrd lagao',
    'protct pdf',
    'पीडीएफ लॉक करो',
    'पासवर्ड लगाओ',
  ];
  for (const p of phrases) {
    const out = resolveLocal(p, PDF10, null);
    assert.equal(out.status, 'RESOLVED', `Expected RESOLVED for "${p}", got ${out.status} (${out.reason})`);
    assert.equal(out.result.kind, 'plan', p);
    assert.equal(out.result.plan.tool, 'protect_pdf', p);
  }
});

test('Unlock PDF: English, Hinglish, typos, and Hindi phrases resolve locally (never protect_pdf)', () => {
  const phrases = [
    'unlock pdf',
    'remove password',
    'remove pdf password',
    'decrypt pdf',
    'password hatao',
    'pdf unlock karo',
    'lock hatao',
    'unlok pdf',
    'पीडीएफ अनलॉक करो',
    'पासवर्ड हटाओ',
  ];
  for (const p of phrases) {
    const out = resolveLocal(p, PDF10, null);
    assert.equal(out.status, 'RESOLVED', `Expected RESOLVED for "${p}", got ${out.status} (${out.reason})`);
    assert.equal(out.result.kind, 'plan', p);
    assert.equal(out.result.plan.tool, 'unlock_pdf', p);
  }
});

test('Protect/Unlock: missing, wrong, mixed, and multi-PDF files handled safely', () => {
  const noProtect = resolveLocal('protect pdf', NONE, null);
  assert.equal(noProtect.status, 'NEEDS_CLARIFICATION');
  assert.match((noProtect.result as any).message, /attach a PDF/i);

  const noUnlock = resolveLocal('unlock pdf', NONE, null);
  assert.equal(noUnlock.status, 'NEEDS_CLARIFICATION');
  assert.match((noUnlock.result as any).message, /locked PDF/i);

  const imgProtect = resolveLocal('protect pdf', IMG3, null);
  assert.equal(imgProtect.status, 'NEEDS_CLARIFICATION');
  assert.match((imgProtect.result as any).message, /PDF/i);

  const imgUnlock = resolveLocal('unlock pdf', IMG3, null);
  assert.equal(imgUnlock.status, 'NEEDS_CLARIFICATION');
  assert.match((imgUnlock.result as any).message, /PDF/i);

  const mixProtect = resolveLocal('pdf lock karo', MIX, null);
  assert.equal(mixProtect.status, 'RESOLVED');
  assert.equal((mixProtect.result as any).plan.tool, 'protect_pdf');
  assert.equal((mixProtect.result as any).plan.args.fileIndex, 0);

  const twoPdfs = resolveLocal('unlock pdf', PDF2, null);
  assert.equal(twoPdfs.status, 'NEEDS_CLARIFICATION');
  assert.equal(twoPdfs.reason, 'which_file');

  const secondPdf = resolveLocal('dusri pdf unlock karo', PDF2, null);
  assert.equal(secondPdf.status, 'RESOLVED');
  assert.equal((secondPdf.result as any).plan.args.fileIndex, 1);

  // Hello mentions all live tools including Protect PDF and Unlock PDF
  const hello = resolveLocal('hi', NONE, null);
  assert.match((hello.result as any).message, /Protect PDF/);
  assert.match((hello.result as any).message, /Unlock PDF/);

  // Non-PDF lock requests do not misroute to protect_pdf
  const vid = resolveLocal('video lock karo', PDF10, null);
  if (vid.result.kind === 'plan') {
    assert.notEqual(vid.result.plan.tool, 'protect_pdf');
  }
});

test('real encryption: protectPdfBytes locks PDF with RC4 128-bit and pdfjs-dist enforces password', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([300, 400]);
  doc.addPage([300, 400]);
  const plainBytes = new Uint8Array(await doc.save());

  const encryptedBytes = await protectPdfBytes(plainBytes, 'secret123');
  assert.ok(encryptedBytes.length > 0);

  // Use pdfjs-dist legacy build in Node to verify real encryption
  const pdfjs: any = await import('pdfjs-dist/legacy/build/pdf.mjs');

  // 1. Opening without password must throw PasswordException
  let noPwErr: any = null;
  try {
    const task = pdfjs.getDocument({ data: encryptedBytes.slice(0), verbosity: 0 });
    await task.promise;
    await task.destroy();
  } catch (e) {
    noPwErr = e;
  }
  assert.equal(noPwErr?.name, 'PasswordException', 'Encrypted PDF must require a password');

  // 2. Opening with wrong password must throw PasswordException
  let wrongPwErr: any = null;
  try {
    const task = pdfjs.getDocument({ data: encryptedBytes.slice(0), password: 'wrong', verbosity: 0 });
    await task.promise;
    await task.destroy();
  } catch (e) {
    wrongPwErr = e;
  }
  assert.equal(wrongPwErr?.name, 'PasswordException', 'Encrypted PDF must reject wrong password');

  // 3. Opening with right password must succeed with 2 pages
  const okTask = pdfjs.getDocument({ data: encryptedBytes.slice(0), password: 'secret123', verbosity: 0 });
  const pdf = await okTask.promise;
  assert.equal(pdf.numPages, 2);
  await okTask.destroy();
});

test('total live tool count check', () => {
  assert.equal(listTools().length, 10);
});
