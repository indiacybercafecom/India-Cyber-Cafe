import { useCallback, useEffect, useState } from 'react';
import { auth as firebaseAuth } from '../firebase';
import { IconRenderer } from './Icons';
import { showToast } from './Toast';
import { setCachedToolsConfig } from '../utils/toolsConfig';

interface AdminToolsConfig {
  geminiEnabled: boolean;
  ilovepdfEnabled: boolean;
  updatedAt: number;
  updatedBy?: string;
}

interface AdminToolsEnv {
  geminiKeySet: boolean;
  ilovepdfPublicKeySet: boolean;
  ilovepdfSecretKeySet: boolean;
}

function formatUpdatedAt(ms: number): string {
  if (!ms) return 'Default (not changed yet)';
  try {
    return new Date(ms).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return new Date(ms).toISOString();
  }
}

function ToggleSwitch({
  checked,
  disabled,
  label,
  onToggle,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onToggle}
      className={`relative inline-flex h-8 w-14 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 ${
        checked ? 'bg-status-success' : 'bg-slate-300'
      }`}
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow transition-transform duration-200 ${
          checked ? 'translate-x-6' : 'translate-x-0.5'
        }`}
      />
    </button>
  );
}

export function AdminToolsSettings() {
  const [config, setConfig] = useState<AdminToolsConfig | null>(null);
  const [env, setEnv] = useState<AdminToolsEnv | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<'geminiEnabled' | 'ilovepdfEnabled' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const idToken = await firebaseAuth.currentUser?.getIdToken();
      if (!idToken) {
        setError('Please sign in again to manage tools settings.');
        return;
      }
      const res = await fetch('/api/admin/tools/config', {
        headers: { Authorization: `Bearer ${idToken}` },
        cache: 'no-store',
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success || !data?.config) {
        setError(data?.error || 'Could not load tools settings.');
        return;
      }
      setConfig(data.config);
      setEnv(data.env || null);
      setCachedToolsConfig(data.config);
    } catch (err: any) {
      setError(err?.message || 'Could not load tools settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const handleToggle = async (key: 'geminiEnabled' | 'ilovepdfEnabled') => {
    if (!config || savingKey) return;
    const nextValue = !config[key];
    const idToken = await firebaseAuth.currentUser?.getIdToken();
    if (!idToken) {
      showToast('Please sign in again.', 'error');
      return;
    }

    setSavingKey(key);
    try {
      const res = await fetch('/api/admin/tools/config', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ [key]: nextValue }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success || !data?.config) {
        showToast(data?.error || 'Could not update setting.', 'error');
        return;
      }
      setConfig(data.config);
      setEnv(data.env || null);
      setCachedToolsConfig(data.config);
      const label = key === 'geminiEnabled' ? 'Gemini API' : 'iLovePDF API';
      showToast(`${label} turned ${nextValue ? 'ON' : 'OFF'}.`, nextValue ? 'success' : 'info');
    } catch (err: any) {
      showToast(err?.message || 'Could not update setting.', 'error');
    } finally {
      setSavingKey(null);
    }
  };

  if (loading && !config) {
    return (
      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-8 flex items-center justify-center gap-3 text-sm text-ink-muted">
        <IconRenderer name="refresh" className="w-4 h-4 animate-spin text-navy" />
        Loading tools API controls…
      </div>
    );
  }

  if (error && !config) {
    return (
      <div className="bg-white rounded-2xl border border-red-100 shadow-sm p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <IconRenderer name="alert-triangle" className="w-5 h-5 text-status-danger shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-navy text-sm">Could not load tools settings</p>
            <p className="text-xs text-ink-muted mt-0.5">{error}</p>
          </div>
        </div>
        <button type="button" onClick={() => void loadConfig()} className="btn-outline shrink-0">
          Retry
        </button>
      </div>
    );
  }

  const geminiOn = Boolean(config?.geminiEnabled);
  const ilovepdfOn = Boolean(config?.ilovepdfEnabled);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-navy">Tools API Controls</h2>
          <p className="text-sm text-ink-muted mt-0.5">
            Instantly block or allow external API requests. Local browser tools always keep working.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadConfig()}
          disabled={loading || Boolean(savingKey)}
          className="btn-outline shrink-0 self-start sm:self-auto"
        >
          <IconRenderer name="refresh" className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Gemini Toggle Card */}
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${geminiOn ? 'bg-status-success-bg text-status-success' : 'bg-slate-100 text-slate-500'}`}>
                <IconRenderer name="bolt" className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-bold text-navy text-base">Gemini AI</h3>
                  <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                    geminiOn ? 'bg-status-success-bg text-status-success' : 'bg-status-danger-bg text-status-danger'
                  }`}>
                    {geminiOn ? 'ON' : 'OFF'}
                  </span>
                </div>
                <p className="text-xs text-ink-muted mt-1 leading-relaxed">
                  Used as fallback in Tools chat and complex <span className="font-semibold text-navy">/ilovepdf</span> command parsing. When OFF, zero requests go to Gemini API.
                </p>
              </div>
            </div>
            <div className="flex flex-col items-center gap-1 shrink-0">
              <ToggleSwitch
                checked={geminiOn}
                disabled={Boolean(savingKey)}
                label="Toggle Gemini API"
                onToggle={() => void handleToggle('geminiEnabled')}
              />
              <span className="text-[11px] font-semibold text-ink-muted">
                {savingKey === 'geminiEnabled' ? 'Saving…' : geminiOn ? 'On' : 'Off'}
              </span>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
            <span className="text-ink-muted">Server API key</span>
            <span className={`font-semibold ${env?.geminiKeySet ? 'text-status-success' : 'text-status-warning'}`}>
              {env?.geminiKeySet ? 'Configured' : 'Not set'}
            </span>
          </div>
        </div>

        {/* iLovePDF Toggle Card */}
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${ilovepdfOn ? 'bg-status-success-bg text-status-success' : 'bg-slate-100 text-slate-500'}`}>
                <IconRenderer name="file-text" className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-bold text-navy text-base">iLovePDF API</h3>
                  <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                    ilovepdfOn ? 'bg-status-success-bg text-status-success' : 'bg-status-danger-bg text-status-danger'
                  }`}>
                    {ilovepdfOn ? 'ON' : 'OFF'}
                  </span>
                </div>
                <p className="text-xs text-ink-muted mt-1 leading-relaxed">
                  Controls all <span className="font-semibold text-navy">/ilovepdf</span> PDF, Image, and Signature API calls. When OFF, all API requests are blocked immediately.
                </p>
              </div>
            </div>
            <div className="flex flex-col items-center gap-1 shrink-0">
              <ToggleSwitch
                checked={ilovepdfOn}
                disabled={Boolean(savingKey)}
                label="Toggle iLovePDF API"
                onToggle={() => void handleToggle('ilovepdfEnabled')}
              />
              <span className="text-[11px] font-semibold text-ink-muted">
                {savingKey === 'ilovepdfEnabled' ? 'Saving…' : ilovepdfOn ? 'On' : 'Off'}
              </span>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
            <span className="text-ink-muted">Server API keys</span>
            <span className={`font-semibold ${env?.ilovepdfPublicKeySet ? 'text-status-success' : 'text-status-warning'}`}>
              {env?.ilovepdfPublicKeySet
                ? (env.ilovepdfSecretKeySet ? 'Configured' : 'Public key set')
                : 'Not set'}
            </span>
          </div>
        </div>
      </div>

      {/* Local-only guarantee + last updated */}
      <div className="bg-surface-muted/70 rounded-2xl border border-slate-200/80 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <IconRenderer name="shield-check" className="w-5 h-5 text-status-success shrink-0 mt-0.5" />
          <div className="text-xs text-navy leading-relaxed">
            <span className="font-bold">Local Tools: Always ON.</span>{' '}
            <span className="text-ink-muted">
              Edit PDF, Edit Image, Merge, Split, Compress, PDF to Image, PDF to Office, Protect, Unlock, and Images to PDF run 100% locally in the browser even when both APIs are OFF.
            </span>
          </div>
        </div>
        {config && (
          <div className="text-[11px] text-ink-muted shrink-0 sm:text-right">
            <div>Updated: {formatUpdatedAt(config.updatedAt)}</div>
            {config.updatedBy && <div className="truncate max-w-[200px]">By: {config.updatedBy}</div>}
          </div>
        )}
      </div>
    </div>
  );
}
