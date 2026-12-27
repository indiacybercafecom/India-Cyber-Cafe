/**
 * Admin image endpoints for the centralized WebP image pipeline.
 *
 * The browser converts every image to WebP and uploads it straight to Firebase
 * Storage. These endpoints are the fallback used only when the deployed Storage
 * rules are older than the app and reject that direct request (for example the
 * new `site-images/` folder before `firebase deploy --only storage`):
 *
 *   POST /api/admin/images/upload?folder=<folder>&uploadId=<id>   (raw WebP body)
 *   POST /api/admin/images/delete   { url }                       (site-owned images only)
 *
 * Both require an admin Firebase ID token. Uploads must be real WebP bytes and
 * go to an allow-listed catalog folder; deletes only touch objects under the
 * site-owned image prefixes and never external URLs or other files.
 */
import { Request, Response } from 'express';
import crypto from 'crypto';
import { requireAdminCaller, getSiteStorageBucket } from './operatorService.js';
import {
  MAX_STORED_IMAGE_BYTES,
  WEBP_EXTENSION,
  WEBP_MIME,
  buildFirebaseDownloadUrl,
  isAdminImageFolder,
  isOwnedImagePath,
  isWebpBytes,
  parseStorageDownloadUrl,
} from './imagePolicy.js';

async function readBodyWithLimit(req: Request, limit: number): Promise<Buffer> {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > limit) {
    throw Object.assign(new Error(`Image exceeds the ${Math.round(limit / (1024 * 1024))} MB limit.`), { statusCode: 413 });
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req as any) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > limit) {
      throw Object.assign(new Error(`Image exceeds the ${Math.round(limit / (1024 * 1024))} MB limit.`), { statusCode: 413 });
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

export async function handleAdminImageUpload(req: Request, res: Response) {
  const caller = await requireAdminCaller(req, res);
  if (!caller) return;

  try {
    const folder = String(req.query?.folder || '').trim();
    if (!isAdminImageFolder(folder)) {
      return res.status(400).json({ success: false, error: 'Unsupported image folder.' });
    }
    const rawUploadId = String(req.query?.uploadId || '').trim();
    const uploadId = rawUploadId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 100)
      || `${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;

    const body = await readBodyWithLimit(req, MAX_STORED_IMAGE_BYTES);
    if (body.length === 0) {
      return res.status(400).json({ success: false, error: 'Uploaded image is empty.' });
    }
    if (!isWebpBytes(body)) {
      return res.status(415).json({ success: false, error: 'Only WebP images are accepted. Images are converted to WebP before upload.' });
    }

    const objectPath = `${folder}/${uploadId}.${WEBP_EXTENSION}`;
    const bucket = getSiteStorageBucket();
    const token = crypto.randomUUID();
    await bucket.file(objectPath).save(body, {
      resumable: false,
      metadata: {
        contentType: WEBP_MIME,
        cacheControl: 'public, max-age=31536000, immutable',
        metadata: {
          firebaseStorageDownloadTokens: token,
          uploadedBy: caller.uid,
        },
      },
    });

    return res.json({
      success: true,
      url: buildFirebaseDownloadUrl(bucket.name, objectPath, token),
      path: objectPath,
      contentType: WEBP_MIME,
      size: body.length,
    });
  } catch (error: any) {
    const status = Number(error?.statusCode) || 500;
    console.error('[admin-images] upload failed:', error?.message || error);
    return res.status(status >= 400 && status < 600 ? status : 500).json({
      success: false,
      error: status === 500 ? 'Unable to upload image.' : String(error?.message || 'Unable to upload image.'),
    });
  }
}

export async function handleAdminImageDelete(req: Request, res: Response) {
  const caller = await requireAdminCaller(req, res);
  if (!caller) return;

  try {
    const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const parsed = parseStorageDownloadUrl(url);
    if (!parsed || !isOwnedImagePath(parsed.path)) {
      // External links and non-catalog files are never deleted.
      return res.status(400).json({ success: false, error: 'Only site-owned catalog images can be deleted.' });
    }
    const bucket = getSiteStorageBucket();
    if (parsed.bucket.toLowerCase() !== bucket.name.toLowerCase()) {
      return res.status(400).json({ success: false, error: 'Image is not stored in this site\'s bucket.' });
    }
    await bucket.file(parsed.path).delete({ ignoreNotFound: true });
    return res.json({ success: true });
  } catch (error: any) {
    const status = Number(error?.statusCode) || 500;
    console.error('[admin-images] delete failed:', error?.message || error);
    return res.status(status >= 400 && status < 600 ? status : 500).json({ success: false, error: 'Unable to delete image.' });
  }
}
