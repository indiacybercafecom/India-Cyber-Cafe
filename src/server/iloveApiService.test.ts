import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import {
  extractZipSafely,
  ILOVE_TOOLS,
  isAllowedIloveServer,
  isSafePublicHttpUrl,
  normalizeIloveServerOrigin,
  parseCompactCommandJson,
  resolveIloveLocal,
  sanitizeFilename,
  validateIloveCommand,
  type IloveFileMeta,
} from './iloveApiService.js';
import { parseIloveSlashCommand } from '../utils/iloveApi.js';

const sampleFiles: IloveFileMeta[] = [
  { id: 'f1', name: 'doc1.pdf', type: 'application/pdf', size: 102400, origin: 'upload' },
  { id: 'f2', name: 'doc2.pdf', type: 'application/pdf', size: 204800, origin: 'upload' },
  { id: 'img1', name: 'photo.png', type: 'image/png', size: 51200, origin: 'output' },
];

test('parseIloveSlashCommand recognizes /ilovepdf cleanly', () => {
  assert.deepEqual(parseIloveSlashCommand('/ilovepdf compress this pdf'), { isIlove: true, prompt: 'compress this pdf' });
  assert.deepEqual(parseIloveSlashCommand('  /ILOVEPDF  '), { isIlove: true, prompt: '' });
  assert.deepEqual(parseIloveSlashCommand('/ilovepdf line1\nline2'), { isIlove: true, prompt: 'line1\nline2' });
  assert.deepEqual(parseIloveSlashCommand('compress pdf'), { isIlove: false, prompt: '' });
  assert.deepEqual(parseIloveSlashCommand('/ilovepdfextra hi'), { isIlove: false, prompt: '' });
});

test('ILOVE_TOOLS covers PDF, Image, and Signature suites from all 3 APIs', () => {
  for (const slug of ['merge', 'split', 'compress', 'pdfjpg', 'imagepdf', 'officepdf', 'htmlpdf', 'pdfa', 'pdfocr', 'pdfmarkdown', 'summarize', 'translate', 'repair', 'rotate', 'pagenumber', 'watermark', 'protect', 'unlock', 'extract', 'validatepdfa', 'sign']) {
    assert.equal(ILOVE_TOOLS[slug]?.group, 'pdf', `expected ${slug} in pdf group`);
  }
  for (const slug of ['compressimage', 'resizeimage', 'cropimage', 'convertimage', 'rotateimage', 'watermarkimage', 'removebackgroundimage', 'upscaleimage', 'blurfaceimage', 'repairimage', 'htmlimage']) {
    assert.equal(ILOVE_TOOLS[slug]?.group, 'img', `expected ${slug} in img group`);
  }
});

test('resolveIloveLocal parses EN/HI/Hinglish commands with zero Gemini tokens', () => {
  assert.equal(resolveIloveLocal('pdf ka size kam karo extreme', sampleFiles, ['f1'])?.t, 'compress');
  assert.equal(resolveIloveLocal('pdf ka size kam karo extreme', sampleFiles, ['f1'])?.p?.compression_level, 'extreme');
  assert.equal(resolveIloveLocal('pdf ko markdown me badlo', sampleFiles, ['f1'])?.t, 'pdfmarkdown');
  assert.deepEqual(resolveIloveLocal('short summary hindi me', sampleFiles, ['f1'])?.p, { language: 'hi', length: 'short' });
  assert.equal(resolveIloveLocal('translate to english', sampleFiles, ['f1'])?.t, 'translate');
  assert.equal(resolveIloveLocal('बैकग्राउंड हटाओ', sampleFiles, ['img1'])?.t, 'removebackgroundimage');
  assert.equal(resolveIloveLocal('repair image', sampleFiles, ['img1'])?.t, 'repairimage');
  assert.equal(resolveIloveLocal('upscale 4x', sampleFiles, ['img1'])?.p?.multiplier, 4);
  assert.equal(resolveIloveLocal('blur face', sampleFiles, ['img1'])?.t, 'blurfaceimage');
  assert.deepEqual(resolveIloveLocal('resize 800x600', sampleFiles, ['img1'])?.p, { resize_mode: 'pixels', pixels_width: 800, pixels_height: 600 });
  assert.equal(resolveIloveLocal('html to pdf https://example.com', sampleFiles, ['f1'])?.p?.url, 'https://example.com');
  assert.equal(resolveIloveLocal('sign rahul@gmail.com name Rahul page 2 left bottom', sampleFiles, ['f1'])?.t, 'sign');
  assert.equal(resolveIloveLocal('sign rahul@gmail.com name Rahul page 2 left bottom', sampleFiles, ['f1'])?.p?.signer_email, 'rahul@gmail.com');
  // Ambiguous older-file reference defers to Gemini instead of guessing
  assert.equal(resolveIloveLocal('original wali file compress karo', sampleFiles, ['f2']), null);
  assert.equal(resolveIloveLocal('resize kar do thoda', sampleFiles, ['img1']), null);
});

test('parseCompactCommandJson handles raw and fenced JSON', () => {
  assert.deepEqual(
    parseCompactCommandJson('{"g":"pdf","t":"compress","p":{"compression_level":"extreme"},"f":["f1"]}'),
    { g: 'pdf', t: 'compress', p: { compression_level: 'extreme' }, f: ['f1'], e: undefined },
  );
  assert.deepEqual(
    parseCompactCommandJson('```json\n{"g":"img","t":"removebackgroundimage","f":["img1"]}\n```'),
    { g: 'img', t: 'removebackgroundimage', p: undefined, f: ['img1'], e: undefined },
  );
  assert.equal(parseCompactCommandJson('not json at all'), null);
});

test('validateIloveCommand guards fileIds, passwords, merge count, and SSRF URLs', () => {
  // Hallucinated file ID falls back to activeIds cleanly
  const ok = validateIloveCommand({ g: 'pdf', t: 'compress', f: ['ghost_id'] }, sampleFiles, ['f1']);
  assert.equal(ok.error, undefined);
  assert.deepEqual(ok.fileIds, ['f1']);

  // Merge with single file errors clearly
  const mergeErr = validateIloveCommand({ g: 'pdf', t: 'merge', f: ['f1'] }, sampleFiles, ['f1']);
  assert.match(mergeErr.error || '', /at least 2 files/i);

  // Merge with 2 valid files succeeds
  const mergeOk = validateIloveCommand({ g: 'pdf', t: 'merge', f: ['f1', 'f2'] }, sampleFiles, ['f1']);
  assert.equal(mergeOk.error, undefined);
  assert.deepEqual(mergeOk.fileIds, ['f1', 'f2']);

  // Protect without password asks for password
  const protectErr = validateIloveCommand({ g: 'pdf', t: 'protect', f: ['f1'] }, sampleFiles, ['f1']);
  assert.match(protectErr.error || '', /password/i);

  // htmlpdf accepts public HTTPS URL without files
  const urlOk = validateIloveCommand({ g: 'pdf', t: 'htmlpdf', p: { url: 'https://example.com' } }, [], []);
  assert.equal(urlOk.error, undefined);
  assert.deepEqual(urlOk.fileIds, []);

  // htmlpdf blocks private/localhost URL
  const urlBad = validateIloveCommand({ g: 'pdf', t: 'htmlpdf', p: { url: 'http://127.0.0.1:3000/secret' } }, [], []);
  assert.match(urlBad.error || '', /valid public/i);
});

test('security helpers enforce host allowlist, public URLs, and safe filenames', () => {
  assert.equal(isAllowedIloveServer('api14.ilovepdf.com'), true);
  assert.equal(isAllowedIloveServer('api2.iloveimg.com'), true);
  assert.equal(isAllowedIloveServer('ilovepdf.com.evil.com'), false);
  assert.equal(isAllowedIloveServer('api1.ilovepdf.com:8443'), false);
  assert.equal(normalizeIloveServerOrigin('api14.ilovepdf.com'), 'https://api14.ilovepdf.com');
  assert.throws(() => normalizeIloveServerOrigin('evil.example.com'));

  assert.equal(isSafePublicHttpUrl('https://example.org/page'), true);
  assert.equal(isSafePublicHttpUrl('http://localhost/admin'), false);
  assert.equal(isSafePublicHttpUrl('http://10.0.0.5/'), false);
  assert.equal(isSafePublicHttpUrl('http://169.254.169.254/latest/meta-data'), false);
  assert.equal(isSafePublicHttpUrl('http://192.168.1.1/'), false);
  assert.equal(isSafePublicHttpUrl('file:///etc/passwd'), false);

  assert.equal(sanitizeFilename('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeFilename('..\\bad\\name?.pdf'), 'name_.pdf');
});

test('extractZipSafely unpacks valid files and skips macOS metadata', () => {
  const archive = zipSync({
    'page-1.jpg': strToU8('fake-jpg-1'),
    'sub/page-2.pdf': strToU8('fake-pdf-2'),
    '__MACOSX/._page-1.jpg': strToU8('junk'),
    'notes.txt': strToU8('hello'),
  });
  const extracted = extractZipSafely(archive);
  assert.equal(extracted.length, 3);
  assert.deepEqual(extracted.map(f => f.name).sort(), ['notes.txt', 'page-1.jpg', 'page-2.pdf']);
  assert.equal(extracted.find(f => f.name === 'page-1.jpg')?.mime, 'image/jpeg');
  assert.equal(extracted.find(f => f.name === 'page-2.pdf')?.mime, 'application/pdf');
});
