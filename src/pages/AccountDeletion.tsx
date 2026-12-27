import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { signOut } from 'firebase/auth';
import { AlertTriangle, Archive, CheckCircle2, Loader2, Lock, ShieldCheck, Trash2, UserX, X, XCircle, Circle } from 'lucide-react';
import { SEO } from '../components/SEO';
import { showToast } from '../components/Toast';
import { auth } from '../firebase';
import { useAuth } from '../hooks/useAuth';
import { AccountDeletionRequestView, AccountDeletionType } from '../types';
import {
  DELETION_CONFIRMATION_PHRASE,
  fetchDeletionStatus,
  getReauthMethod,
  reauthenticateForDeletion,
  retryDeletionRequest,
  submitDeletionRequest,
} from '../services/accountDeletionService';
import { clearAllDrafts } from '../utils/applyDraftStore';

const OPTIONS: Array<{
  type: AccountDeletionType;
  title: string;
  summary: string;
  deletes: string[];
  keeps: string;
}> = [
  {
    type: 'personal_data',
    title: 'Delete Personal Data',
    summary: 'Erase your personal details and uploads. Your login stays so you can keep using India Cyber Cafe.',
    deletes: [
      'Name, mobile number, profile photo and saved delivery address',
      'Documents uploaded with service applications and replies',
      'Custom print images, product reviews and review photos',
      'Call-back requests and Google Drive connection',
      'Name, email, phone and form details on past orders and applications',
    ],
    keeps: 'Your email and password / Google sign-in stay active.',
  },
  {
    type: 'account',
    title: 'Delete Account Permanently',
    summary: 'Everything in “Delete Personal Data”, plus your login account. This cannot be undone.',
    deletes: [
      'Everything listed under Delete Personal Data',
      'Your profile record and link between you and past orders/applications',
      'Your login (Firebase account) and every signed-in session',
    ],
    keeps: 'You will be signed out and cannot sign in with this account again.',
  },
];

const RETAINED = [
  { title: 'Invoices and tax records', detail: 'Kept 7 years (CGST Act, Section 36) with your name, email, phone and street address removed. State is kept for GST place of supply.' },
  { title: 'Payment metadata', detail: 'Razorpay payment and order IDs, amounts and dates kept 7 years for RBI reconciliation and fraud defence. No card numbers are ever stored.' },
  { title: 'Orders and service applications', detail: 'Kept in anonymized form (service, amount, status, dates) for the dispute period of up to 3 years.' },
  { title: 'This deletion request', detail: 'Ticket ID, your email and the result are kept 3 years as proof of compliance under the DPDP Act.' },
  { title: 'Security and email logs', detail: 'Server and email delivery logs rotate out automatically within 180 days.' },
];

const CONSEQUENCES = [
  'Deletion is irreversible. Deleted documents and photos cannot be recovered.',
  'You lose access to past order details, application documents and digital download links.',
  'Operators can no longer contact you about old applications or orders.',
  'Files you saved in your own Google Drive are not deleted; we only remove our access.',
  'Applications in progress or orders being delivered must finish first. We will tell you if any are open.',
];

const statusStyles: Record<string, string> = {
  pending: 'bg-status-warning-bg text-status-warning',
  processing: 'bg-status-info-bg text-status-info',
  completed: 'bg-status-success-bg text-status-success',
  failed: 'bg-status-danger-bg text-status-danger',
};
const statusLabel: Record<string, string> = {
  pending: 'Pending',
  processing: 'Processing',
  completed: 'Completed',
  failed: 'Failed',
};

function StepIcon({ status }: { status: string }) {
  if (status === 'done' || status === 'skipped') return <CheckCircle2 className="h-4 w-4 text-status-success shrink-0" aria-hidden="true" />;
  if (status === 'running') return <Loader2 className="h-4 w-4 text-status-info animate-spin shrink-0" aria-hidden="true" />;
  if (status === 'failed') return <XCircle className="h-4 w-4 text-status-danger shrink-0" aria-hidden="true" />;
  return <Circle className="h-4 w-4 text-slate-300 shrink-0" aria-hidden="true" />;
}

export function AccountDeletion({ preselect }: { preselect?: AccountDeletionType } = {}) {
  const { authUser, user, loading } = useAuth();
  const [request, setRequest] = useState<AccountDeletionRequestView | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusError, setStatusError] = useState('');
  const [selected, setSelected] = useState<AccountDeletionType | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [phrase, setPhrase] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [dialogError, setDialogError] = useState('');
  const [signedOutAfterDeletion, setSignedOutAfterDeletion] = useState(false);
  // Token kept in memory only, so status can still be polled after a permanent deletion signs the user out.
  const pollTokenRef = useRef<string | null>(null);

  const getToken = useCallback(async () => {
    if (auth.currentUser) {
      try {
        return await auth.currentUser.getIdToken();
      } catch {}
    }
    return pollTokenRef.current;
  }, []);

  const loadStatus = useCallback(async (silent = false) => {
    const token = await getToken();
    if (!token) return;
    if (!silent) setStatusLoading(true);
    const res = await fetchDeletionStatus(token);
    if (res.success) {
      setRequest(res.request);
      setStatusError('');
    } else if (!silent) {
      setStatusError(res.error || 'Could not load deletion status.');
    }
    if (!silent) setStatusLoading(false);
  }, [getToken]);

  useEffect(() => {
    if (authUser) void loadStatus();
  }, [authUser, loadStatus]);

  const active = request && (request.deletionStatus === 'pending' || request.deletionStatus === 'processing');

  // Poll while a request is running.
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => void loadStatus(true), 2500);
    return () => clearInterval(id);
  }, [active, loadStatus]);

  // Toast once when the request finishes.
  const lastStatusRef = useRef<string | null>(null);
  useEffect(() => {
    const st = request?.deletionStatus || null;
    if (lastStatusRef.current && st && lastStatusRef.current !== st) {
      if (st === 'completed') {
        showToast(request?.deletionType === 'account' ? 'Your account has been deleted.' : 'Your personal data has been deleted.', 'success');
        if (request?.deletionType === 'account') pollTokenRef.current = null;
      } else if (st === 'failed') {
        showToast('Deletion stopped with an error. You can retry below.', 'error');
      }
    }
    lastStatusRef.current = st;
  }, [request]);

  const openDialog = (type: AccountDeletionType) => {
    setSelected(type);
    setPassword('');
    setPhrase('');
    setAcknowledged(false);
    setDialogError('');
    setDialogOpen(true);
  };

  const reauthMethod = getReauthMethod(authUser);
  const canConfirm =
    phrase.trim() === DELETION_CONFIRMATION_PHRASE &&
    acknowledged &&
    !submitting &&
    (reauthMethod !== 'password' || password.length > 0);

  const handleConfirm = async () => {
    if (!selected || !auth.currentUser || !canConfirm) return;
    setSubmitting(true);
    setDialogError('');
    try {
      const token = await reauthenticateForDeletion(auth.currentUser, password);
      const res = await submitDeletionRequest(token, selected, phrase.trim());
      if (!res.success) {
        setDialogError(res.error || 'Could not submit the deletion request.');
        if (res.code === 'DUPLICATE_REQUEST') void loadStatus();
        return;
      }
      setPassword('');
      setDialogOpen(false);
      if (res.request) setRequest(res.request);
      lastStatusRef.current = 'pending';
      showToast('Request verified. Deletion has started.', 'success');
      if (selected === 'account') {
        // Sign out right away so no device keeps writing profile data while deletion runs.
        pollTokenRef.current = token;
        await clearAllDrafts().catch(() => {});
        await signOut(auth).catch(() => {});
        setSignedOutAfterDeletion(true);
      }
    } catch (err: any) {
      setDialogError(err?.message || 'Could not verify your identity. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetry = async () => {
    if (!auth.currentUser) {
      showToast('Please sign in again to retry.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const method = getReauthMethod(auth.currentUser);
      let token: string;
      if (method === 'google') {
        token = await reauthenticateForDeletion(auth.currentUser);
      } else {
        const pwd = window.prompt('Enter your current password to retry deletion');
        if (!pwd) return;
        token = await reauthenticateForDeletion(auth.currentUser, pwd);
      }
      const res = await retryDeletionRequest(token);
      if (!res.success) {
        showToast(res.error || 'Could not retry the request.', 'error');
        return;
      }
      showToast('Retrying deletion…', 'info');
      setRequest((r) => (r ? { ...r, deletionStatus: 'pending', lastError: '' } : r));
      lastStatusRef.current = 'pending';
      if (request?.deletionType === 'account') {
        pollTokenRef.current = token;
        await signOut(auth).catch(() => {});
        setSignedOutAfterDeletion(true);
      }
    } catch (err: any) {
      showToast(err?.message || 'Could not verify your identity.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const showStatusOnly = signedOutAfterDeletion && request;
  const isStaff = user?.role === 'admin' || user?.role === 'operator';

  return (
    <>
      <SEO
        title="Delete Your Data or Account - India Cyber Cafe"
        description="Delete your personal data or permanently delete your India Cyber Cafe account. See what is deleted, what is kept for legal reasons, and track your request."
        url={`https://b.indiacybercafe.com${preselect === "account" ? "/account/delete-account" : preselect === "personal_data" ? "/account/delete-data" : "/account/delete"}`}
        keywords="delete account, delete personal data, right to erasure, DPDP, India Cyber Cafe"
      />

      <div className="max-w-5xl mx-auto py-8 sm:py-10 px-4 sm:px-6">
        <nav aria-label="Breadcrumb" className="mb-6 flex flex-wrap items-center gap-2 text-xs text-slate-500">
          <Link to="/" className="hover:text-primary transition">Home</Link>
          <span>/</span>
          <Link to="/privacy-request" className="hover:text-primary transition">Privacy Requests</Link>
          <span>/</span>
          <span className="font-semibold text-navy">Data & Account Deletion</span>
        </nav>

        <header className="mb-8 space-y-3">
          <div className="inline-flex items-center gap-2 rounded-xl bg-primary/10 px-3.5 py-1 text-xs font-bold text-navy">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            <span>DPDP Act · Right to Erasure</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold text-navy">Data & Account Deletion</h1>
          <p className="text-sm sm:text-base text-ink-muted leading-relaxed max-w-2xl">
            Choose whether to erase your personal data and keep your login, or delete your account permanently. We confirm your identity before anything is deleted.
          </p>
        </header>

        {/* Status of the latest request */}
        {request && (
          <section aria-live="polite" className="mb-8 rounded-2xl bg-white border border-line shadow-sm p-5 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-ink-muted">Ticket <span className="font-mono text-navy">{request.ticketId}</span></p>
                <h2 className="text-lg font-bold text-navy">
                  {request.deletionType === 'account' ? 'Delete Account Permanently' : 'Delete Personal Data'}
                </h2>
              </div>
              <span className={`self-start sm:self-auto px-3 py-1 rounded-full text-xs font-bold ${statusStyles[request.deletionStatus] || ''}`}>
                {statusLabel[request.deletionStatus] || request.deletionStatus}
              </span>
            </div>

            <div>
              <div className="flex justify-between text-xs text-ink-muted mb-1">
                <span>Progress</span>
                <span className="tabular">{request.progress}%</span>
              </div>
              <div className="h-2 rounded-full bg-surface-muted overflow-hidden" role="progressbar" aria-valuenow={request.progress} aria-valuemin={0} aria-valuemax={100}>
                <div
                  className={`h-full transition-all duration-500 ${request.deletionStatus === 'failed' ? 'bg-status-danger' : request.deletionStatus === 'completed' ? 'bg-status-success' : 'bg-primary'}`}
                  style={{ width: `${Math.max(3, request.progress)}%` }}
                />
              </div>
            </div>

            <ol className="space-y-2">
              {request.steps.map((s) => (
                <li key={s.key} className="flex items-start gap-2 text-sm">
                  <StepIcon status={s.status} />
                  <div className="min-w-0">
                    <p className="text-ink-strong">{s.label}</p>
                    {s.detail && <p className="text-xs text-ink-muted">{s.detail}</p>}
                  </div>
                </li>
              ))}
            </ol>

            {request.deletionStatus === 'failed' && (
              <div className="rounded-xl bg-status-danger-bg p-4 text-sm text-status-danger space-y-3">
                <p className="flex items-start gap-2"><AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" /> {request.lastError}</p>
                <p className="text-xs">Nothing is lost by retrying: finished steps are skipped. Our team has also been alerted.</p>
                {auth.currentUser ? (
                  <button type="button" onClick={handleRetry} disabled={submitting} className="btn-primary px-5 py-2 text-sm rounded-xl disabled:opacity-60">
                    {submitting ? 'Verifying…' : 'Retry deletion'}
                  </button>
                ) : (
                  <Link to="/login?redirect=/account/delete" className="btn-primary inline-block px-5 py-2 text-sm rounded-xl">Sign in to retry</Link>
                )}
              </div>
            )}

            {request.deletionStatus === 'completed' && (
              <div className="rounded-xl bg-status-success-bg p-4 text-sm text-status-success flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  {request.deletionType === 'account'
                    ? 'Your account has been permanently deleted. A confirmation email has been sent. You have been signed out.'
                    : 'Your personal data has been deleted. A confirmation email has been sent. Your login is still active.'}
                </span>
              </div>
            )}

            {active && (
              <p className="text-xs text-ink-muted flex items-center gap-2">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Working on it. You can keep this page open; it updates by itself.
              </p>
            )}
          </section>
        )}

        {statusError && !request && (
          <div className="mb-6 rounded-xl bg-status-warning-bg text-status-warning text-sm p-4 flex items-center justify-between gap-3">
            <span>{statusError}</span>
            <button type="button" onClick={() => void loadStatus()} className="font-semibold underline">Try again</button>
          </div>
        )}

        {showStatusOnly ? null : loading ? (
          <div className="rounded-2xl bg-white border border-line p-10 text-center text-ink-muted">
            <Loader2 className="h-6 w-6 animate-spin mx-auto" aria-hidden="true" />
          </div>
        ) : !authUser ? (
          <section className="rounded-2xl bg-white border border-line shadow-sm p-6 sm:p-8 text-center space-y-4">
            <Lock className="h-10 w-10 text-navy mx-auto" aria-hidden="true" />
            <h2 className="text-xl font-bold text-navy">Sign in to delete your data</h2>
            <p className="text-sm text-ink-muted max-w-md mx-auto">
              For your security, deletion is only available to the signed-in account owner. If you do not have an account, use the privacy request form instead.
            </p>
            <div className="flex flex-col sm:flex-row justify-center gap-3">
              <Link to={`/login?redirect=${encodeURIComponent(preselect === "account" ? "/account/delete-account" : preselect === "personal_data" ? "/account/delete-data" : "/account/delete")}`} className="btn-primary px-6 py-2.5 rounded-xl text-sm">Sign in</Link>
              <Link to="/privacy-request" className="px-6 py-2.5 rounded-xl text-sm font-semibold border border-line text-navy hover:bg-surface-muted">Privacy request form</Link>
            </div>
          </section>
        ) : (
          <>
            {isStaff && (
              <div className="mb-6 rounded-xl bg-status-warning-bg text-status-warning text-sm p-4">
                Staff accounts (admin/operator) cannot be deleted here. Ask the super admin to remove your role first.
              </div>
            )}

            <section className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6 mb-10">
              {(preselect ? [...OPTIONS].sort((a, b) => (a.type === preselect ? -1 : b.type === preselect ? 1 : 0)) : OPTIONS).map((opt) => (
                <article
                  key={opt.type}
                  aria-current={preselect === opt.type ? 'true' : undefined}
                  className={`rounded-2xl bg-white border shadow-sm p-5 sm:p-6 flex flex-col ${opt.type === 'account' ? 'border-status-danger/30' : 'border-line'} ${preselect === opt.type ? 'ring-2 ring-primary' : ''} ${preselect && preselect !== opt.type ? 'opacity-80' : ''}`}
                >
                  <div className="flex items-center gap-3 mb-3">
                    <div className={`flex h-10 w-10 items-center justify-center rounded-xl ${opt.type === 'account' ? 'bg-status-danger-bg text-status-danger' : 'bg-primary/10 text-primary-dark'}`}>
                      {opt.type === 'account' ? <UserX className="h-5 w-5" aria-hidden="true" /> : <Trash2 className="h-5 w-5" aria-hidden="true" />}
                    </div>
                    <h2 className="text-lg font-bold text-navy">{opt.title}</h2>
                  </div>
                  <p className="text-sm text-ink-muted mb-4">{opt.summary}</p>
                  <p className="text-xs font-bold text-ink-strong mb-2">What gets deleted</p>
                  <ul className="space-y-1.5 text-sm text-ink-strong mb-4">
                    {opt.deletes.map((d) => (
                      <li key={d} className="flex gap-2"><Trash2 className="h-4 w-4 mt-0.5 text-ink-muted shrink-0" aria-hidden="true" />{d}</li>
                    ))}
                  </ul>
                  <p className="text-xs text-ink-muted mb-5">{opt.keeps}</p>
                  <button
                    type="button"
                    onClick={() => openDialog(opt.type)}
                    disabled={Boolean(active) || isStaff || statusLoading}
                    className={`mt-auto w-full py-3 rounded-xl text-sm font-bold transition disabled:opacity-50 disabled:cursor-not-allowed ${
                      opt.type === 'account' ? 'bg-status-danger text-white hover:bg-red-800' : 'btn-primary'
                    }`}
                  >
                    {active ? 'A request is in progress' : opt.title}
                  </button>
                </article>
              ))}
            </section>
          </>
        )}

        <section className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
          <div className="rounded-2xl bg-white border border-line shadow-sm p-5 sm:p-6">
            <h2 className="text-lg font-bold text-navy flex items-center gap-2 mb-4"><Archive className="h-5 w-5" aria-hidden="true" /> What we keep for legal reasons</h2>
            <ul className="space-y-3">
              {RETAINED.map((r) => (
                <li key={r.title} className="text-sm">
                  <p className="font-semibold text-ink-strong">{r.title}</p>
                  <p className="text-ink-muted">{r.detail}</p>
                </li>
              ))}
            </ul>
            <p className="text-xs text-ink-muted mt-4">
              Full details: <Link to="/legal/privacy" className="text-navy underline">Privacy Policy</Link>.
            </p>
          </div>
          <div className="rounded-2xl bg-white border border-line shadow-sm p-5 sm:p-6">
            <h2 className="text-lg font-bold text-navy flex items-center gap-2 mb-4"><AlertTriangle className="h-5 w-5 text-status-warning" aria-hidden="true" /> Before you continue</h2>
            <ul className="space-y-2.5">
              {CONSEQUENCES.map((c) => (
                <li key={c} className="flex gap-2 text-sm text-ink-strong"><AlertTriangle className="h-4 w-4 mt-0.5 text-status-warning shrink-0" aria-hidden="true" />{c}</li>
              ))}
            </ul>
            <p className="text-xs text-ink-muted mt-4">
              Questions? Write to <a href="mailto:icc@indiacybercafe.com" className="text-navy underline">icc@indiacybercafe.com</a> or use the <Link to="/privacy-request" className="text-navy underline">privacy request form</Link>.
            </p>
          </div>
        </section>
      </div>

      {dialogOpen && selected && (
        <div className="fixed inset-0 app-safe-inset z-[2000] flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4" role="dialog" aria-modal="true" aria-labelledby="delete-dialog-title">
          <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl shadow-lg max-h-[92vh] overflow-y-auto">
            <div className="p-5 sm:p-6 border-b border-line flex items-start justify-between gap-3">
              <div>
                <h3 id="delete-dialog-title" className="text-lg font-bold text-navy">
                  {selected === 'account' ? 'Delete account permanently?' : 'Delete your personal data?'}
                </h3>
                <p className="text-xs text-ink-muted mt-1">This cannot be undone.</p>
              </div>
              <button type="button" onClick={() => !submitting && setDialogOpen(false)} className="p-2 rounded-full hover:bg-surface-muted text-ink-muted" aria-label="Close">
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="p-5 sm:p-6 space-y-5 text-sm">
              <div className="space-y-2">
                <p className="font-bold text-ink-strong">1. Confirm it’s you</p>
                {reauthMethod === 'password' && (
                  <>
                    <label htmlFor="del-password" className="block text-xs font-semibold text-ink-muted">Current password for {authUser?.email}</label>
                    <input
                      id="del-password"
                      type="password"
                      autoComplete="current-password"
                      className="input-field"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      disabled={submitting}
                    />
                  </>
                )}
                {reauthMethod === 'google' && (
                  <p className="text-ink-muted">A Google window will open when you press the button below. Choose <strong>{authUser?.email}</strong>.</p>
                )}
                {reauthMethod === 'unsupported' && (
                  <p className="text-status-warning">Your sign-in method can’t be re-checked here. Sign out, sign in again, then return to this page within 5 minutes.</p>
                )}
              </div>

              <div className="space-y-2">
                <label htmlFor="del-phrase" className="block font-bold text-ink-strong">
                  2. Type <span className="font-mono text-status-danger">{DELETION_CONFIRMATION_PHRASE}</span> to confirm
                </label>
                <input
                  id="del-phrase"
                  type="text"
                  autoComplete="off"
                  autoCapitalize="characters"
                  className="input-field font-mono"
                  value={phrase}
                  onChange={(e) => setPhrase(e.target.value)}
                  disabled={submitting}
                />
              </div>

              <label className="flex items-start gap-2 text-ink-strong">
                <input type="checkbox" className="mt-1" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} disabled={submitting} />
                <span>
                  I understand this is irreversible and that I will lose access to my order details, uploaded documents and download links.
                  {selected === 'account' && ' I will be signed out and my login will be deleted.'}
                </span>
              </label>

              {dialogError && (
                <p className="rounded-xl bg-status-danger-bg text-status-danger p-3 flex items-start gap-2" role="alert">
                  <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" /> {dialogError}
                </p>
              )}
            </div>

            <div className="p-5 sm:p-6 border-t border-line flex flex-col-reverse sm:flex-row gap-3 sm:justify-end">
              <button type="button" onClick={() => setDialogOpen(false)} disabled={submitting} className="px-5 py-2.5 rounded-xl border border-line font-semibold text-ink-strong hover:bg-surface-muted">
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                disabled={!canConfirm || reauthMethod === 'unsupported'}
                className="px-5 py-2.5 rounded-xl bg-status-danger text-white font-bold hover:bg-red-800 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                {submitting ? 'Verifying…' : selected === 'account' ? 'Delete my account' : 'Delete my personal data'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
