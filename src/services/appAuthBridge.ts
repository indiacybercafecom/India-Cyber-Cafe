/**
 * Android WebView session handoff.
 *
 * Native Firebase sign-in does NOT sign in the Firebase JS SDK inside the WebView, so
 * the app hands the website either the one-time exchange code (preferred) or the
 * Firebase custom token through JavaScript (never a URL). The website then calls
 * signInWithCustomToken() on its own Firebase Web SDK instance; the existing
 * onAuthStateChanged listener (useAuth) updates profile and UI.
 *
 * Supported entry points (any one is enough):
 *  1. Pull: native JS interface `window.AndroidAuthBridge` with
 *       getPendingAuthCode(): string | null        (preferred; website redeems it)
 *       getPendingCustomToken(): string | null     (alternative)
 *     Called once on page load and whenever the page becomes visible again.
 *  2. Push: app runs evaluateJavascript(
 *       "window.ICCAppAuth.redeemCode('<code>')"  or
 *       "window.ICCAppAuth.signInWithCustomToken('<token>')")
 *     Both return a Promise; result JSON is also sent to AndroidAuthBridge.onAuthResult(json).
 *  3. Event: window.dispatchEvent(new CustomEvent('icc-app-auth', { detail: { code } | { customToken } }))
 *
 * Tokens are only held in memory for the duration of the call; nothing is written to
 * localStorage/sessionStorage and nothing token-related is logged.
 */
import { signInWithCustomToken } from 'firebase/auth';
import { auth } from '../firebase';
import { ensureUserProfile } from './authService';

type AuthResult = { ok: boolean; uid?: string; email?: string | null; error?: string; source: string };

declare global {
  interface Window {
    AndroidAuthBridge?: {
      getPendingAuthCode?: () => string | null | undefined;
      getPendingCustomToken?: () => string | null | undefined;
      onAuthResult?: (json: string) => void;
    };
    ICCAppAuth?: {
      redeemCode: (code: string) => Promise<AuthResult>;
      signInWithCustomToken: (token: string) => Promise<AuthResult>;
      status: () => { signedIn: boolean; uid: string | null };
    };
  }
}

const CODE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
let inFlight: Promise<AuthResult> | null = null;

function log(event: string, fields: Record<string, unknown> = {}) {
  console.info(`[appAuthBridge] ${event}`, fields);
}

const STEP_TIMEOUT_MS = 15000;

function stage(name: string, fields: Record<string, unknown> = {}) {
  console.info('[appAuthBridge] stage', name, fields);
}

class StepTimeoutError extends Error {
  constructor(public label: string) { super(label); }
}

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  const timer = new Promise<never>((_, reject) => {
    t = setTimeout(() => reject(new StepTimeoutError(label)), ms);
  });
  return Promise.race([p, timer]).finally(() => { if (t) clearTimeout(t); }) as Promise<T>;
}

function report(result: AuthResult) {
  try { window.AndroidAuthBridge?.onAuthResult?.(JSON.stringify(result)); } catch { /* bridge optional */ }
  try { window.dispatchEvent(new CustomEvent('icc-app-auth-result', { detail: result })); } catch { /* ignore */ }
  stage('reported', { ok: result.ok, error: result.error, source: result.source });
  return result;
}

/**
 * Signs in with the custom token and reports. Reports exactly once on every path.
 * Profile creation runs in the background AFTER reporting (useAuth's
 * onAuthStateChanged already loads the profile), so it can never delay the app.
 */
async function completeWithToken(token: string, source: string): Promise<AuthResult> {
  if (!token || typeof token !== 'string' || token.split('.').length !== 3) {
    log('rejected', { source, reason: 'malformed_token' });
    return report({ ok: false, error: 'malformed_token', source });
  }
  let cred;
  try {
    cred = await withTimeout(signInWithCustomToken(auth, token), STEP_TIMEOUT_MS, 'signin_timeout');
  } catch (err: any) {
    if (err instanceof StepTimeoutError) {
      log('sign_in_timeout', { source });
      return report({ ok: false, error: 'signin_timeout', source });
    }
    log('sign_in_failed', { source, code: err?.code || 'unknown' });
    return report({ ok: false, error: err?.code || 'sign_in_failed', source });
  }
  stage('signin_ok', { source, uid: cred.user.uid.slice(0, 6) + '…' });
  const result = report({ ok: true, uid: cred.user.uid, email: cred.user.email, source });
  // Fire-and-forget: never awaited, never reports.
  void ensureUserProfile(cred.user, 'google').catch(() => log('profile_ensure_skipped', { source }));
  return result;
}

async function redeem(code: string, source: string): Promise<AuthResult> {
  const clean = String(code || '').trim();
  stage('code_received', { source, len: clean.length });
  if (!CODE_PATTERN.test(clean)) {
    log('rejected', { source, reason: 'bad_code_format', len: clean.length });
    return report({ ok: false, error: 'invalid_code', source });
  }
  const controller = new AbortController();
  const abortTimer = setTimeout(() => controller.abort(), STEP_TIMEOUT_MS);
  let resp: Response;
  let data: any;
  try {
    resp = await fetch('/api/auth/redeem-exchange-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: clean }),
      credentials: 'omit',
      cache: 'no-store',
      signal: controller.signal,
    });
    data = await resp.json().catch(() => ({}));
  } catch (err: any) {
    if (controller.signal.aborted || err?.name === 'AbortError') {
      log('redeem_timeout', { source });
      return report({ ok: false, error: 'network_timeout', source });
    }
    log('redeem_network_error', { source, message: err?.message || 'network' });
    return report({ ok: false, error: 'network_error', source });
  } finally {
    clearTimeout(abortTimer);
  }
  if (!resp.ok || !data?.customToken) {
    log('redeem_failed', { source, status: resp.status, error: data?.error || 'unknown' });
    return report({ ok: false, error: data?.error || `http_${resp.status}`, source });
  }
  stage('redeem_ok', { source });
  return completeWithToken(String(data.customToken), source);
}

function serialize(task: () => Promise<AuthResult>): Promise<AuthResult> {
  if (inFlight) return inFlight;
  inFlight = task().finally(() => { inFlight = null; });
  return inFlight;
}

function pullFromNative(trigger: string) {
  const bridge = window.AndroidAuthBridge;
  if (!bridge) return;
  try {
    const code = bridge.getPendingAuthCode?.();
    if (code) { void serialize(() => redeem(code, `pull_code:${trigger}`)); return; }
    const token = bridge.getPendingCustomToken?.();
    if (token) { void serialize(() => completeWithToken(token, `pull_token:${trigger}`)); }
  } catch (err: any) {
    log('bridge_error', { trigger, message: err?.message || 'unknown' });
  }
}

let installed = false;
export function installAppAuthBridge() {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  window.ICCAppAuth = {
    redeemCode: (code: string) => serialize(() => redeem(code, 'push_code')),
    signInWithCustomToken: (token: string) => serialize(() => completeWithToken(token, 'push_token')),
    status: () => ({ signedIn: !!auth.currentUser, uid: auth.currentUser?.uid || null }),
  };

  window.addEventListener('icc-app-auth', (e: Event) => {
    const d = (e as CustomEvent).detail || {};
    if (d.code) void serialize(() => redeem(d.code, 'event_code'));
    else if (d.customToken) void serialize(() => completeWithToken(d.customToken, 'event_token'));
  });

  pullFromNative('load');
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') pullFromNative('visible');
  });

  if (window.AndroidAuthBridge) log('installed', { native: true });
}
