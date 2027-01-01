import { useState } from 'react';
import { IconRenderer } from '../../components/Icons';
import { showToast } from '../../components/Toast';
import { getToolSeoPage } from '../../utils/seoContent';
import { protectPdfFile, type ProtectPdfResult } from '../../utils/tools/protectPdf';
import {
  DropZone,
  PageHeader,
  PrivacyNote,
  ToolBreadcrumbs,
  ToolSeoMeta,
  downloadBlob,
  formatSize,
} from '../Tools';

export default function ProtectPdf() {
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ProtectPdfResult | null>(null);
  const [error, setError] = useState('');

  const pick = (files: File[]) => {
    const f = files.find(x => x.type === 'application/pdf' || /\.pdf$/i.test(x.name));
    if (!f) {
      showToast('Please choose a PDF file', 'error');
      return;
    }
    setFile(f);
    setResult(null);
    setError('');
  };

  const protect = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!file) return;
    if (!password.trim()) {
      setError('Please enter a password.');
      return;
    }
    if (confirmPassword && password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    setError('');
    setResult(null);
    try {
      const res = await protectPdfFile(file, password);
      setResult(res);
      showToast('PDF locked with password');
    } catch (err: any) {
      setError(err?.message || 'Could not protect this PDF.');
    } finally {
      setBusy(false);
    }
  };

  const seoPage = getToolSeoPage('/tools/pdf/protect-pdf')!;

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
        <form onSubmit={protect} className="rounded-2xl border border-line bg-white p-4 sm:p-6 shadow-sm space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="protect-password" className="block text-xs font-bold text-slate-500 mb-1.5">
                Set password
              </label>
              <div className="relative">
                <input
                  id="protect-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={e => { setPassword(e.target.value); setError(''); setResult(null); }}
                  disabled={busy}
                  autoComplete="new-password"
                  placeholder="Enter password"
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
            <div>
              <label htmlFor="protect-confirm" className="block text-xs font-bold text-slate-500 mb-1.5">
                Confirm password
              </label>
              <input
                id="protect-confirm"
                type={showPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={e => { setConfirmPassword(e.target.value); setError(''); setResult(null); }}
                disabled={busy}
                autoComplete="new-password"
                placeholder="Re-enter password"
                className="w-full min-h-11 rounded-xl border border-line px-3 text-sm text-navy"
              />
            </div>
          </div>

          <button type="submit" className="btn-primary w-full" disabled={busy || !password.trim()}>
            <IconRenderer name={busy ? 'refresh' : 'lock'} className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
            {busy ? 'Locking PDF...' : 'Protect PDF'}
          </button>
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
                Password protected · {formatSize(result.sizeAfter)}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="btn-primary w-full sm:w-auto"
            onClick={() => downloadBlob(result.blob, result.name)}
          >
            <IconRenderer name="download" className="w-4 h-4" /> Download
          </button>
        </div>
      )}

      <PrivacyNote />
    </div>
  );
}
