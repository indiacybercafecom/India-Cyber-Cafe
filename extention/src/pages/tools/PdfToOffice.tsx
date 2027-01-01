import { useState } from 'react';
import { IconRenderer } from '../../components/Icons';
import { showToast } from '../../components/Toast';
import { getToolSeoPage } from '../../utils/seoContent';
import { DropZone, PageHeader, PrivacyNote, ToolBreadcrumbs, ToolSeoMeta, downloadBlob, formatSize } from '../Tools';

type Target = 'docx' | 'xlsx' | 'pptx' | 'txt';
const TARGETS: [Target, string][] = [['docx', 'Word'], ['xlsx', 'Excel'], ['pptx', 'PowerPoint'], ['txt', 'Text']];
const HINT: Record<Target, string> = {
  docx: 'Text and lines of the PDF in an editable Word file.',
  xlsx: 'Tables and columns into Excel, one sheet per page.',
  pptx: 'Each page as a slide (picture). Works for scanned PDFs too.',
  txt: 'Only the text, as a .txt file.',
};

export default function PdfToOffice() {
  const [file, setFile] = useState<File | null>(null);
  const [target, setTarget] = useState<Target>('docx');
  const [pages, setPages] = useState('');
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<{ blob: Blob; name: string; pages: number } | null>(null);
  const [error, setError] = useState('');

  const pick = (files: File[]) => {
    const f = files.find(x => x.type === 'application/pdf' || /\.pdf$/i.test(x.name));
    if (!f) { showToast('Please choose a PDF file', 'error'); return; }
    setFile(f); setResult(null); setError('');
  };

  const convert = async () => {
    if (!file) return;
    setError(''); setResult(null); setBusy({ done: 0, total: 0 });
    try {
      const { pdfToOffice } = await import('../../utils/pdfToOffice');
      const { parsePages } = await import('../../utils/toolsIntent');
      const list = pages.trim() ? parsePages(pages).pages : 'all';
      if (list !== 'all' && !list.length) throw new Error('Type pages like 2-5 or 1,3');
      const out = await pdfToOffice(file, target, list, (done, total) => setBusy({ done, total }));
      setResult(out);
      showToast('File ready');
    } catch (e: any) {
      setError(e?.message || 'Could not convert this PDF.');
    } finally {
      setBusy(null);
    }
  };

  const seoPage = getToolSeoPage('/tools/pdf/pdf-to-word-excel-ppt')!;
  return (
    <div className="space-y-6 sm:space-y-8 max-w-4xl mx-auto">
      <ToolSeoMeta page={seoPage} />
      <ToolBreadcrumbs page={seoPage} />
      <PageHeader title={seoPage.heading} subtitle={seoPage.subtitle} />

      <DropZone
        accept="application/pdf,.pdf"
        label="Click to upload PDF / PDF अपलोड करें"
        hint="Tap to select or drag and drop"
        selectedText={file ? 'PDF Selected / PDF चुनी गई' : undefined}
        selectedSub={file ? `${file.name} (${formatSize(file.size)})` : undefined}
        changeText="Tap to change PDF"
        onFiles={pick}
      />

      {file && (
        <div className="rounded-2xl border border-line bg-white p-4 sm:p-6 shadow-sm space-y-4">
          <div>
            <p className="text-xs font-bold text-slate-500 mb-2">Convert to</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {TARGETS.map(([v, l]) => (
                <button key={v} type="button" disabled={!!busy} onClick={() => { setTarget(v); setResult(null); }}
                  className={`min-h-11 rounded-xl border text-sm font-semibold transition-colors ${target === v ? 'border-navy bg-navy text-white' : 'border-line bg-white text-navy hover:border-line-strong'}`}>
                  {l}
                </button>
              ))}
            </div>
            <p className="text-xs text-slate-500 mt-2">{HINT[target]}</p>
          </div>
          <div>
            <p className="text-xs font-bold text-slate-500 mb-2">Pages (empty = all)</p>
            <input value={pages} onChange={e => setPages(e.target.value.replace(/[^0-9,\-]/g, ''))} disabled={!!busy}
              className="w-full min-h-11 rounded-xl border border-line px-3 text-sm text-navy" placeholder="e.g. 2-5 or 1,3" aria-label="Pages" inputMode="numeric" />
          </div>
          <button type="button" className="btn-primary w-full" disabled={!!busy} onClick={convert}>
            <IconRenderer name={busy ? 'refresh' : 'file-text'} className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
            {busy ? `Converting ${busy.done}/${busy.total || '…'}` : `Convert to ${TARGETS.find(t => t[0] === target)![1]}`}
          </button>
          {error && <p className="text-sm text-status-danger text-center">{error}</p>}
        </div>
      )}

      {result && (
        <div className="flex items-center gap-3 p-3 bg-green-50 rounded-xl border border-green-200 text-sm min-w-0">
          <span className="w-10 h-10 rounded-xl bg-white border border-green-200 text-navy flex items-center justify-center shrink-0 text-[10px] font-bold uppercase">{result.name.split('.').pop()}</span>
          <span className="flex-1 min-w-0">
            <span className="block font-semibold text-navy truncate">{result.name}</span>
            <span className="block text-xs text-slate-500 tabular mt-0.5"><span className="text-green-600 font-bold">✓</span> {result.pages} page{result.pages > 1 ? 's' : ''} · {formatSize(result.blob.size)}</span>
          </span>
          <button type="button" onClick={() => downloadBlob(result.blob, result.name)} aria-label={`Download ${result.name}`}
            className="w-9 h-9 rounded-full bg-primary/10 text-navy flex items-center justify-center hover:bg-primary transition shrink-0"><IconRenderer name="download" className="w-4 h-4" /></button>
        </div>
      )}
      <PrivacyNote />
    </div>
  );
}
