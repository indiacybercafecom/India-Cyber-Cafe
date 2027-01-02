/**
 * Lightweight client cache for public Tools API toggles (/api/tools/config).
 * Extension points to https://b.indiacybercafe.com via apiUrl().
 */
import { apiUrl } from './apiConfig';

export interface PublicToolsConfig {
  geminiEnabled: boolean;
  ilovepdfEnabled: boolean;
  updatedAt: number;
}

const CACHE_TTL_MS = 15_000;

let cachedConfig: PublicToolsConfig | null = null;
let cachedAt = 0;
let inFlight: Promise<PublicToolsConfig> | null = null;

export function getCachedToolsConfig(): PublicToolsConfig | null {
  return cachedConfig;
}

export function setCachedToolsConfig(cfg: Partial<PublicToolsConfig>): void {
  const prev = cachedConfig ?? { geminiEnabled: true, ilovepdfEnabled: true, updatedAt: 0 };
  cachedConfig = {
    geminiEnabled: typeof cfg.geminiEnabled === 'boolean' ? cfg.geminiEnabled : prev.geminiEnabled,
    ilovepdfEnabled: typeof cfg.ilovepdfEnabled === 'boolean' ? cfg.ilovepdfEnabled : prev.ilovepdfEnabled,
    updatedAt: typeof cfg.updatedAt === 'number' ? cfg.updatedAt : Date.now(),
  };
  cachedAt = Date.now();
}

export async function fetchPublicToolsConfig(force = false): Promise<PublicToolsConfig> {
  const now = Date.now();
  if (!force && cachedConfig && now - cachedAt < CACHE_TTL_MS) {
    return cachedConfig;
  }
  if (inFlight && !force) return inFlight;

  inFlight = (async () => {
    try {
      const res = await fetch(apiUrl('/api/tools/config'), { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setCachedToolsConfig({
          geminiEnabled: Boolean(data.geminiEnabled),
          ilovepdfEnabled: Boolean(data.ilovepdfEnabled),
          updatedAt: Number(data.updatedAt) || Date.now(),
        });
        return cachedConfig!;
      }
    } catch {
      // Keep last known config; server remains authoritative.
    } finally {
      inFlight = null;
    }
    return cachedConfig ?? { geminiEnabled: true, ilovepdfEnabled: true, updatedAt: 0 };
  })();

  return inFlight;
}
