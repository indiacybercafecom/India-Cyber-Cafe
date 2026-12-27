/**
 * Image pipeline tests (WebP conversion + ownership rules). Run with:
 *   npm run test:images
 *
 * Covers the parts that run outside a browser: the shared policy helpers, the
 * dimension rules, source validation, and the libwebp (WASM) encoder used by
 * browsers without native canvas WebP encoding, checked end-to-end on a
 * transparent PNG. The native canvas path is exercised in a real browser.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const policy = await import('../server/imagePolicy.ts');
const converter = await import('./webpConverter.ts');

const require = createRequire(import.meta.url);

let sharp: any = null;
try {
  sharp = (await import('sharp')).default;
} catch {
  sharp = null;
}

test('isWebpBytes recognises RIFF/WEBP headers only', () => {
  const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50]);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  assert.equal(policy.isWebpBytes(webp), true);
  assert.equal(policy.isWebpBytes(png), false);
  assert.equal(policy.isWebpBytes(new Uint8Array([0x52, 0x49])), false);
});

test('parseStorageDownloadUrl + isOwnedImageUrl only accept site-owned catalog objects', () => {
  const owned = 'https://firebasestorage.googleapis.com/v0/b/india-cyber-cafe-free/o/site-images%2Fservices%2Fabc.webp?alt=media&token=t';
  const product = 'https://firebasestorage.googleapis.com/v0/b/india-cyber-cafe-free/o/products%2F123_x.png?alt=media&token=t';
  const customer = 'https://firebasestorage.googleapis.com/v0/b/india-cyber-cafe-free/o/custom-images%2Fa.png?alt=media';
  const applications = 'https://firebasestorage.googleapis.com/v0/b/india-cyber-cafe-free/o/applications%2Fa.pdf?alt=media';
  const otherBucket = 'https://firebasestorage.googleapis.com/v0/b/someone-else/o/products%2Fa.webp?alt=media';
  const external = 'https://example.com/products/a.webp';
  const traversal = 'https://firebasestorage.googleapis.com/v0/b/india-cyber-cafe-free/o/products%2F..%2Fapplications%2Fx.pdf?alt=media';

  assert.deepEqual(policy.parseStorageDownloadUrl(owned), { bucket: 'india-cyber-cafe-free', path: 'site-images/services/abc.webp' });
  assert.equal(policy.isOwnedImageUrl(owned), true);
  assert.equal(policy.isOwnedImageUrl(product), true, 'legacy product images are site-owned');
  assert.equal(policy.isOwnedImageUrl(customer), false, 'customer print uploads are never deleted');
  assert.equal(policy.isOwnedImageUrl(applications), false, 'application attachments are never deleted');
  assert.equal(policy.isOwnedImageUrl(otherBucket), false);
  assert.equal(policy.isOwnedImageUrl(external), false, 'external links are never deleted');
  assert.equal(policy.isOwnedImageUrl(traversal), false);
  assert.equal(policy.isOwnedImageUrl(''), false);
});

test('admin folder allow-list and folder sanitising', () => {
  assert.equal(policy.isAdminImageFolder('site-images/services'), true);
  assert.equal(policy.isAdminImageFolder('products'), true);
  assert.equal(policy.isAdminImageFolder('avatars'), false);
  assert.equal(policy.isAdminImageFolder('digital-products'), false);
  assert.equal(policy.sanitizeStorageFolder('reviews/prod-1'), 'reviews/prod-1');
  assert.equal(policy.sanitizeStorageFolder('../../etc/passwd'), 'etc/passwd');
  assert.equal(policy.sanitizeStorageFolder(''), 'general');
});

test('GIF / MP4 links are recognised as media links (left as links, not converted)', () => {
  assert.equal(policy.isAnimatedOrVideoMediaUrl('https://x.com/a.gif'), true);
  assert.equal(policy.isAnimatedOrVideoMediaUrl('https://firebasestorage.googleapis.com/v0/b/b/o/v%2Fa.mp4?alt=media'), true);
  assert.equal(policy.isAnimatedOrVideoMediaUrl('https://x.com/a.png'), false);
  assert.equal(policy.isAnimatedOrVideoMediaUrl('https://x.com/a.webp?x=1'), false);
});

test('computeTargetDimensions keeps original size and aspect ratio unless a hard limit applies', () => {
  assert.deepEqual(converter.computeTargetDimensions(1050, 600), { width: 1050, height: 600, resized: false });
  assert.deepEqual(converter.computeTargetDimensions(4000, 3000), { width: 4000, height: 3000, resized: false });
  const huge = converter.computeTargetDimensions(20000, 1000);
  assert.equal(huge.width, 16383);
  assert.ok(Math.abs(huge.width / huge.height - 20) < 0.05, 'aspect ratio preserved');
  const big = converter.computeTargetDimensions(8000, 6000);
  assert.ok(big.width * big.height <= policy.MAX_CANVAS_PIXELS);
  assert.ok(Math.abs(big.width / big.height - 4 / 3) < 0.01);
  const capped = converter.computeTargetDimensions(3000, 1500, 1024);
  assert.deepEqual(capped, { width: 1024, height: 512, resized: true });
});

test('validateImageSourceFile rejects GIF/SVG/non-images and oversize files', () => {
  const ok = new File([new Uint8Array(10)], 'a.png', { type: 'image/png' });
  assert.doesNotThrow(() => converter.validateImageSourceFile(ok));
  assert.throws(() => converter.validateImageSourceFile(new File([new Uint8Array(10)], 'a.gif', { type: 'image/gif' })), /GIF/);
  assert.throws(() => converter.validateImageSourceFile(new File([new Uint8Array(10)], 'a.svg', { type: 'image/svg+xml' })), /SVG/);
  assert.throws(() => converter.validateImageSourceFile(new File([new Uint8Array(10)], 'a.pdf', { type: 'application/pdf' })), /not a supported image/);
  assert.throws(() => converter.validateImageSourceFile(new File([], 'a.png', { type: 'image/png' })), /empty/);
  assert.throws(() => converter.validateImageSourceFile(ok, 5), /larger than/);
});

async function initWasmEncoderForNode() {
  const encodeModulePath = require.resolve('@jsquash/webp/encode.js');
  const dir = path.dirname(encodeModulePath);
  const { simd } = await import('wasm-feature-detect');
  const wasmFile = (await simd()) ? 'webp_enc_simd.wasm' : 'webp_enc.wasm';
  const wasm = await WebAssembly.compile(fs.readFileSync(path.join(dir, 'codec', 'enc', wasmFile)));
  const mod = await import('@jsquash/webp/encode');
  await mod.init(wasm);
}

test('WASM WebP encoder converts a transparent PNG to WebP (quality 95) preserving alpha and dimensions', { skip: !sharp && 'sharp not installed' }, async () => {
  await initWasmEncoderForNode();
  const width = 321;
  const height = 183; // odd sizes on purpose (no rounding/aspect drift)
  // Transparent canvas with a semi-transparent saffron disc and an opaque navy square.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <circle cx="100" cy="90" r="70" fill="#FF9933" fill-opacity="0.5"/>
    <rect x="200" y="40" width="100" height="100" fill="#000080"/>
  </svg>`;
  const png: Buffer = await sharp(Buffer.from(svg)).png().toBuffer();
  const raw = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.equal(raw.info.channels, 4);

  const image = { data: new Uint8ClampedArray(raw.data.buffer, raw.data.byteOffset, raw.data.length), width, height };
  const lossy = await converter.encodeRgbaWithWasm(image, policy.DEFAULT_WEBP_QUALITY, false);
  const lossless = await converter.encodeRgbaWithWasm(image, 100, true);

  for (const [label, blob] of [['lossy q95', lossy], ['lossless', lossless]] as const) {
    assert.equal(blob.type, 'image/webp', `${label} mime`);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    assert.equal(policy.isWebpBytes(bytes), true, `${label} RIFF/WEBP header`);
    const meta = await sharp(Buffer.from(bytes)).metadata();
    assert.equal(meta.format, 'webp');
    assert.equal(meta.width, width, `${label} width preserved`);
    assert.equal(meta.height, height, `${label} height preserved`);
    assert.equal(meta.hasAlpha, true, `${label} alpha channel kept`);

    const decoded = await sharp(Buffer.from(bytes)).ensureAlpha().raw().toBuffer();
    const alphaAt = (buf: Buffer, x: number, y: number) => buf[(y * width + x) * 4 + 3];
    assert.equal(alphaAt(decoded, 2, 2), 0, `${label}: transparent corner stays transparent`);
    assert.equal(alphaAt(decoded, 250, 90), 255, `${label}: opaque square stays opaque`);
    const semi = alphaAt(decoded, 100, 90);
    assert.ok(semi > 110 && semi < 145, `${label}: 50% alpha preserved (got ${semi})`);
    console.log(`  ${label}: ${bytes.length} bytes (PNG source ${png.length} bytes)`);
  }
});
