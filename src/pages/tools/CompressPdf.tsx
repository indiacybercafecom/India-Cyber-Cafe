import { useEffect, useRef, useState } from 'react';
import { IconRenderer } from '../../components/Icons';
import { PdfViewerModal } from '../../components/PdfViewerModal';
import { showToast } from '../../components/Toast';
import { getToolSeoPage } from '../../utils/seoContent';
import { compressPdfFile, type CompressPdfResult } from '../../utils/tools/compressPdf';
import type { CompressLevel } from '../../utils/tools/compressPdfShared';
import {
  DropZone,
  PageHeader,
  PrivacyNote,
  ToolBreadcrumbs,
  ToolSeoMeta,
  downloadBlob,
  formatSize,
} from '../Tools';

const LEVELS: Array<{ value: CompressLevel; label: string; hint: string }> = [
  { value: 'low', label: 'Best quality', hint: 'Smaller reduction, sharpest text' },
  { value: 'medium', label: 'Balanced', hint: 'Good quality and smaller size' },
  { value: 'high', label: 'Smallest size', hint: 'Maximum compression for upload limits' },
];

export default function CompressPdf() {
  const [file, setFile] = useState<File | null>(null);
  const [level, setLevel] = useState<CompressLevel>('medium');
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<CompressPdfResult | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [error, setError] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => {
    abortRef.current?.abort();
  }, []);

  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const clearOutput = () => {
    setResult(null);
    setError('');
    setProgress(null);
    setPreviewUrl(prev => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  };

  const pick = (files: File[]) => {
    const f = files.find(x => x.type === 'application/pdf' || x.name.toLowerCase().endsWith('.pdf'));
    if (!f) {
      showToast('Please choose a PDF file', 'error');
      return;
    }
    abortRef.current?.abort();
    abortRef.current = null;
    clearOutput();
    setFile(f);
  };

  const cancel = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setProgress(null);
    showToast('Cancelled');
  };

  const compress = async () => {
    if (!file) return;
    abortRef.current?.abort();
    clearOutput();
    const controller = new AbortController();
    abortRef.current = controller;
    setProgress({ done: 0, total: 0 });
    try {
      const res = await compressPdfFile(
        file,
        level,
        (done, total) => setProgress({ done, total }),
        controller.signal,
      );
      if (abortRef.current !== controller) return;
      setResult(res);
      showToast(res.keptOriginal ? 'PDF is already optimized' : `PDF ${res.savedPercent}% smaller`);
    } catch (e: any) {
      if (e?.name === 'AbortError') return;
      setError(e?.message || 'Could not compress this PDF.');
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setProgress(null);
      }
    }
  };

  const openPreview = () => {
    if (!result) return;
    setPreviewUrl(prev => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(result.blob);
    });
  };

  const closePreview = () => {
    setPreviewUrl(prev => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  };

  const busy = Boolean(progress);
  const progressPct =
    progress && progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0;
  const seoPage = getToolSeoPage('/tools/pdf/compress-pdf')!;
  const activeHint = LEVELS.find(l => l.value === level)?.hint || '';

  return (
    <div className="space-y-6 sm:space-y-8 max-w-4xl mx-auto">
      <ToolSeoMeta page={seoPage} />
      <ToolBreadcrumbs page={seoPage} />
      <PageHeader title={seoPage.heading} subtitle={seoPage.subtitle} />

      <DropZone
        accept="application/pdf,.pdf"
        label="Click to upload PDF / PDF अपलोड करें"
        hint="Max 50 MB. Tap to select or drag and drop"
        selectedText={file ? 'PDF Selected / PDF चुनी गई' : undefined}
        selectedSub={file ? `${file.name} (${formatSize(file.size)})` : undefined}
        changeText="Tap to change PDF"
        onFiles={pick}
      />

      {file && (
        <div className="rounded-2xl border border-line bg-white p-4 sm:p-6 shadow-sm space-y-4">
          <div>
            <p className="text-xs font-bold text-slate-500 mb-2">Compression level</p>
            <div className="grid grid-cols-3 gap-2">
              {LEVELS.map(opt => (
                <button
                  key={opt.value}
                  type="button"
                  disabled={busy}
                  aria-pressed={level === opt.value}
                  onClick={() => { setLevel(opt.value); clearOutput(); }}
                  className={`min-h-11 rounded-xl border px-2 text-xs sm:text-sm font-semibold transition-colors ${
                    level === opt.value
                      ? 'border-navy bg-navy text-white'
                      : 'border-line bg-white text-navy hover:border-line-strong'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <p className="text-xs text-slate-500 mt-1.5">{activeHint}</p>
          </div>

          <div className="flex gap-2">
            <button type="button" className="btn-primary flex-1" disabled={busy} onClick={compress}>
              <IconRenderer name={busy ? 'refresh' : 'minimize'} className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
              {busy
                ? progress!.total > 0
                  ? `Compressing ${progress!.done}/${progress!.total}...`
                  : 'Compressing...'
                : 'Compress PDF'}
            </button>
            {busy && (
              <button type="button" className="btn-outline" onClick={cancel}>
                Cancel
              </button>
            )}
          </div>

          {busy && progress && (
            <div className="space-y-1" role="status" aria-live="polite">
              <div className="h-2 w-full rounded-full bg-surface-muted overflow-hidden">
                <div
                  className="h-full bg-navy transition-all duration-150"
                  style={{ width: `${progress.total > 0 ? progressPct : 12}%` }}
                />
              </div>
              {progress.total > 0 && (
                <p className="text-xs text-slate-500 text-right tabular">{progressPct}%</p>
              )}
            </div>
          )}

          {error && <p className="text-sm text-status-danger text-center">{error}</p>}
        </div>
      )}

      {result && !busy && (
        <div className="rounded-2xl border border-green-200 bg-green-50 p-4 sm:p-6 shadow-sm space-y-4" role="status">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <span className="text-green-600 font-bold text-lg leading-none mt-0.5 shrink-0">✓</span>
              <div className="min-w-0">
                <p className="font-bold text-navy text-sm sm:text-base break-all">{result.name}</p>
                <p className="text-xs sm:text-sm text-slate-700 tabular">
                  {formatSize(result.sizeBefore)} → <span className="font-semibold text-navy">{formatSize(result.sizeAfter)}</span>
                  {result.savedPercent > 0 && (
                    <span className="ml-2 inline-flex items-center rounded-full bg-green-100 text-green-800 px-2 py-0.5 text-xs font-semibold">
                      {result.savedPercent}% smaller
                    </span>
                  )}
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  {result.pages} page{result.pages > 1 ? 's' : ''}
                </p>
              </div>
            </div>
            <div className="flex gap-2 w-full sm:w-auto">
              <button type="button" className="btn-outline flex-1 sm:flex-none" onClick={openPreview}>
                <IconRenderer name="eye" className="w-4 h-4" /> Preview
              </button>
              <button
                type="button"
                className="btn-primary flex-1 sm:flex-none"
                onClick={() => downloadBlob(result.blob, result.name)}
              >
                <IconRenderer name="download" className="w-4 h-4" /> Download
              </button>
            </div>
          </div>
          {result.warning && (
            <p className="text-xs sm:text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
              {result.warning}
            </p>
          )}
        </div>
      )}

      {previewUrl && result && (
        <PdfViewerModal
          title={result.name}
          sourceUrl={previewUrl}
          downloadUrl={previewUrl}
          onDownload={() => downloadBlob(result.blob, result.name)}
          onClose={closePreview}
        />
      )}

      <PrivacyNote />
    </div>
  );
}
