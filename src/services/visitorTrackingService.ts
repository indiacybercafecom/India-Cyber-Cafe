/**
 * First-party visitor tracking powered by FingerprintJS v5 (open-source, MIT).
 *
 * Privacy guarantees:
 * - Nothing is computed or sent until the visitor grants *analytics* consent
 *   through the existing consent banner/preferences (consentService).
 * - Browser "Global Privacy Control" / "Do Not Track" signals are respected.
 * - The FingerprintJS agent is lazy-loaded only after consent and runs fully
 *   in the browser (monitoring disabled, no third-party requests).
 * - Only the path is sent (no query string / hash). The server pseudonymises the
 *   visitorId with an HMAC before storing anything.
 * - When analytics consent is withdrawn, tracking stops immediately and the
 *   visitor's stored analytics history is erased on the server.
 */
import { consentService } from './consentService';

const LAST_VISITOR_ID_KEY = 'icc_va_vid';
const DEDUPE_WINDOW_MS = 3000;

type FpAgent = { get: () => Promise<{ visitorId: string }> };

let agentPromise: Promise<FpAgent> | null = null;
let visitorIdPromise: Promise<string | null> | null = null;
let lastSent: { page: string; at: number } | null = null;
let consentWatcherInstalled = false;

function privacySignalOptOut(): boolean {
  if (typeof navigator === 'undefined') return true;
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean; msDoNotTrack?: string };
  if (nav.globalPrivacyControl === true) return true;
  const dnt = nav.doNotTrack || (window as any).doNotTrack || nav.msDoNotTrack;
  return dnt === '1' || dnt === 'yes';
}

export function isVisitorTrackingAllowed(): boolean {
  if (typeof window === 'undefined') return false;
  return consentService.isAnalyticsConsented() && !privacySignalOptOut();
}

function loadAgent(): Promise<FpAgent> {
  if (!agentPromise) {
    agentPromise = import('@fingerprintjs/fingerprintjs')
      .then(mod => mod.default.load({ monitoring: false }))
      .catch(err => {
        agentPromise = null;
        throw err;
      });
  }
  return agentPromise;
}

async function getVisitorId(): Promise<string | null> {
  if (!visitorIdPromise) {
    visitorIdPromise = loadAgent()
      .then(agent => agent.get())
      .then(result => {
        const id = result?.visitorId || null;
        if (id) {
          // Kept only so we can erase server-side history if consent is withdrawn later.
          try { localStorage.setItem(LAST_VISITOR_ID_KEY, id); } catch { /* ignore */ }
        }
        return id;
      })
      .catch(err => {
        visitorIdPromise = null;
        console.warn('[VisitorTracking] FingerprintJS unavailable:', err?.message || err);
        return null;
      });
  }
  return visitorIdPromise;
}

function newEventId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID().replace(/-/g, '');
    }
  } catch { /* fall through */ }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

function cleanPath(pathname: string): string {
  return (pathname || '/').split('?')[0].split('#')[0] || '/';
}

function isInternalRoute(path: string): boolean {
  return path === '/admin' || path.startsWith('/admin/') || path === '/operator' || path.startsWith('/operator/');
}

/**
 * Record a page view. Safe to call on every route change: it no-ops without
 * consent, skips admin/operator routes and suppresses duplicate calls for the
 * same page fired within a few seconds (e.g. React StrictMode double effects).
 */
export async function trackPageView(pathname: string): Promise<void> {
  if (!isVisitorTrackingAllowed()) return;
  const page = cleanPath(pathname);
  if (isInternalRoute(page)) return;

  const now = Date.now();
  if (lastSent && lastSent.page === page && now - lastSent.at < DEDUPE_WINDOW_MS) return;
  lastSent = { page, at: now };

  const visitorId = await getVisitorId();
  if (!visitorId || !isVisitorTrackingAllowed()) return;

  const prefs = consentService.getPreferences();
  const payload = {
    visitorId,
    eventId: newEventId(),
    page,
    referrer: typeof document !== 'undefined' ? document.referrer : '',
    screen: typeof screen !== 'undefined' ? `${screen.width}x${screen.height}` : undefined,
    language: typeof navigator !== 'undefined' ? navigator.language : undefined,
    timezone: (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; } })(),
    consent: { analytics: true, version: prefs?.version || 'unknown' },
  };

  try {
    await fetch('/api/analytics/visit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
      credentials: 'same-origin',
    });
  } catch {
    // Analytics must never break the site.
  }
}

async function forgetStoredVisitor(): Promise<void> {
  let visitorId: string | null = null;
  try { visitorId = localStorage.getItem(LAST_VISITOR_ID_KEY); } catch { /* ignore */ }
  if (!visitorId) return;
  try {
    const resp = await fetch('/api/analytics/visitor/forget', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ visitorId }),
      credentials: 'same-origin',
    });
    if (resp.ok) {
      try { localStorage.removeItem(LAST_VISITOR_ID_KEY); } catch { /* ignore */ }
    }
  } catch {
    // Retried on next consent change / page load.
  }
}

/** Reacts to consent changes: withdrawal stops tracking and erases stored history. */
export function initVisitorTrackingConsentWatcher(): () => void {
  if (consentWatcherInstalled || typeof window === 'undefined') return () => undefined;
  consentWatcherInstalled = true;

  // Clean up after an earlier withdrawal that could not reach the server.
  if (consentService.hasResponded() && !consentService.isAnalyticsConsented()) {
    void forgetStoredVisitor();
  }

  const unsubscribe = consentService.subscribe(prefs => {
    if (!prefs.analytics) {
      visitorIdPromise = null;
      lastSent = null;
      void forgetStoredVisitor();
    } else {
      void trackPageView(window.location.pathname);
    }
  });
  return () => {
    consentWatcherInstalled = false;
    unsubscribe();
  };
}

/** Testing helper. */
export function __resetVisitorTrackingForTests() {
  agentPromise = null;
  visitorIdPromise = null;
  lastSent = null;
  consentWatcherInstalled = false;
}
