/**
 * Minimal, dependency-free PDF writer: one JPEG image per page.
 * Images are re-encoded to JPEG through a canvas so PNG/WebP/GIF all work.
 */
export type PdfPageSize = 'fit' | 'a4';
export type PdfOrientation = 'auto' | 'portrait' | 'landscape';

interface JpegPage {
  bytes: Uint8Array;
  width: number;
  height: number;
}

async function loadImage(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  } finally {
    // Revoked after decode; the decoded bitmap stays usable for drawImage.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

async function toJpeg(file: File, maxSide = 2480, quality = 0.9): Promise<JpegPage> {
  const img = await loadImage(file);
  let w = img.naturalWidth;
  let h = img.naturalHeight;
  const scale = Math.min(1, maxSide / Math.max(w, h));
  w = Math.max(1, Math.round(w * scale));
  h = Math.max(1, Math.round(h * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas not supported on this device.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const blob: Blob = await new Promise((resolve, reject) =>
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Could not convert image.'))), 'image/jpeg', quality)
  );
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width: w, height: h };
}

export async function imagesToPdf(files: File[], pageSize: PdfPageSize = 'a4', orientation: PdfOrientation | PdfOrientation[] = 'auto'): Promise<Blob> {
  const pages: JpegPage[] = [];
  for (const f of files) pages.push(await toJpeg(f));

  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (data: Uint8Array | string) => {
    const bytes = typeof data === 'string' ? enc.encode(data) : data;
    chunks.push(bytes);
    length += bytes.length;
  };

  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  // Object numbering: 1 catalog, 2 pages, then per page: page, content, image.
  const pageObjNums = pages.map((_, i) => 3 + i * 3);
  const beginObj = (n: number) => { offsets[n] = length; push(`${n} 0 obj\n`); };

  beginObj(1);
  push('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  beginObj(2);
  push(`<< /Type /Pages /Kids [${pageObjNums.map(n => `${n} 0 R`).join(' ')}] /Count ${pages.length} >>\nendobj\n`);

  const A4W = 595.28, A4H = 841.89, MARGIN = 24;
  pages.forEach((p, i) => {
    const pageNum = pageObjNums[i];
    const contentNum = pageNum + 1;
    const imgNum = pageNum + 2;
    let pw: number, ph: number, dw: number, dh: number, dx: number, dy: number;
    if (pageSize === 'fit') {
      pw = p.width * 0.75; ph = p.height * 0.75; // px at 96dpi -> pt
      dw = pw; dh = ph; dx = 0; dy = 0;
    } else {
      const o = Array.isArray(orientation) ? orientation[i] ?? 'auto' : orientation;
      const landscape = o === 'auto' ? p.width > p.height : o === 'landscape';
      pw = landscape ? A4H : A4W; ph = landscape ? A4W : A4H;
      const s = Math.min((pw - MARGIN * 2) / p.width, (ph - MARGIN * 2) / p.height);
      dw = p.width * s; dh = p.height * s;
      dx = (pw - dw) / 2; dy = (ph - dh) / 2;
    }
    const content = `q\n${dw.toFixed(2)} 0 0 ${dh.toFixed(2)} ${dx.toFixed(2)} ${dy.toFixed(2)} cm\n/Im${i} Do\nQ\n`;

    beginObj(pageNum);
    push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw.toFixed(2)} ${ph.toFixed(2)}] /Resources << /XObject << /Im${i} ${imgNum} 0 R >> >> /Contents ${contentNum} 0 R >>\nendobj\n`);
    beginObj(contentNum);
    push(`<< /Length ${enc.encode(content).length} >>\nstream\n${content}endstream\nendobj\n`);
    beginObj(imgNum);
    push(`<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.bytes.length} >>\nstream\n`);
    push(p.bytes);
    push('\nendstream\nendobj\n');
  });

  const total = 3 + pages.length * 3;
  const xrefStart = length;
  let xref = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let n = 1; n < total; n++) xref += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
  push(xref);
  push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);

  return new Blob(chunks as BlobPart[], { type: 'application/pdf' });
}
