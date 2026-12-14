import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { initVisitorTrackingConsentWatcher, trackPageView } from '../services/visitorTrackingService';

/**
 * Invisible component: records a consent-gated page view on every route change.
 * Renders nothing, so the existing UI is unaffected.
 */
export function VisitorTracker() {
  const location = useLocation();

  useEffect(() => initVisitorTrackingConsentWatcher(), []);

  useEffect(() => {
    // Defer so the page can paint first; tracking must never slow navigation.
    const idle = (window as any).requestIdleCallback as ((cb: () => void, opts?: { timeout: number }) => number) | undefined;
    if (idle) {
      const handle = idle(() => void trackPageView(location.pathname), { timeout: 3000 });
      return () => (window as any).cancelIdleCallback?.(handle);
    }
    const t = window.setTimeout(() => void trackPageView(location.pathname), 300);
    return () => window.clearTimeout(t);
  }, [location.pathname]);

  return null;
}
