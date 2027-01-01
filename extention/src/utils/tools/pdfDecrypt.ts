/**
 * Real PDF decrypt (keeps text, links, vectors, size) using @cantoo/pdf-lib.
 * Returns null when the encryption type is not supported, so callers can fall
 * back to the page-image method. Wrong password -> error named PasswordException.
 */
export async function decryptPdf(bytes: ArrayBuffer, password: string): Promise<Uint8Array | null> {
  const { PDFDocument } = await import('@cantoo/pdf-lib');
  let src: any;
  try {
    src = await PDFDocument.load(new Uint8Array(bytes.slice(0)), { password, ignoreEncryption: false } as any);
  } catch (err: any) {
    if (/password/i.test(err?.message || '')) {
      const e = new Error('Wrong password. Please try again.');
      e.name = 'PasswordException';
      throw e;
    }
    return null; // unsupported encryption or broken file -> caller falls back
  }
  try {
    // copy into a fresh document so no /Encrypt or broken xref is left behind
    const out = await PDFDocument.create();
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach((p: any) => out.addPage(p));
    return await out.save();
  } catch {
    return null;
  }
}
