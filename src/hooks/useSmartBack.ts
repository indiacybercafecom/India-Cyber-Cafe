import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  getHistoryIndex,
  getParentPath,
  getPreviousTrailEntry,
  isAuthPath,
  withRememberedSearch,
} from '../utils/appNavigation';

/**
 * Intelligent Back for the app header.
 * 1. Previous history entry is an in-app page (React Router idx > 0) -> history back,
 *    which restores that page exactly as it was (query string, scroll handled by the app).
 * 2. Otherwise (direct visit, external referrer, previous entry was login/register)
 *    -> replace with the hierarchical parent page, restoring its last search/filters.
 *    Using replace means Back is never sent outside the website or to a blank page,
 *    and pressing Back again keeps walking up the hierarchy instead of looping.
 */
export function useSmartBack() {
  const navigate = useNavigate();
  const location = useLocation();

  return useCallback(() => {
    const current = `${location.pathname}${location.search}`;
    const idx = getHistoryIndex();
    const previous = getPreviousTrailEntry();

    if (idx > 0 && (!previous || (!isAuthPath(previous) && previous !== current))) {
      navigate(-1);
      return;
    }

    const parent = getParentPath(location.pathname, location.search);
    const target = withRememberedSearch(parent);
    if (target === current) {
      navigate('/', { replace: true });
      return;
    }
    navigate(target, { replace: true });
  }, [location.pathname, location.search, navigate]);
}
