/**
 * Single centralized backend origin for remote fallback endpoints inside the
 * Chrome Extension. Local PDF & image tools never call this origin.
 */
export const ICC_API_BASE = 'https://b.indiacybercafe.com';

export function apiUrl(path: string): string {
  const clean = path.startsWith('/') ? path : `/${path}`;
  return `${ICC_API_BASE}${clean}`;
}
