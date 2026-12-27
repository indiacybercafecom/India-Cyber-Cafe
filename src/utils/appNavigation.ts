/**
 * App-style ("Android app bar") navigation helpers.
 *
 * - Records an in-tab trail of visited in-app locations keyed by React Router's
 *   history index (window.history.state.idx), so the header Back button knows
 *   whether the previous entry belongs to this website.
 * - Resolves a hierarchical parent route for every page, used when there is no
 *   usable in-app previous entry (direct visit, external referrer, refresh in a
 *   new tab, previous page was an auth screen, etc.).
 * - Remembers the last query string per path so going "up" to a listing restores
 *   its search/filter state.
 */

const TRAIL_KEY = 'icc_nav_trail_v1';
const SEARCH_KEY = 'icc_nav_last_search_v1';
const MAX_TRAIL = 200;

type Trail = Record<string, string>;

function safeRead<T>(key: string, fallback: T): T {
  try {
    if (typeof window === 'undefined') return fallback;
    const raw = window.sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function safeWrite(key: string, value: unknown) {
  try {
    if (typeof window === 'undefined') return;
    window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full / disabled (private mode) – navigation still works via parent routes.
  }
}

/** React Router (v6/v7 BrowserRouter) stores the entry index in history.state.idx. */
export function getHistoryIndex(): number {
  if (typeof window === 'undefined') return 0;
  const idx = (window.history.state as { idx?: unknown } | null)?.idx;
  return typeof idx === 'number' && Number.isFinite(idx) ? idx : 0;
}

/** A same-origin, app-relative path ("/x"), never protocol-relative ("//x") or a full URL. */
export function isSafeInternalPath(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const v = value.trim();
  return v.startsWith('/') && !v.startsWith('//') && !v.startsWith('/\\');
}

const AUTH_PATHS = ['/login', '/register', '/forgot-password', '/reset-password', '/auth/google-start'];

export function isAuthPath(path: string): boolean {
  const pathname = path.split(/[?#]/)[0];
  return AUTH_PATHS.some(p => pathname === p || pathname.startsWith(`${p}/`));
}

/** Call on every location change. */
export function recordVisit(pathname: string, search: string) {
  const idx = getHistoryIndex();
  const trail = safeRead<Trail>(TRAIL_KEY, {});
  trail[String(idx)] = `${pathname}${search}`;
  // Keep the trail bounded.
  const keys = Object.keys(trail).map(Number).sort((a, b) => a - b);
  if (keys.length > MAX_TRAIL) {
    for (const k of keys.slice(0, keys.length - MAX_TRAIL)) delete trail[String(k)];
  }
  safeWrite(TRAIL_KEY, trail);

  const searches = safeRead<Record<string, string>>(SEARCH_KEY, {});
  if (search && !/[?&]embed=/.test(search)) searches[pathname] = search;
  else delete searches[pathname];
  safeWrite(SEARCH_KEY, searches);
}

export function getPreviousTrailEntry(): string | null {
  const idx = getHistoryIndex();
  if (idx <= 0) return null;
  const trail = safeRead<Trail>(TRAIL_KEY, {});
  return trail[String(idx - 1)] ?? null;
}

/** Re-attach the last-seen query string (search, filters, tabs) of a parent page. */
export function withRememberedSearch(path: string): string {
  if (path.includes('?')) return path;
  const searches = safeRead<Record<string, string>>(SEARCH_KEY, {});
  return `${path}${searches[path] || ''}`;
}

/**
 * Hierarchical "up" destination for a page. Never returns an external URL.
 * `from` query param (used by Forms & Documents links) wins when it is internal.
 */
export function getParentPath(pathname: string, search = ''): string {
  try {
    const from = new URLSearchParams(search).get('from');
    if (from && isSafeInternalPath(from) && from.split('?')[0] !== pathname) return from;
  } catch {
    // ignore malformed query
  }

  const parts = pathname.split('/').filter(Boolean);
  const [first, second, third, fourth] = parts;

  if (parts.length === 0) return '/';

  switch (first) {
    case 'services':
      // /services/:serviceId/:subservice -> /services/:serviceId ; /services/:id -> /services
      if (third) return `/services/${second}`;
      if (second) return '/services';
      return '/';
    case 'store':
      if (second === 'order-confirmation' || second === 'download') return '/store';
      if (fourth === 'checkout') return `/store/${second}/${third}`;
      if (third) return `/store/${second}`;
      if (second) return '/store';
      return '/';
    case 'forms-documents':
      if (third) return `/forms-documents/${second}`;
      if (second) return '/forms-documents';
      return '/';
    case 'track':
      if (second) return '/track';
      return '/';
    case 'operator':
      if (second) return '/operator';
      return '/';
    case 'my-documents':
      if (second) return '/my-documents';
      return '/';
    case 'privacy-request':
      if (second) return '/privacy-request';
      return '/';
    case 'forgot-password':
    case 'reset-password':
    case 'register':
      return '/login';
    default:
      return '/';
  }
}
