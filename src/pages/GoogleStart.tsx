import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithRedirect,
  getRedirectResult,
  browserLocalPersistence,
  setPersistence,
  User,
} from 'firebase/auth';
import { app as primaryApp } from '../firebase';
import { ensureUserProfile } from '../services/authService';

/**
 * /auth/google-start?app_mode=1
 * Runs the complete Google redirect sign-in inside Chrome for the Android app,
 * then trades the Firebase ID token for a 60-second one-time code and hands
 * the code (never a token) to /app-auth/callback.
 * Normal website login (/login, popup flow) is untouched.
 */
const PENDING_KEY = 'icc_app_google_redirect_pending';
const APP_NAME = 'icc-android-app-auth';

function isAndroidWebView(): boolean {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  return /Android/i.test(ua) && (/; wv\)/i.test(ua) || /Version\/\d+(\.\d+)* Chrome\/[\d.]+ Mobile/i.test(ua));
}

function getAppModeAuth() {
  // Same-origin authDomain (proxied by the server at /__/auth/*) so the redirect
  // result survives Chrome's third-party storage partitioning.
  const host = window.location.host;
  const useSameOrigin = !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  let a: FirebaseApp | undefined = getApps().find(x => x.name === APP_NAME);
  if (!a) {
    a = initializeApp({ ...primaryApp.options, authDomain: useSameOrigin ? host : primaryApp.options.authDomain }, APP_NAME);
  }
  return getAuth(a);
}

type Phase = 'starting' | 'redirecting' | 'finishing' | 'webview' | 'error';

export function GoogleStart() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const appMode = params.get('app_mode') === '1';
  const [phase, setPhase] = useState<Phase>('starting');
  const [error, setError] = useState('');
  const ran = useRef(false);

  useEffect(() => {
    if (!appMode) { navigate('/login', { replace: true }); return; }
    if (ran.current) return;
    ran.current = true;
    if (isAndroidWebView()) { setPhase('webview'); return; }

    (async () => {
      try {
        const auth = getAppModeAuth();
        await setPersistence(auth, browserLocalPersistence);
        let user: User | null = null;
        const result = await getRedirectResult(auth);
        if (result?.user) user = result.user;
        await auth.authStateReady();
        const pending = sessionStorage.getItem(PENDING_KEY) === '1';
        if (!user && pending && auth.currentUser) user = auth.currentUser;

        if (!user) {
          if (pending) {
            sessionStorage.removeItem(PENDING_KEY);
            throw new Error('Google sign-in was cancelled or did not complete.');
          }
          sessionStorage.setItem(PENDING_KEY, '1');
          setPhase('redirecting');
          const provider = new GoogleAuthProvider();
          provider.setCustomParameters({ prompt: 'select_account' });
          await signInWithRedirect(auth, provider);
          return;
        }

        sessionStorage.removeItem(PENDING_KEY);
        setPhase('finishing');
        try { await ensureUserProfile(user, 'google'); } catch (e) { console.warn('[GoogleStart] profile ensure skipped', e); }
        const idToken = await user.getIdToken(true);
        const resp = await fetch('/api/auth/mobile-session-exchange', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
          body: '{}',
          credentials: 'omit',
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data?.code) throw new Error('Could not finish sign-in. Please try again.');
        try { await auth.signOut(); } catch { /* browser copy of the session is not needed */ }
        window.location.replace(`/app-auth/callback?code=${encodeURIComponent(data.code)}`);
      } catch (err: any) {
        console.error('[GoogleStart]', err);
        setError(err?.message || 'Google sign-in failed. Please try again.');
        setPhase('error');
      }
    })();
  }, [appMode, navigate]);

  const retry = () => { sessionStorage.removeItem(PENDING_KEY); window.location.reload(); };
  const chromeIntent = `intent://${window.location.host}/auth/google-start?app_mode=1#Intent;scheme=https;package=com.android.chrome;end`;

  return (
    <div className="max-w-md mx-auto px-4 py-12 text-center" data-testid="google-start">
      <div className="bg-white rounded-3xl border border-slate-200 p-8 shadow-sm space-y-4">
        <h1 className="text-xl font-extrabold text-primary">Continue with Google</h1>
        {phase === 'webview' && (
          <>
            <p className="text-sm text-slate-600">Google sign-in must be opened in Chrome.</p>
            <a href={chromeIntent} className="btn-primary inline-block">Open in Chrome</a>
          </>
        )}
        {phase === 'error' && (
          <>
            <p className="text-sm text-red-600">{error}</p>
            <button onClick={retry} className="btn-primary">Try again</button>
          </>
        )}
        {(phase === 'starting' || phase === 'redirecting' || phase === 'finishing') && (
          <>
            <div className="w-10 h-10 mx-auto border-4 border-primary/20 border-t-primary rounded-full animate-spin" />
            <p className="text-sm text-slate-600">
              {phase === 'finishing' ? 'Signing you in to the app…' : 'Opening Google sign-in…'}
            </p>
          </>
        )}
      </div>
    </div>
  );
}
