/**
 * Visitor Analytics (FingerprintJS v5 based, consent-gated)
 * ---------------------------------------------------------
 * - The browser computes a FingerprintJS visitorId ONLY after the visitor has
 *   granted analytics consent. The raw visitorId never leaves this module: it is
 *   pseudonymised with a server-side HMAC (VISITOR_ANALYTICS_SALT) before storage.
 * - Visit classification:
 *     * first ever event for a visitor                      -> "new" visit
 *     * event after >= 10 minutes of inactivity              -> "returning" visit
 *     * event within 10 minutes of the last activity         -> same visit continues
 * - Storage: Firebase Realtime Database (Admin SDK) under `visitorAnalytics/*`.
 *   When the Admin SDK is not configured/usable, a local JSON store is used so
 *   the site keeps working (same pattern as privacy requests).
 * - Duplicate events are rejected with a per-event idempotency id (eventId).
 * - Retention: records older than VISITOR_ANALYTICS_RETENTION_DAYS (default 180)
 *   are purged automatically. Visitors can erase their own data (consent
 *   withdrawal) and admins can erase a visitor or run a purge manually.
 */
import express, { Request, Response, NextFunction, Router } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { Database } from 'firebase-admin/database';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type VisitType = 'new' | 'returning';

export interface DeviceInfo {
  deviceType: 'mobile' | 'tablet' | 'desktop' | 'unknown';
  os: string;
  browser: string;
  browserVersion: string;
  screen?: string;
  language?: string;
  timezone?: string;
}

export interface VisitorRecord {
  visitorKey: string;
  firstSeenAt: number;
  lastSeenAt: number;
  currentVisitId: string;
  currentVisitStartedAt: number;
  totalVisits: number;
  totalPageViews: number;
  lastPage: string;
  device: DeviceInfo;
}

export interface VisitRecord {
  visitId: string;
  visitorKey: string;
  type: VisitType;
  startedAt: number;
  lastActivityAt: number;
  pageCount: number;
  entryPage: string;
  lastPage: string;
  referrerHost: string;
  device: DeviceInfo;
}

export interface PageViewRecord {
  eventId: string;
  visitorKey: string;
  visitId: string;
  page: string;
  at: number;
}

export interface TrackInput {
  visitorId: string;
  eventId: string;
  page: string;
  referrer?: string;
  screen?: string;
  language?: string;
  timezone?: string;
  userAgent: string;
  host?: string;
  now?: number;
}

export interface TrackResult {
  duplicate: boolean;
  visitType: VisitType;
  isNewVisit: boolean;
  visitId: string;
}

interface AnalyticsStore {
  readonly kind: 'rtdb' | 'local';
  claimEvent(eventId: string, at: number): Promise<boolean>;
  updateVisitor(key: string, fn: (cur: VisitorRecord | null) => VisitorRecord): Promise<VisitorRecord>;
  updateVisit(visitId: string, fn: (cur: VisitRecord | null) => VisitRecord): Promise<VisitRecord>;
  addPageView(pv: PageViewRecord): Promise<void>;
  listVisitsSince(sinceMs: number, limit: number): Promise<VisitRecord[]>;
  listVisitorsSeenSince(sinceMs: number, limit: number): Promise<VisitorRecord[]>;
  listPageViewsSince(sinceMs: number, limit: number): Promise<PageViewRecord[]>;
  getVisitorHistory(key: string): Promise<{ visitor: VisitorRecord | null; visits: VisitRecord[]; pageViews: PageViewRecord[] }>;
  deleteVisitor(key: string): Promise<{ visits: number; pageViews: number; visitor: boolean }>;
  purgeBefore(cutoffMs: number, eventIdCutoffMs: number): Promise<{ visitors: number; visits: number; pageViews: number; eventIds: number }>;
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

export const SESSION_INACTIVITY_MS = 10 * 60 * 1000;
const EVENT_ID_TTL_MS = 2 * 24 * 60 * 60 * 1000;
const RTDB_ROOT = 'visitorAnalytics';
const MAX_AGGREGATE_ROWS = 5000;

export function getRetentionDays(): number {
  const raw = Number(process.env.VISITOR_ANALYTICS_RETENTION_DAYS || '180');
  if (!Number.isFinite(raw)) return 180;
  return Math.min(730, Math.max(1, Math.round(raw)));
}

function isTestMode(): boolean {
  return process.env.STORE_ORDER_TEST_MODE === '1' || process.env.OPERATOR_TEST_MODE === '1' || process.env.VISITOR_ANALYTICS_TEST_MODE === '1';
}

let warnedAboutSalt = false;
function getSalt(): string {
  const salt = process.env.VISITOR_ANALYTICS_SALT || process.env.TOKEN_ENCRYPTION_KEY || process.env.INTERNAL_WORKER_SECRET || '';
  if (!salt) {
    if (!warnedAboutSalt) {
      warnedAboutSalt = true;
      console.warn('[VisitorAnalytics] VISITOR_ANALYTICS_SALT is not set; using a built-in fallback salt. Set it in production.');
    }
    return 'icc-visitor-analytics-fallback-salt';
  }
  return salt;
}

export function pseudonymiseVisitorId(visitorId: string): string {
  return crypto.createHmac('sha256', getSalt()).update(String(visitorId)).digest('hex').slice(0, 32);
}

// ---------------------------------------------------------------------------
// Sanitisers & parsers
// ---------------------------------------------------------------------------

const VISITOR_ID_RE = /^[A-Za-z0-9]{16,64}$/;
const EVENT_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const VISITOR_KEY_RE = /^[a-f0-9]{32}$/;

export function isValidVisitorId(v: unknown): v is string {
  return typeof v === 'string' && VISITOR_ID_RE.test(v);
}
export function isValidEventId(v: unknown): v is string {
  return typeof v === 'string' && EVENT_ID_RE.test(v);
}
export function isValidVisitorKey(v: unknown): v is string {
  return typeof v === 'string' && VISITOR_KEY_RE.test(v);
}

/** Path only (no query/hash), token-like segments masked, max 200 chars. */
export function sanitizePage(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let p = raw.trim();
  if (!p) return null;
  try {
    if (/^https?:\/\//i.test(p)) p = new URL(p).pathname;
  } catch {
    return null;
  }
  p = p.split('?')[0].split('#')[0];
  if (!p.startsWith('/')) return null;
  const segments = p.split('/').map(seg => {
    let s = seg;
    try { s = decodeURIComponent(seg); } catch { /* keep raw */ }
    s = s.replace(/[^\w\-.~@]/g, '');
    // Mask secrets/ids that look like tokens (long and containing digits) or emails/phones.
    if (s.includes('@')) return ':redacted';
    if (/^[6-9]\d{9}$/.test(s)) return ':redacted';
    if (s.length >= 20 && /\d/.test(s)) return ':id';
    return s;
  });
  let cleaned = segments.join('/').replace(/\/{2,}/g, '/');
  if (!cleaned.startsWith('/')) cleaned = '/' + cleaned;
  return cleaned.slice(0, 200) || '/';
}

export function referrerHostOf(referrer: unknown, ownHost?: string): string {
  if (typeof referrer !== 'string' || !referrer) return '';
  try {
    const u = new URL(referrer);
    if (!/^https?:$/.test(u.protocol)) return '';
    const host = u.hostname.toLowerCase().slice(0, 100);
    const own = String(ownHost || '').split(':')[0].toLowerCase();
    if (own && (host === own || host === `www.${own}` || `www.${host}` === own)) return '';
    return host;
  } catch {
    return '';
  }
}

function cleanShort(v: unknown, max: number, re: RegExp): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.trim().slice(0, max);
  return re.test(s) ? s : undefined;
}

export function parseUserAgent(uaRaw: string): Omit<DeviceInfo, 'screen' | 'language' | 'timezone'> {
  const ua = String(uaRaw || '');
  let os = 'Other';
  if (/Windows NT/i.test(ua)) os = 'Windows';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/CrOS/i.test(ua)) os = 'ChromeOS';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  const pick = (re: RegExp) => {
    const m = ua.match(re);
    return m ? (m[1] || '').split('.')[0] : '';
  };
  let browser = 'Other';
  let browserVersion = '';
  if (/Edg(?:e|A|iOS)?\//.test(ua)) { browser = 'Edge'; browserVersion = pick(/Edg(?:e|A|iOS)?\/([\d.]+)/); }
  else if (/OPR\/|Opera/.test(ua)) { browser = 'Opera'; browserVersion = pick(/(?:OPR|Opera)\/([\d.]+)/); }
  else if (/SamsungBrowser\//.test(ua)) { browser = 'Samsung Internet'; browserVersion = pick(/SamsungBrowser\/([\d.]+)/); }
  else if (/UCBrowser\//.test(ua)) { browser = 'UC Browser'; browserVersion = pick(/UCBrowser\/([\d.]+)/); }
  else if (/Firefox\/|FxiOS\//.test(ua)) { browser = 'Firefox'; browserVersion = pick(/(?:Firefox|FxiOS)\/([\d.]+)/); }
  else if (/CriOS\//.test(ua)) { browser = 'Chrome'; browserVersion = pick(/CriOS\/([\d.]+)/); }
  else if (/Chrome\//.test(ua)) { browser = 'Chrome'; browserVersion = pick(/Chrome\/([\d.]+)/); }
  else if (/Safari\//.test(ua) && /Version\//.test(ua)) { browser = 'Safari'; browserVersion = pick(/Version\/([\d.]+)/); }

  let deviceType: DeviceInfo['deviceType'] = 'desktop';
  if (/iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) deviceType = 'tablet';
  else if (/Mobi|iPhone|iPod|Android.*Mobile/i.test(ua)) deviceType = 'mobile';
  else if (!ua) deviceType = 'unknown';

  return { deviceType, os, browser, browserVersion };
}

const BOT_UA_RE = /\b(bot|crawler|spider|slurp|mediapartners|adsbot|google-inspectiontool|googleother|bingpreview|facebookexternalhit|whatsapp|telegrambot|headlesschrome|phantomjs|puppeteer|playwright|lighthouse|pagespeed|gtmetrix|pingdom|curl|wget|python-requests|node-fetch|axios|go-http-client)\b/i;
export function isBotUserAgent(ua: string): boolean {
  return !ua || BOT_UA_RE.test(ua);
}

// ---------------------------------------------------------------------------
// Local JSON store (fallback / test)
// ---------------------------------------------------------------------------

interface LocalData {
  visitors: Record<string, VisitorRecord>;
  visits: Record<string, VisitRecord>;
  pageViews: Record<string, PageViewRecord>;
  eventIds: Record<string, number>;
}

function resolveDataDir(): string {
  if (process.env.VISITOR_ANALYTICS_DATA_DIR?.trim()) return path.resolve(process.env.VISITOR_ANALYTICS_DATA_DIR.trim());
  if (process.env.DATA_DIR?.trim()) return path.resolve(process.env.DATA_DIR.trim());
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const start of [here, process.cwd()]) {
    let dir = path.resolve(start);
    for (let i = 0; i < 6; i++) {
      if (fs.existsSync(path.join(dir, 'package.json'))) return path.join(dir, 'data');
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return path.join(process.cwd(), 'data');
}

export class LocalAnalyticsStore implements AnalyticsStore {
  readonly kind = 'local' as const;
  private data: LocalData;
  private chain: Promise<unknown> = Promise.resolve();
  private flushTimer: NodeJS.Timeout | null = null;

  constructor(private filePath: string | null) {
    this.data = { visitors: {}, visits: {}, pageViews: {}, eventIds: {} };
    if (filePath && fs.existsSync(filePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
        this.data = {
          visitors: parsed.visitors || {},
          visits: parsed.visits || {},
          pageViews: parsed.pageViews || {},
          eventIds: parsed.eventIds || {},
        };
      } catch (err) {
        console.warn('[VisitorAnalytics] Could not read local store, starting empty:', (err as Error)?.message);
      }
    }
  }

  /** Serialise mutations so concurrent requests cannot interleave. */
  private exclusive<T>(fn: () => T): Promise<T> {
    const next = this.chain.then(fn, fn);
    this.chain = next.catch(() => undefined);
    return next;
  }

  private scheduleFlush() {
    if (!this.filePath || this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flushNow();
    }, 500);
    this.flushTimer.unref?.();
  }

  flushNow() {
    if (!this.filePath) return;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data));
      fs.renameSync(tmp, this.filePath);
    } catch (err) {
      console.error('[VisitorAnalytics] Failed to persist local store:', (err as Error)?.message);
    }
  }

  claimEvent(eventId: string, at: number) {
    return this.exclusive(() => {
      if (this.data.eventIds[eventId]) return false;
      this.data.eventIds[eventId] = at;
      this.scheduleFlush();
      return true;
    });
  }
  updateVisitor(key: string, fn: (cur: VisitorRecord | null) => VisitorRecord) {
    return this.exclusive(() => {
      const next = fn(this.data.visitors[key] || null);
      this.data.visitors[key] = next;
      this.scheduleFlush();
      return next;
    });
  }
  updateVisit(visitId: string, fn: (cur: VisitRecord | null) => VisitRecord) {
    return this.exclusive(() => {
      const next = fn(this.data.visits[visitId] || null);
      this.data.visits[visitId] = next;
      this.scheduleFlush();
      return next;
    });
  }
  addPageView(pv: PageViewRecord) {
    return this.exclusive(() => {
      this.data.pageViews[pv.eventId] = pv;
      this.scheduleFlush();
    });
  }
  async listVisitsSince(sinceMs: number, limit: number) {
    return Object.values(this.data.visits).filter(v => v.startedAt >= sinceMs).sort((a, b) => b.startedAt - a.startedAt).slice(0, limit);
  }
  async listVisitorsSeenSince(sinceMs: number, limit: number) {
    return Object.values(this.data.visitors).filter(v => v.lastSeenAt >= sinceMs).sort((a, b) => b.lastSeenAt - a.lastSeenAt).slice(0, limit);
  }
  async listPageViewsSince(sinceMs: number, limit: number) {
    return Object.values(this.data.pageViews).filter(v => v.at >= sinceMs).sort((a, b) => b.at - a.at).slice(0, limit);
  }
  async getVisitorHistory(key: string) {
    return {
      visitor: this.data.visitors[key] || null,
      visits: Object.values(this.data.visits).filter(v => v.visitorKey === key).sort((a, b) => b.startedAt - a.startedAt),
      pageViews: Object.values(this.data.pageViews).filter(v => v.visitorKey === key).sort((a, b) => b.at - a.at),
    };
  }
  deleteVisitor(key: string) {
    return this.exclusive(() => {
      let visits = 0;
      let pageViews = 0;
      for (const [id, v] of Object.entries(this.data.visits)) if (v.visitorKey === key) { delete this.data.visits[id]; visits++; }
      for (const [id, v] of Object.entries(this.data.pageViews)) if (v.visitorKey === key) { delete this.data.pageViews[id]; pageViews++; }
      const visitor = Boolean(this.data.visitors[key]);
      delete this.data.visitors[key];
      this.scheduleFlush();
      return { visits, pageViews, visitor };
    });
  }
  purgeBefore(cutoffMs: number, eventIdCutoffMs: number) {
    return this.exclusive(() => {
      const out = { visitors: 0, visits: 0, pageViews: 0, eventIds: 0 };
      for (const [id, v] of Object.entries(this.data.visitors)) if (v.lastSeenAt < cutoffMs) { delete this.data.visitors[id]; out.visitors++; }
      for (const [id, v] of Object.entries(this.data.visits)) if (v.lastActivityAt < cutoffMs) { delete this.data.visits[id]; out.visits++; }
      for (const [id, v] of Object.entries(this.data.pageViews)) if (v.at < cutoffMs) { delete this.data.pageViews[id]; out.pageViews++; }
      for (const [id, at] of Object.entries(this.data.eventIds)) if (at < eventIdCutoffMs) { delete this.data.eventIds[id]; out.eventIds++; }
      this.scheduleFlush();
      return out;
    });
  }
}

// ---------------------------------------------------------------------------
// Firebase RTDB store (Admin SDK)
// ---------------------------------------------------------------------------

function snapValues<T>(val: any): T[] {
  if (!val || typeof val !== 'object') return [];
  return Object.values(val) as T[];
}

export class RtdbAnalyticsStore implements AnalyticsStore {
  readonly kind = 'rtdb' as const;
  constructor(private db: Database) {}
  private ref(p: string) {
    return this.db.ref(`${RTDB_ROOT}/${p}`);
  }

  async claimEvent(eventId: string, at: number) {
    const result = await this.ref(`eventIds/${eventId}`).transaction(cur => (cur ? undefined : at), undefined, false);
    return Boolean(result.committed);
  }
  async updateVisitor(key: string, fn: (cur: VisitorRecord | null) => VisitorRecord) {
    const result = await this.ref(`visitors/${key}`).transaction(cur => fn(cur || null), undefined, false);
    return result.snapshot.val() as VisitorRecord;
  }
  async updateVisit(visitId: string, fn: (cur: VisitRecord | null) => VisitRecord) {
    const result = await this.ref(`visits/${visitId}`).transaction(cur => fn(cur || null), undefined, false);
    return result.snapshot.val() as VisitRecord;
  }
  async addPageView(pv: PageViewRecord) {
    await this.ref(`pageViews/${pv.eventId}`).set(pv);
  }
  async listVisitsSince(sinceMs: number, limit: number) {
    const snap = await this.ref('visits').orderByChild('startedAt').startAt(sinceMs).limitToLast(limit).once('value');
    return snapValues<VisitRecord>(snap.val()).sort((a, b) => b.startedAt - a.startedAt);
  }
  async listVisitorsSeenSince(sinceMs: number, limit: number) {
    const snap = await this.ref('visitors').orderByChild('lastSeenAt').startAt(sinceMs).limitToLast(limit).once('value');
    return snapValues<VisitorRecord>(snap.val()).sort((a, b) => b.lastSeenAt - a.lastSeenAt);
  }
  async listPageViewsSince(sinceMs: number, limit: number) {
    const snap = await this.ref('pageViews').orderByChild('at').startAt(sinceMs).limitToLast(limit).once('value');
    return snapValues<PageViewRecord>(snap.val()).sort((a, b) => b.at - a.at);
  }
  async getVisitorHistory(key: string) {
    const [visitorSnap, visitsSnap, pvSnap] = await Promise.all([
      this.ref(`visitors/${key}`).once('value'),
      this.ref('visits').orderByChild('visitorKey').equalTo(key).limitToLast(500).once('value'),
      this.ref('pageViews').orderByChild('visitorKey').equalTo(key).limitToLast(1000).once('value'),
    ]);
    return {
      visitor: (visitorSnap.val() as VisitorRecord) || null,
      visits: snapValues<VisitRecord>(visitsSnap.val()).sort((a, b) => b.startedAt - a.startedAt),
      pageViews: snapValues<PageViewRecord>(pvSnap.val()).sort((a, b) => b.at - a.at),
    };
  }
  async deleteVisitor(key: string) {
    const [visitsSnap, pvSnap, visitorSnap] = await Promise.all([
      this.ref('visits').orderByChild('visitorKey').equalTo(key).once('value'),
      this.ref('pageViews').orderByChild('visitorKey').equalTo(key).once('value'),
      this.ref(`visitors/${key}`).once('value'),
    ]);
    const updates: Record<string, null> = {};
    const visitIds = Object.keys(visitsSnap.val() || {});
    const pvIds = Object.keys(pvSnap.val() || {});
    visitIds.forEach(id => { updates[`visits/${id}`] = null; });
    pvIds.forEach(id => { updates[`pageViews/${id}`] = null; });
    updates[`visitors/${key}`] = null;
    await this.db.ref(RTDB_ROOT).update(updates);
    return { visits: visitIds.length, pageViews: pvIds.length, visitor: visitorSnap.exists() };
  }
  private async purgeChild(child: string, field: string, cutoff: number): Promise<number> {
    let total = 0;
    // Delete in bounded batches to keep payloads small.
    for (let round = 0; round < 50; round++) {
      const snap = await this.ref(child).orderByChild(field).endAt(cutoff - 1).limitToFirst(500).once('value');
      const ids = Object.keys(snap.val() || {});
      if (ids.length === 0) break;
      const updates: Record<string, null> = {};
      ids.forEach(id => { updates[id] = null; });
      await this.ref(child).update(updates);
      total += ids.length;
      if (ids.length < 500) break;
    }
    return total;
  }
  async purgeBefore(cutoffMs: number, eventIdCutoffMs: number) {
    const visitors = await this.purgeChild('visitors', 'lastSeenAt', cutoffMs);
    const visits = await this.purgeChild('visits', 'lastActivityAt', cutoffMs);
    const pageViews = await this.purgeChild('pageViews', 'at', cutoffMs);
    let eventIds = 0;
    for (let round = 0; round < 50; round++) {
      const snap = await this.ref('eventIds').orderByValue().endAt(eventIdCutoffMs - 1).limitToFirst(500).once('value');
      const ids = Object.keys(snap.val() || {});
      if (ids.length === 0) break;
      const updates: Record<string, null> = {};
      ids.forEach(id => { updates[id] = null; });
      await this.ref('eventIds').update(updates);
      eventIds += ids.length;
      if (ids.length < 500) break;
    }
    return { visitors, visits, pageViews, eventIds };
  }
}

// ---------------------------------------------------------------------------
// Store resolution
// ---------------------------------------------------------------------------

type AdminDbProvider = () => Promise<Database | null>;
let adminDbProvider: AdminDbProvider = async () => null;
let localStore: LocalAnalyticsStore | null = null;
let overrideStore: AnalyticsStore | null = null;

export function configureVisitorAnalytics(opts: { getAdminDb?: AdminDbProvider }) {
  if (opts.getAdminDb) adminDbProvider = opts.getAdminDb;
}

/** Testing hook: force a specific store (or reset with null). */
export function setVisitorAnalyticsStoreForTesting(store: AnalyticsStore | null) {
  overrideStore = store;
}

function getLocalStore(): LocalAnalyticsStore {
  if (!localStore) {
    localStore = new LocalAnalyticsStore(isTestMode() ? null : path.join(resolveDataDir(), 'visitor_analytics.json'));
  }
  return localStore;
}

async function resolveStore(): Promise<AnalyticsStore> {
  if (overrideStore) return overrideStore;
  if (!isTestMode()) {
    try {
      const db = await adminDbProvider();
      if (db) return new RtdbAnalyticsStore(db);
    } catch (err) {
      console.warn('[VisitorAnalytics] Admin RTDB unavailable, using local store:', (err as Error)?.message);
    }
  }
  return getLocalStore();
}

// ---------------------------------------------------------------------------
// Core logic
// ---------------------------------------------------------------------------

function newVisitId(now: number): string {
  return `v_${now.toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
}

export async function recordVisitorEvent(input: TrackInput, storeArg?: AnalyticsStore): Promise<TrackResult> {
  const store = storeArg || (await resolveStore());
  const now = input.now ?? Date.now();
  const page = sanitizePage(input.page) || '/';
  const visitorKey = pseudonymiseVisitorId(input.visitorId);

  const claimed = await store.claimEvent(input.eventId, now);
  if (!claimed) {
    return { duplicate: true, visitType: 'returning', isNewVisit: false, visitId: '' };
  }

  const device: DeviceInfo = {
    ...parseUserAgent(input.userAgent),
    ...(cleanShort(input.screen, 11, /^\d{2,5}x\d{2,5}$/) ? { screen: cleanShort(input.screen, 11, /^\d{2,5}x\d{2,5}$/) } : {}),
    ...(cleanShort(input.language, 20, /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/) ? { language: cleanShort(input.language, 20, /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/) } : {}),
    ...(cleanShort(input.timezone, 40, /^[A-Za-z_]+(\/[A-Za-z0-9_+\-]+){0,2}$/) ? { timezone: cleanShort(input.timezone, 40, /^[A-Za-z_]+(\/[A-Za-z0-9_+\-]+){0,2}$/) } : {}),
  };

  // Decide classification atomically inside the visitor transaction.
  let decided: { visitType: VisitType; isNewVisit: boolean; visitId: string } | null = null;
  const candidateVisitId = newVisitId(now);
  const visitor = await store.updateVisitor(visitorKey, cur => {
    if (!cur) {
      decided = { visitType: 'new', isNewVisit: true, visitId: candidateVisitId };
      return {
        visitorKey,
        firstSeenAt: now,
        lastSeenAt: now,
        currentVisitId: candidateVisitId,
        currentVisitStartedAt: now,
        totalVisits: 1,
        totalPageViews: 1,
        lastPage: page,
        device,
      };
    }
    const inactiveFor = now - Number(cur.lastSeenAt || 0);
    if (inactiveFor >= SESSION_INACTIVITY_MS || !cur.currentVisitId) {
      decided = { visitType: 'returning', isNewVisit: true, visitId: candidateVisitId };
      return {
        ...cur,
        lastSeenAt: Math.max(now, Number(cur.lastSeenAt || 0)),
        currentVisitId: candidateVisitId,
        currentVisitStartedAt: now,
        totalVisits: Number(cur.totalVisits || 0) + 1,
        totalPageViews: Number(cur.totalPageViews || 0) + 1,
        lastPage: page,
        device,
      };
    }
    decided = { visitType: cur.totalVisits > 1 ? 'returning' : 'new', isNewVisit: false, visitId: cur.currentVisitId };
    return {
      ...cur,
      lastSeenAt: Math.max(now, Number(cur.lastSeenAt || 0)),
      totalPageViews: Number(cur.totalPageViews || 0) + 1,
      lastPage: page,
      device,
    };
  });

  const outcome = decided || { visitType: 'new' as VisitType, isNewVisit: false, visitId: visitor.currentVisitId };
  const referrerHost = referrerHostOf(input.referrer, input.host);

  await store.updateVisit(outcome.visitId, cur => {
    if (!cur) {
      return {
        visitId: outcome.visitId,
        visitorKey,
        type: outcome.visitType,
        startedAt: now,
        lastActivityAt: now,
        pageCount: 1,
        entryPage: page,
        lastPage: page,
        referrerHost,
        device,
      };
    }
    return {
      ...cur,
      lastActivityAt: Math.max(now, Number(cur.lastActivityAt || 0)),
      pageCount: Number(cur.pageCount || 0) + 1,
      lastPage: page,
    };
  });

  await store.addPageView({ eventId: input.eventId, visitorKey, visitId: outcome.visitId, page, at: now });
  return { duplicate: false, ...outcome };
}

export function rangeToSince(range: string, now = Date.now()): number {
  const day = 24 * 60 * 60 * 1000;
  switch (range) {
    case '24h': return now - day;
    case '7d': return now - 7 * day;
    case '30d': return now - 30 * day;
    case '90d': return now - 90 * day;
    case 'all': return 0;
    default: return now - 7 * day;
  }
}

function dayKeyIST(ms: number): string {
  // Business is in India: bucket by IST calendar day.
  return new Date(ms + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function topCounts(values: string[], limit = 8) {
  const counts = new Map<string, number>();
  values.forEach(v => counts.set(v || 'Unknown', (counts.get(v || 'Unknown') || 0) + 1));
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([label, count]) => ({ label, count }));
}

export async function getVisitorAnalyticsSummary(range: string, storeArg?: AnalyticsStore, now = Date.now()) {
  const store = storeArg || (await resolveStore());
  const since = rangeToSince(range, now);
  const [visits, visitors, pageViews] = await Promise.all([
    store.listVisitsSince(since, MAX_AGGREGATE_ROWS),
    store.listVisitorsSeenSince(since, MAX_AGGREGATE_ROWS),
    store.listPageViewsSince(since, MAX_AGGREGATE_ROWS),
  ]);

  const newVisits = visits.filter(v => v.type === 'new');
  const returningVisits = visits.filter(v => v.type === 'returning');
  const returningVisitorKeys = new Set(returningVisits.map(v => v.visitorKey));
  const newVisitorCount = visitors.filter(v => v.firstSeenAt >= since).length;

  const daily = new Map<string, { date: string; newVisits: number; returningVisits: number; pageViews: number }>();
  const bump = (ms: number) => {
    const k = dayKeyIST(ms);
    if (!daily.has(k)) daily.set(k, { date: k, newVisits: 0, returningVisits: 0, pageViews: 0 });
    return daily.get(k)!;
  };
  visits.forEach(v => { const d = bump(v.startedAt); if (v.type === 'new') d.newVisits++; else d.returningVisits++; });
  pageViews.forEach(p => { bump(p.at).pageViews++; });

  return {
    range,
    since: since ? new Date(since).toISOString() : null,
    generatedAt: new Date(now).toISOString(),
    storage: store.kind,
    retentionDays: getRetentionDays(),
    sessionInactivityMinutes: SESSION_INACTIVITY_MS / 60000,
    truncated: visits.length >= MAX_AGGREGATE_ROWS || pageViews.length >= MAX_AGGREGATE_ROWS,
    totals: {
      uniqueVisitors: visitors.length,
      newVisitors: newVisitorCount,
      returningVisitors: returningVisitorKeys.size,
      totalVisits: visits.length,
      newVisits: newVisits.length,
      returningVisits: returningVisits.length,
      pageViews: pageViews.length,
    },
    daily: [...daily.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-90),
    topPages: topCounts(pageViews.map(p => p.page), 10),
    devices: topCounts(visits.map(v => v.device?.deviceType || 'unknown'), 5),
    browsers: topCounts(visits.map(v => v.device?.browser || 'Other'), 8),
    operatingSystems: topCounts(visits.map(v => v.device?.os || 'Other'), 8),
    referrers: topCounts(visits.map(v => v.referrerHost).filter(Boolean), 8),
    recentVisits: visits.slice(0, 200),
  };
}

export async function getVisitorHistory(visitorKey: string, storeArg?: AnalyticsStore) {
  const store = storeArg || (await resolveStore());
  return store.getVisitorHistory(visitorKey);
}

export async function eraseVisitor(visitorKey: string, storeArg?: AnalyticsStore) {
  const store = storeArg || (await resolveStore());
  return store.deleteVisitor(visitorKey);
}

export async function purgeExpiredVisitorData(storeArg?: AnalyticsStore, now = Date.now()) {
  const store = storeArg || (await resolveStore());
  const cutoff = now - getRetentionDays() * 24 * 60 * 60 * 1000;
  return store.purgeBefore(cutoff, now - EVENT_ID_TTL_MS);
}

let purgeTimer: NodeJS.Timeout | null = null;
export function startVisitorAnalyticsRetentionJob() {
  if (purgeTimer || isTestMode()) return;
  const run = () => {
    purgeExpiredVisitorData()
      .then(r => {
        const total = r.visitors + r.visits + r.pageViews;
        if (total > 0) console.log(`[VisitorAnalytics] Retention purge removed ${total} record(s).`, r);
      })
      .catch(err => console.warn('[VisitorAnalytics] Retention purge notice:', err?.message || err));
  };
  const first = setTimeout(run, 60 * 1000);
  first.unref?.();
  purgeTimer = setInterval(run, 6 * 60 * 60 * 1000);
  purgeTimer.unref?.();
}

// ---------------------------------------------------------------------------
// HTTP layer
// ---------------------------------------------------------------------------

const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function rateLimited(key: string, limit: number, windowMs = 60 * 1000): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    if (rateBuckets.size > 20000) {
      for (const [k, b] of rateBuckets) if (b.resetAt <= now) rateBuckets.delete(k);
    }
    return false;
  }
  bucket.count += 1;
  return bucket.count > limit;
}

export function resetVisitorAnalyticsRateLimitsForTesting() {
  rateBuckets.clear();
}

function isSameOrigin(req: Request): boolean {
  const origin = req.get('origin');
  if (!origin) return true; // same-origin navigations / sendBeacon without Origin
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const host = String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim().toLowerCase();
    return Boolean(host) && originHost === host;
  } catch {
    return false;
  }
}

function noStore(res: Response) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
}

export function createVisitorAnalyticsRouter(opts: { requireAdmin: (req: Request, res: Response, next: NextFunction) => void }): Router {
  const router = express.Router();

  // Public: record a page view (consent required).
  router.post('/analytics/visit', async (req, res) => {
    noStore(res);
    try {
      if (!isSameOrigin(req)) return res.status(403).json({ success: false, code: 'ORIGIN_NOT_ALLOWED' });
      const ip = String(req.ip || req.socket?.remoteAddress || 'unknown');
      if (rateLimited(`visit:${ip}`, 120)) {
        res.setHeader('Retry-After', '60');
        return res.status(429).json({ success: false, code: 'RATE_LIMITED' });
      }
      const body = (req.body && typeof req.body === 'object') ? req.body : {};
      const consent = body.consent;
      if (!consent || consent.analytics !== true || typeof consent.version !== 'string') {
        return res.status(403).json({ success: false, code: 'CONSENT_REQUIRED' });
      }
      const userAgent = String(req.get('user-agent') || '').slice(0, 512);
      if (isBotUserAgent(userAgent)) {
        return res.status(202).json({ success: true, ignored: 'bot' });
      }
      if (!isValidVisitorId(body.visitorId) || !isValidEventId(body.eventId)) {
        return res.status(400).json({ success: false, code: 'INVALID_PAYLOAD' });
      }
      const page = sanitizePage(body.page);
      if (!page) return res.status(400).json({ success: false, code: 'INVALID_PAGE' });
      if (page.startsWith('/admin') || page.startsWith('/operator')) {
        return res.status(202).json({ success: true, ignored: 'internal_route' });
      }
      if (rateLimited(`visitor:${body.visitorId}`, 60)) {
        return res.status(429).json({ success: false, code: 'RATE_LIMITED' });
      }

      const result = await recordVisitorEvent({
        visitorId: body.visitorId,
        eventId: body.eventId,
        page,
        referrer: typeof body.referrer === 'string' ? body.referrer.slice(0, 500) : '',
        screen: body.screen,
        language: body.language,
        timezone: body.timezone,
        userAgent,
        host: String(req.get('host') || ''),
      });
      return res.json({ success: true, duplicate: result.duplicate, visitType: result.duplicate ? undefined : result.visitType, newVisit: result.isNewVisit });
    } catch (err: any) {
      console.error('[VisitorAnalytics] track error:', err?.message || err);
      return res.status(500).json({ success: false, code: 'TRACK_FAILED' });
    }
  });

  // Public: visitor erases their own analytics data (consent withdrawal).
  router.post('/analytics/visitor/forget', async (req, res) => {
    noStore(res);
    try {
      if (!isSameOrigin(req)) return res.status(403).json({ success: false, code: 'ORIGIN_NOT_ALLOWED' });
      const ip = String(req.ip || 'unknown');
      if (rateLimited(`forget:${ip}`, 10)) return res.status(429).json({ success: false, code: 'RATE_LIMITED' });
      const visitorId = req.body?.visitorId;
      if (!isValidVisitorId(visitorId)) return res.status(400).json({ success: false, code: 'INVALID_PAYLOAD' });
      const removed = await eraseVisitor(pseudonymiseVisitorId(visitorId));
      return res.json({ success: true, removed });
    } catch (err: any) {
      console.error('[VisitorAnalytics] forget error:', err?.message || err);
      return res.status(500).json({ success: false, code: 'FORGET_FAILED' });
    }
  });

  // Admin: dashboard summary.
  router.get('/admin/visitor-analytics', opts.requireAdmin, async (req, res) => {
    noStore(res);
    try {
      const range = ['24h', '7d', '30d', '90d', 'all'].includes(String(req.query.range)) ? String(req.query.range) : '7d';
      const summary = await getVisitorAnalyticsSummary(range);
      return res.json({ success: true, ...summary });
    } catch (err: any) {
      console.error('[VisitorAnalytics] summary error:', err?.message || err);
      return res.status(500).json({ success: false, error: 'Failed to load visitor analytics' });
    }
  });

  // Admin: one visitor's visit history.
  router.get('/admin/visitor-analytics/visitors/:visitorKey', opts.requireAdmin, async (req, res) => {
    noStore(res);
    try {
      const key = String(req.params.visitorKey || '');
      if (!isValidVisitorKey(key)) return res.status(400).json({ success: false, error: 'Invalid visitor key' });
      const history = await getVisitorHistory(key);
      if (!history.visitor && history.visits.length === 0) return res.status(404).json({ success: false, error: 'Visitor not found' });
      return res.json({ success: true, ...history });
    } catch (err: any) {
      console.error('[VisitorAnalytics] history error:', err?.message || err);
      return res.status(500).json({ success: false, error: 'Failed to load visitor history' });
    }
  });

  // Admin: erase one visitor (DPDP erasure requests).
  router.delete('/admin/visitor-analytics/visitors/:visitorKey', opts.requireAdmin, async (req, res) => {
    noStore(res);
    try {
      const key = String(req.params.visitorKey || '');
      if (!isValidVisitorKey(key)) return res.status(400).json({ success: false, error: 'Invalid visitor key' });
      const removed = await eraseVisitor(key);
      return res.json({ success: true, removed });
    } catch (err: any) {
      console.error('[VisitorAnalytics] erase error:', err?.message || err);
      return res.status(500).json({ success: false, error: 'Failed to erase visitor' });
    }
  });

  // Admin: run the retention purge now.
  router.post('/admin/visitor-analytics/purge', opts.requireAdmin, async (_req, res) => {
    noStore(res);
    try {
      const removed = await purgeExpiredVisitorData();
      return res.json({ success: true, retentionDays: getRetentionDays(), removed });
    } catch (err: any) {
      console.error('[VisitorAnalytics] purge error:', err?.message || err);
      return res.status(500).json({ success: false, error: 'Failed to purge visitor analytics' });
    }
  });

  return router;
}
