/**
 * Runtime kill-switches for external Tools APIs (Gemini & iLovePDF).
 * - In-memory state makes isGeminiEnabled() / isIlovepdfEnabled() synchronous and instant.
 * - Persists to Firebase RTDB (systemConfig/tools) when configured, plus local JSON file fallback.
 * - Local browser tools are never affected by these toggles.
 */
import express, { type RequestHandler } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { Database } from 'firebase-admin/database';

export interface ToolsApiConfig {
  geminiEnabled: boolean;
  ilovepdfEnabled: boolean;
  updatedAt: number;
  updatedBy?: string;
}

type AdminDbProvider = () => Promise<Database | null>;

const RTDB_CONFIG_PATH = 'systemConfig/tools';
const RTDB_REFRESH_TTL_MS = 10_000;

let getAdminDb: AdminDbProvider | null = null;
let loadedFromDisk = false;
let lastRtdbSyncAt = 0;
let rtdbSyncInFlight: Promise<void> | null = null;

let currentConfig: ToolsApiConfig = {
  geminiEnabled: true,
  ilovepdfEnabled: true,
  updatedAt: 0,
};

function resolveConfigFilePath(): string | null {
  if (process.env.TOOLS_CONFIG_FILE?.trim()) {
    return path.resolve(process.env.TOOLS_CONFIG_FILE.trim());
  }
  const baseDir = process.env.DATA_DIR?.trim()
    ? path.resolve(process.env.DATA_DIR.trim())
    : (() => {
        const here = path.dirname(fileURLToPath(import.meta.url));
        for (const start of [here, process.cwd()]) {
          let dir = path.resolve(start);
          for (let i = 0; i < 6; i++) {
            if (fs.existsSync(path.join(dir, 'package.json'))) {
              return path.join(dir, 'data');
            }
            const parent = path.dirname(dir);
            if (parent === dir) break;
            dir = parent;
          }
        }
        return path.join(process.cwd(), 'data');
      })();
  return path.join(baseDir, 'tools-config.json');
}

function normalizeConfig(raw: any): ToolsApiConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const geminiEnabled = typeof raw.geminiEnabled === 'boolean' ? raw.geminiEnabled : true;
  const ilovepdfEnabled = typeof raw.ilovepdfEnabled === 'boolean' ? raw.ilovepdfEnabled : true;
  const updatedAt = Number.isFinite(Number(raw.updatedAt)) && Number(raw.updatedAt) > 0
    ? Number(raw.updatedAt)
    : 0;
  const updatedBy = typeof raw.updatedBy === 'string' && raw.updatedBy.trim()
    ? raw.updatedBy.trim().slice(0, 120)
    : undefined;
  return updatedBy
    ? { geminiEnabled, ilovepdfEnabled, updatedAt, updatedBy }
    : { geminiEnabled, ilovepdfEnabled, updatedAt };
}

function loadFromDiskOnce(): void {
  if (loadedFromDisk) return;
  loadedFromDisk = true;
  try {
    const filePath = resolveConfigFilePath();
    if (!filePath || !fs.existsSync(filePath)) return;
    const parsed = normalizeConfig(JSON.parse(fs.readFileSync(filePath, 'utf-8')));
    if (parsed && parsed.updatedAt >= currentConfig.updatedAt) {
      currentConfig = parsed;
    }
  } catch (err) {
    console.warn('[tools-config] Could not read local config file:', (err as Error)?.message);
  }
}

function saveToDisk(config: ToolsApiConfig): void {
  try {
    const filePath = resolveConfigFilePath();
    if (!filePath) return;
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(config, null, 2), 'utf-8');
  } catch (err) {
    console.warn('[tools-config] Could not save local config file:', (err as Error)?.message);
  }
}

async function syncFromRtdb(force = false): Promise<void> {
  if (!getAdminDb) return;
  const now = Date.now();
  if (!force && now - lastRtdbSyncAt < RTDB_REFRESH_TTL_MS) return;
  if (rtdbSyncInFlight) return rtdbSyncInFlight;
  rtdbSyncInFlight = (async () => {
    try {
      const db = await getAdminDb!();
      if (!db) return;
      const snap = await db.ref(RTDB_CONFIG_PATH).get();
      lastRtdbSyncAt = Date.now();
      if (!snap.exists()) return;
      const remote = normalizeConfig(snap.val());
      if (remote && remote.updatedAt >= currentConfig.updatedAt) {
        currentConfig = remote;
        saveToDisk(remote);
      }
    } catch (err) {
      console.warn('[tools-config] Could not refresh from RTDB:', (err as Error)?.message);
    } finally {
      rtdbSyncInFlight = null;
    }
  })();
  return rtdbSyncInFlight;
}

export function configureToolsConfig(opts: { getAdminDb?: AdminDbProvider }): void {
  getAdminDb = opts.getAdminDb || null;
  loadFromDiskOnce();
  void syncFromRtdb(true);
}

export function getToolsConfigSync(): ToolsApiConfig {
  loadFromDiskOnce();
  return { ...currentConfig };
}

export function isGeminiEnabled(): boolean {
  loadFromDiskOnce();
  return currentConfig.geminiEnabled;
}

export function isIlovepdfEnabled(): boolean {
  loadFromDiskOnce();
  return currentConfig.ilovepdfEnabled;
}

export async function getToolsConfigFresh(forceRtdb = false): Promise<ToolsApiConfig> {
  loadFromDiskOnce();
  await syncFromRtdb(forceRtdb);
  return { ...currentConfig };
}

export async function updateToolsConfig(
  patch: { geminiEnabled?: boolean; ilovepdfEnabled?: boolean },
  updatedBy?: string,
): Promise<ToolsApiConfig> {
  loadFromDiskOnce();
  const next: ToolsApiConfig = {
    geminiEnabled: typeof patch.geminiEnabled === 'boolean' ? patch.geminiEnabled : currentConfig.geminiEnabled,
    ilovepdfEnabled: typeof patch.ilovepdfEnabled === 'boolean' ? patch.ilovepdfEnabled : currentConfig.ilovepdfEnabled,
    updatedAt: Date.now(),
    ...(updatedBy && updatedBy.trim() ? { updatedBy: updatedBy.trim().slice(0, 120) } : {}),
  };
  // Update in-memory state first so outbound calls are blocked immediately.
  currentConfig = next;
  lastRtdbSyncAt = next.updatedAt;
  saveToDisk(next);

  if (getAdminDb) {
    try {
      const db = await getAdminDb();
      if (db) {
        await db.ref(RTDB_CONFIG_PATH).set(next);
      }
    } catch (err) {
      console.warn('[tools-config] Could not persist to RTDB:', (err as Error)?.message);
    }
  }
  return { ...next };
}

/** Test helper to reset in-memory config without touching disk or RTDB. */
export function setToolsConfigForTest(patch: Partial<ToolsApiConfig>): void {
  loadedFromDisk = true;
  currentConfig = {
    geminiEnabled: typeof patch.geminiEnabled === 'boolean' ? patch.geminiEnabled : currentConfig.geminiEnabled,
    ilovepdfEnabled: typeof patch.ilovepdfEnabled === 'boolean' ? patch.ilovepdfEnabled : currentConfig.ilovepdfEnabled,
    updatedAt: patch.updatedAt ?? Date.now(),
  };
}

function getEnvStatus() {
  return {
    geminiKeySet: Boolean((process.env.GEMINI_API_KEY || '').trim()),
    ilovepdfPublicKeySet: Boolean((process.env.ILOVEPDF_PUBLIC_KEY || '').trim()),
    ilovepdfSecretKeySet: Boolean((process.env.ILOVEPDF_SECRET_KEY || '').trim()),
  };
}

export function createToolsConfigRouter(opts: { requireAdmin: RequestHandler }) {
  const router = express.Router();

  // Public read-only flags so /tools and the extension can avoid sending requests when disabled.
  router.get('/api/tools/config', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const cfg = await getToolsConfigFresh(false);
    return res.json({
      success: true,
      geminiEnabled: cfg.geminiEnabled,
      ilovepdfEnabled: cfg.ilovepdfEnabled,
      updatedAt: cfg.updatedAt,
    });
  });

  router.get('/api/admin/tools/config', opts.requireAdmin, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const cfg = await getToolsConfigFresh(true);
    return res.json({
      success: true,
      config: cfg,
      env: getEnvStatus(),
    });
  });

  router.patch('/api/admin/tools/config', opts.requireAdmin, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = req.body;
    if (!body || typeof body !== 'object') {
      return res.status(400).json({ success: false, error: 'Invalid request body.' });
    }
    const patch: { geminiEnabled?: boolean; ilovepdfEnabled?: boolean } = {};
    if ('geminiEnabled' in body) {
      if (typeof body.geminiEnabled !== 'boolean') {
        return res.status(400).json({ success: false, error: 'geminiEnabled must be a boolean.' });
      }
      patch.geminiEnabled = body.geminiEnabled;
    }
    if ('ilovepdfEnabled' in body) {
      if (typeof body.ilovepdfEnabled !== 'boolean') {
        return res.status(400).json({ success: false, error: 'ilovepdfEnabled must be a boolean.' });
      }
      patch.ilovepdfEnabled = body.ilovepdfEnabled;
    }
    if (patch.geminiEnabled === undefined && patch.ilovepdfEnabled === undefined) {
      return res.status(400).json({ success: false, error: 'Provide geminiEnabled or ilovepdfEnabled.' });
    }
    const caller = (req as any).verifiedCaller;
    const updatedBy = typeof caller?.email === 'string' && caller.email
      ? caller.email
      : typeof caller?.uid === 'string'
        ? caller.uid
        : undefined;
    const cfg = await updateToolsConfig(patch, updatedBy);
    return res.json({
      success: true,
      config: cfg,
      env: getEnvStatus(),
    });
  });

  return router;
}
