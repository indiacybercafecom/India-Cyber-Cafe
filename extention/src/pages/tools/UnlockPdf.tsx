import { useEffect, useRef, useState } from 'react';
import { IconRenderer } from '../../components/Icons';
import { PdfViewerModal } from '../../components/PdfViewerModal';
import { showToast } from '../../components/Toast';
import { getToolSeoPage } from '../../utils/seoContent';
import { unlockPdfFile, type UnlockPdfResult } from '../../utils/tools/unlockPdf';
import {
  DropZone,
  PageHeader,
  PrivacyNote,
  ToolBreadcrumbs,
  ToolSeoMeta,
  downloadBlob,
  formatSize,
} from '../Tools';

export default function UnlockPdf() {
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<UnlockPdfResult | null>(null);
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
    const f = files.find(x => x.type === 'application/pdf' || /\.pdf$/i.test(x.name));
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

  const unlock = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!file) return;
    if (!password) {
      setError('Please enter the PDF password.');
      return;
    }
    abortRef.current?.abort();
    clearOutput();
    const controller = new AbortController();
    abortRef.current = controller;
    setProgress({ done: 0, total: 0 });
    try {
      const res = await unlockPdfFile(
        file,
        password,
        (done, total) => setProgress({ done, total }),
        controller.signal,
      );
      if (abortRef.current !== controller) return;
      setResult(res);
      showToast('PDF unlocked');
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      setError(err?.message || 'Could not unlock this PDF.');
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
  const seoPage = getToolSeoPage('/tools/pdf/unlock-pdf')!;

  return (
    <div className="space-y-6 sm:space-y-8 max-w-4xl mx-auto">
      <ToolSeoMeta page={seoPage} />
      <ToolBreadcrumbs page={seoPage} />
      <PageHeader title={seoPage.heading} subtitle={seoPage.subtitle} />

      <DropZone
        accept="application/pdf,.pdf"
        label="Click to upload locked PDF / लॉक PDF अपलोड करें"
        hint="Max 50 MB. Tap to select or drag and drop"
        selectedText={file ? 'PDF Selected / PDF चुनी गई' : undefined}
        selectedSub={file ? `${file.name} (${formatSize(file.size)})` : undefined}
        changeText="Tap to change PDF"
        onFiles={pick}
      />

      {file && (
        <form onSubmit={unlock} className="rounded-2xl border border-line bg-white p-4 sm:p-6 shadow-sm space-y-4">
          <div>
            <label htmlFor="unlock-password" className="block text-xs font-bold text-slate-500 mb-1.5">
              Current PDF password
            </label>
            <div className="relative">
              <input
                id="unlock-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={e => { setPassword(e.target.value); setError(''); setResult(null); }}
                disabled={busy}
                autoComplete="current-password"
                placeholder="Enter PDF password"
                className="w-full min-h-11 rounded-xl border border-line pl-3 pr-11 text-sm text-navy"
              />
              <button
                type="button"
                onClick={() => setShowPassword(v => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-surface-muted"
              >
                <IconRenderer name={showPassword ? 'eye-off' : 'eye'} className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex gap-2">
            <button type="submit" className="btn-primary flex-1" disabled={busy || !password}>
              <IconRenderer name={busy ? 'refresh' : 'unlock'} className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
              {busy
                ? progress!.total > 0
                  ? `Unlocking ${progress!.done}/${progress!.total}...`
                  : 'Unlocking...'
                : 'Unlock PDF'}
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
        </form>
      )}

      {result && !busy && (
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 bg-green-50 rounded-2xl border border-green-200 text-sm" role="status">
          <div className="flex items-start gap-2.5 min-w-0">
            <span className="text-green-600 font-bold text-lg leading-none mt-0.5 shrink-0">✓</span>
            <div className="min-w-0">
              <p className="font-bold text-navy break-all">{result.name}</p>
              <p className="text-xs text-slate-600 tabular mt-0.5">
                {result.pages} page{result.pages > 1 ? 's' : ''} · {formatSize(result.blob.size)}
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
