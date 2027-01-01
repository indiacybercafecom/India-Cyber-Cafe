/**
 * Client-side PDF password protector (lazy-loaded).
 * Uses real RC4 128-bit PDF encryption via @pdfsmaller/pdf-encrypt-lite.
 * Files and passwords never leave the user's device.
 */
import type { ToolOutput, ToolRunContext } from '../toolHandlers';
import type { ToolPlan } from '../toolsIntent';

export const MAX_PROTECT_PDF_BYTES = 50 * 1024 * 1024; // 50 MB

export interface ProtectPdfResult {
  blob: Blob;
  name: string;
  sizeBefore: number;
  sizeAfter: number;
}

const baseName = (name: string) => name.replace(/\.[^.]+$/, '') || 'file';

export async function protectPdfBytes(
  inputBytes: Uint8Array,
  userPassword: string,
  ownerPassword?: string,
): Promise<Uint8Array> {
  if (!userPassword || !userPassword.trim()) {
    throw new Error('Please enter a password.');
  }
  const { encryptPDF } = await import('@pdfsmaller/pdf-encrypt-lite');
  try {
    return await encryptPDF(inputBytes, userPassword, ownerPassword?.trim() || userPassword);
  } catch (err: any) {
    const msg = String(err?.message || '').toLowerCase();
    if (msg.includes('encrypt') || msg.includes('password')) {
      throw new Error('This PDF is already password protected. Unlock it first.');
    }
    throw new Error('This PDF could not be opened. Please check the file.');
  }
}

export async function protectPdfFile(
  file: File,
  password: string,
  ownerPassword?: string,
): Promise<ProtectPdfResult> {
  if (!file) throw new Error('PDF not found. Attach it again with +.');
  if (file.size > MAX_PROTECT_PDF_BYTES) throw new Error('PDF is too big. Max 50 MB.');
  if (!password || !password.trim()) throw new Error('Please enter a password.');

  const inputBytes = new Uint8Array(await file.arrayBuffer());
  const outBytes = await protectPdfBytes(inputBytes, password, ownerPassword);
  const blob = new Blob([outBytes], { type: 'application/pdf' });
  return {
    blob,
    name: `${baseName(file.name)}-protected.pdf`,
    sizeBefore: file.size,
    sizeAfter: blob.size,
  };
}

export async function run(plan: ToolPlan, ctx: ToolRunContext): Promise<ToolOutput> {
  if (plan.tool !== 'protect_pdf') throw new Error('Wrong tool');
  const src = ctx.files[plan.args.fileIndex];
  if (!src) throw new Error('PDF not found. Attach it again with +.');
  if (src.size > MAX_PROTECT_PDF_BYTES) throw new Error('PDF is too big. Max 50 MB.');
  const password = ctx.password || '';
  if (!password.trim()) {
    throw new Error('Enter a password in the box above and tap Start.');
  }

  ctx.onProgress('Protecting', 0, 1);
  const result = await protectPdfFile(src, password);
  ctx.onProgress('Protecting', 1, 1);
  return {
    kind: 'pdf',
    blob: result.blob,
    name: result.name,
    pages: 0,
    toast: 'PDF locked with password',
  };
}
