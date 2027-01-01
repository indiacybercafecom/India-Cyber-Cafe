/**
 * Pure PDF writer shared by compressPdf (worker + main-thread fallback).
 * Writes a minimal, valid PDF-1.4 with one DCTDecode (JPEG) image per page,
 * preserving each page's original width/height in PDF points.
 */
export type CompressLevel = 'low' | 'medium' | 'high';

export interface CompressPreset {
  scale: number;
  maxSide: number;
  quality: number;
}

export const COMPRESS_PRESETS: Record<CompressLevel, CompressPreset> = {
  low: { scale: 1.8, maxSide: 2200, quality: 0.80 },
  medium: { scale: 1.35, maxSide: 1650, quality: 0.62 },
  high: { scale: 1.0, maxSide: 1200, quality: 0.42 },
};

export interface CompressedPdfPage {
  bytes: Uint8Array;
  width: number;
  height: number;
  /** Original PDF page width in points (72 DPI). */
  pw: number;
  /** Original PDF page height in points (72 DPI). */
  ph: number;
}

export function buildPdfBytes(pages: CompressedPdfPage[]): Uint8Array {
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
  const pageObjNums = pages.map((_, i) => 3 + i * 3);
  const beginObj = (n: number) => {
    offsets[n] = length;
    push(`${n} 0 obj\n`);
  };

  beginObj(1);
  push('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  beginObj(2);
  push(`<< /Type /Pages /Kids [${pageObjNums.map(n => `${n} 0 R`).join(' ')}] /Count ${pages.length} >>\nendobj\n`);

  pages.forEach((p, i) => {
    const pageNum = pageObjNums[i];
    const contentNum = pageNum + 1;
    const imgNum = pageNum + 2;
    const content = `q\n${p.pw.toFixed(2)} 0 0 ${p.ph.toFixed(2)} 0 0 cm\n/Im${i} Do\nQ\n`;

    beginObj(pageNum);
    push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${p.pw.toFixed(2)} ${p.ph.toFixed(2)}] /Resources << /XObject << /Im${i} ${imgNum} 0 R >> >> /Contents ${contentNum} 0 R >>\nendobj\n`
    );
    beginObj(contentNum);
    push(`<< /Length ${enc.encode(content).length} >>\nstream\n${content}endstream\nendobj\n`);
    beginObj(imgNum);
    push(
      `<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.bytes.length} >>\nstream\n`
    );
    push(p.bytes);
    push('\nendstream\nendobj\n');
  });

  const total = 3 + pages.length * 3;
  const xrefStart = length;
  let xref = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let n = 1; n < total; n++) {
    xref += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
  }
  push(xref);
  push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.byteLength;
  }
  return out;
}
