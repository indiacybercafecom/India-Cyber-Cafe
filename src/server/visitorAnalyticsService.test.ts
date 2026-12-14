/**
 * Visitor analytics tests. Run with:
 *   npx tsx --test src/server/visitorAnalyticsService.test.ts
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'net';

process.env.VISITOR_ANALYTICS_TEST_MODE = '1';
process.env.VISITOR_ANALYTICS_SALT = 'unit-test-salt';

const svc = await import('./visitorAnalyticsService.ts');
const {
  LocalAnalyticsStore,
  recordVisitorEvent,
  getVisitorAnalyticsSummary,
  getVisitorHistory,
  eraseVisitor,
  purgeExpiredVisitorData,
  pseudonymiseVisitorId,
  sanitizePage,
  parseUserAgent,
  referrerHostOf,
  createVisitorAnalyticsRouter,
  setVisitorAnalyticsStoreForTesting,
  resetVisitorAnalyticsRateLimitsForTesting,
  SESSION_INACTIVITY_MS,
} = svc;

const CHROME_ANDROID = 'Mozilla/5.0 (Linux; Android 14; 25053PC47I) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.135 Mobile Safari/537.36';
const SAFARI_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const VID_A = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const VID_B = 'ffeeddccbbaa99887766554433221100';
let seq = 0;
const eid = () => `evt${Date.now().toString(36)}${(seq++).toString().padStart(6, '0')}`;

let store: InstanceType<typeof LocalAnalyticsStore>;
beforeEach(() => {
  store = new LocalAnalyticsStore(null);
  setVisitorAnalyticsStoreForTesting(store);
  resetVisitorAnalyticsRateLimitsForTesting();
});

test('first visit is New, activity within 10 min continues the same visit, 10+ min later is Returning', async () => {
  const t0 = Date.UTC(2026, 11, 14, 4, 0, 0);
  const r1 = await recordVisitorEvent({ visitorId: VID_A, eventId: eid(), page: '/', userAgent: CHROME_ANDROID, now: t0 }, store);
  assert.equal(r1.visitType, 'new');
  assert.equal(r1.isNewVisit, true);

  const r2 = await recordVisitorEvent({ visitorId: VID_A, eventId: eid(), page: '/services', userAgent: CHROME_ANDROID, now: t0 + 9 * 60 * 1000 }, store);
  assert.equal(r2.isNewVisit, false, 'within 10 minutes = same visit');
  assert.equal(r2.visitId, r1.visitId);
  assert.equal(r2.visitType, 'new');

  // 10 minutes measured from the LAST activity (inactivity), not the visit start
  const r3 = await recordVisitorEvent({ visitorId: VID_A, eventId: eid(), page: '/store', userAgent: CHROME_ANDROID, now: t0 + 9 * 60 * 1000 + SESSION_INACTIVITY_MS - 1 }, store);
  assert.equal(r3.isNewVisit, false);

  const r4 = await recordVisitorEvent({ visitorId: VID_A, eventId: eid(), page: '/track', userAgent: CHROME_ANDROID, now: t0 + 9 * 60 * 1000 + SESSION_INACTIVITY_MS - 1 + SESSION_INACTIVITY_MS }, store);
  assert.equal(r4.visitType, 'returning');
  assert.equal(r4.isNewVisit, true);
  assert.notEqual(r4.visitId, r1.visitId);

  const history = await getVisitorHistory(pseudonymiseVisitorId(VID_A), store);
  assert.equal(history.visitor?.totalVisits, 2);
  assert.equal(history.visitor?.totalPageViews, 4);
  assert.equal(history.visits.length, 2);
  const first = history.visits.find(v => v.visitId === r1.visitId)!;
  assert.equal(first.pageCount, 3);
  assert.equal(first.entryPage, '/');
  assert.equal(first.lastPage, '/store');
  assert.equal(first.device.browser, 'Chrome');
  assert.equal(first.device.os, 'Android');
  assert.equal(first.device.deviceType, 'mobile');
});

test('duplicate events (same eventId) are ignored', async () => {
  const id = eid();
  const a = await recordVisitorEvent({ visitorId: VID_A, eventId: id, page: '/', userAgent: CHROME_ANDROID }, store);
  const b = await recordVisitorEvent({ visitorId: VID_A, eventId: id, page: '/', userAgent: CHROME_ANDROID }, store);
  assert.equal(a.duplicate, false);
  assert.equal(b.duplicate, true);
  const h = await getVisitorHistory(pseudonymiseVisitorId(VID_A), store);
  assert.equal(h.pageViews.length, 1);
  assert.equal(h.visitor?.totalPageViews, 1);
});

test('concurrent events for one visitor create exactly one visit', async () => {
  const now = Date.now();
  const results = await Promise.all(
    Array.from({ length: 10 }, () => recordVisitorEvent({ visitorId: VID_B, eventId: eid(), page: '/', userAgent: SAFARI_MAC, now }, store))
  );
  assert.equal(new Set(results.map(r => r.visitId)).size, 1);
  assert.equal(results.filter(r => r.isNewVisit).length, 1);
});

test('raw FingerprintJS visitorId is never stored (pseudonymised with HMAC)', async () => {
  await recordVisitorEvent({ visitorId: VID_A, eventId: eid(), page: '/', userAgent: CHROME_ANDROID }, store);
  const summary = await getVisitorAnalyticsSummary('7d', store);
  const serialized = JSON.stringify(summary) + JSON.stringify(await getVisitorHistory(pseudonymiseVisitorId(VID_A), store));
  assert.ok(!serialized.includes(VID_A));
  assert.match(pseudonymiseVisitorId(VID_A), /^[a-f0-9]{32}$/);
});

test('page sanitising strips query/hash and masks tokens, emails and phone numbers', () => {
  assert.equal(sanitizePage('/reset-password?oobCode=abc123&mode=x#top'), '/reset-password');
  assert.equal(sanitizePage('https://indiacybercafe.com/store/t-shirts?x=1'), '/store/t-shirts');
  assert.equal(sanitizePage('/download/a8f9c0d1e2f3a4b5c6d7e8f9a0b1'), '/download/:id');
  assert.equal(sanitizePage('/u/someone@example.com'), '/u/:redacted');
  assert.equal(sanitizePage('/u/9876543210'), '/u/:redacted');
  assert.equal(sanitizePage('javascript:alert(1)'), null);
  assert.equal(sanitizePage(''), null);
  assert.equal(sanitizePage('/<script>alert(1)</script>'), '/scriptalert1/script');
});

test('user agent parsing and referrer host', () => {
  assert.deepEqual(parseUserAgent(SAFARI_MAC), { deviceType: 'desktop', os: 'macOS', browser: 'Safari', browserVersion: '18' });
  assert.equal(parseUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1').browser, 'Chrome');
  assert.equal(parseUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0').browser, 'Edge');
  assert.equal(referrerHostOf('https://www.google.com/search?q=secret', 'indiacybercafe.com'), 'www.google.com');
  assert.equal(referrerHostOf('https://indiacybercafe.com/services', 'indiacybercafe.com'), '');
});

test('summary totals: unique, new, returning visitors and visits', async () => {
  const now = Date.now();
  await recordVisitorEvent({ visitorId: VID_A, eventId: eid(), page: '/', userAgent: CHROME_ANDROID, now: now - 60 * 60 * 1000 }, store);
  await recordVisitorEvent({ visitorId: VID_A, eventId: eid(), page: '/services', userAgent: CHROME_ANDROID, now: now - 10 * 60 * 1000 }, store);
  await recordVisitorEvent({ visitorId: VID_B, eventId: eid(), page: '/', userAgent: SAFARI_MAC, now: now - 5 * 60 * 1000 }, store);
  const s = await getVisitorAnalyticsSummary('24h', store, now);
  assert.equal(s.totals.uniqueVisitors, 2);
  assert.equal(s.totals.newVisitors, 2);
  assert.equal(s.totals.returningVisitors, 1);
  assert.equal(s.totals.totalVisits, 3);
  assert.equal(s.totals.newVisits, 2);
  assert.equal(s.totals.returningVisits, 1);
  assert.equal(s.totals.pageViews, 3);
  assert.equal(s.recentVisits[0].visitorKey, pseudonymiseVisitorId(VID_B));
  assert.ok(s.topPages.some(p => p.label === '/' && p.count === 2));
});

test('erase visitor and retention purge', async () => {
  const now = Date.now();
  const old = now - 400 * 24 * 60 * 60 * 1000;
  await recordVisitorEvent({ visitorId: VID_A, eventId: eid(), page: '/', userAgent: CHROME_ANDROID, now: old }, store);
  await recordVisitorEvent({ visitorId: VID_B, eventId: eid(), page: '/', userAgent: SAFARI_MAC, now }, store);
  const purged = await purgeExpiredVisitorData(store, now);
  assert.equal(purged.visitors, 1);
  assert.equal(purged.visits, 1);
  assert.equal(purged.pageViews, 1);
  assert.equal((await getVisitorHistory(pseudonymiseVisitorId(VID_A), store)).visitor, null);

  const erased = await eraseVisitor(pseudonymiseVisitorId(VID_B), store);
  assert.deepEqual(erased, { visits: 1, pageViews: 1, visitor: true });
  const s = await getVisitorAnalyticsSummary('all', store, now);
  assert.equal(s.totals.uniqueVisitors, 0);
});

// ---------------------------------------------------------------------------
// HTTP API
// ---------------------------------------------------------------------------

async function withServer(fn: (base: string) => Promise<void>) {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  const requireAdmin = (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.headers.authorization === 'Bearer admin') return next();
    if (req.headers.authorization) return res.status(403).json({ success: false, error: 'Admin privileges required' });
    return res.status(401).json({ success: false, error: 'Authentication required' });
  };
  app.use('/api', createVisitorAnalyticsRouter({ requireAdmin }));
  const server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    await fn(base);
  } finally {
    await new Promise(r => server.close(r));
  }
}

const post = (base: string, path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': CHROME_ANDROID, ...headers },
    body: JSON.stringify(body),
  });

const consent = { analytics: true, version: '2026.1' };

test('API: tracks a consented visit and classifies new/returning', async () => {
  await withServer(async base => {
    const r = await post(base, '/api/analytics/visit', { visitorId: VID_A, eventId: eid(), page: '/services?x=1', consent });
    assert.equal(r.status, 200);
    const j: any = await r.json();
    assert.equal(j.visitType, 'new');
    assert.equal(j.newVisit, true);
    assert.equal(r.headers.get('cache-control')?.includes('no-store'), true);
  });
});

test('API: rejects missing consent, bad payloads, cross-origin, bots and admin routes', async () => {
  await withServer(async base => {
    assert.equal((await post(base, '/api/analytics/visit', { visitorId: VID_A, eventId: eid(), page: '/' })).status, 403);
    assert.equal((await post(base, '/api/analytics/visit', { visitorId: VID_A, eventId: eid(), page: '/', consent: { analytics: false, version: '1' } })).status, 403);
    assert.equal((await post(base, '/api/analytics/visit', { visitorId: 'x', eventId: eid(), page: '/', consent })).status, 400);
    assert.equal((await post(base, '/api/analytics/visit', { visitorId: VID_A, eventId: 'bad id!', page: '/', consent })).status, 400);
    assert.equal((await post(base, '/api/analytics/visit', { visitorId: VID_A, eventId: eid(), page: 'nope', consent })).status, 400);
    assert.equal((await post(base, '/api/analytics/visit', { visitorId: VID_A, eventId: eid(), page: '/', consent }, { Origin: 'https://evil.example' })).status, 403);
    const bot = await post(base, '/api/analytics/visit', { visitorId: VID_A, eventId: eid(), page: '/', consent }, { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' });
    assert.equal(bot.status, 202);
    const adm = await post(base, '/api/analytics/visit', { visitorId: VID_A, eventId: eid(), page: '/admin/users', consent });
    assert.equal(adm.status, 202);
    const s = await getVisitorAnalyticsSummary('all', store);
    assert.equal(s.totals.pageViews, 0);
  });
});

test('API: duplicate event is reported and not double counted', async () => {
  await withServer(async base => {
    const body = { visitorId: VID_A, eventId: eid(), page: '/', consent };
    await post(base, '/api/analytics/visit', body);
    const r2: any = await (await post(base, '/api/analytics/visit', body)).json();
    assert.equal(r2.duplicate, true);
    assert.equal((await getVisitorAnalyticsSummary('all', store)).totals.pageViews, 1);
  });
});

test('API: per-visitor rate limiting', async () => {
  await withServer(async base => {
    let limited = 0;
    for (let i = 0; i < 65; i++) {
      const r = await post(base, '/api/analytics/visit', { visitorId: VID_B, eventId: eid(), page: '/', consent });
      if (r.status === 429) limited++;
    }
    assert.ok(limited >= 1);
  });
});

test('API: admin endpoints require admin auth and return dashboard data', async () => {
  await withServer(async base => {
    await post(base, '/api/analytics/visit', { visitorId: VID_A, eventId: eid(), page: '/', consent });
    assert.equal((await fetch(`${base}/api/admin/visitor-analytics`)).status, 401);
    assert.equal((await fetch(`${base}/api/admin/visitor-analytics`, { headers: { Authorization: 'Bearer user' } })).status, 403);
    const ok = await fetch(`${base}/api/admin/visitor-analytics?range=24h`, { headers: { Authorization: 'Bearer admin' } });
    assert.equal(ok.status, 200);
    const j: any = await ok.json();
    assert.equal(j.totals.uniqueVisitors, 1);
    assert.equal(j.totals.newVisits, 1);
    const key = pseudonymiseVisitorId(VID_A);
    const h: any = await (await fetch(`${base}/api/admin/visitor-analytics/visitors/${key}`, { headers: { Authorization: 'Bearer admin' } })).json();
    assert.equal(h.visits.length, 1);
    assert.equal((await fetch(`${base}/api/admin/visitor-analytics/visitors/not-a-key`, { headers: { Authorization: 'Bearer admin' } })).status, 400);
    const del = await fetch(`${base}/api/admin/visitor-analytics/visitors/${key}`, { method: 'DELETE', headers: { Authorization: 'Bearer admin' } });
    assert.equal(del.status, 200);
    const purge = await fetch(`${base}/api/admin/visitor-analytics/purge`, { method: 'POST', headers: { Authorization: 'Bearer admin' } });
    assert.equal(purge.status, 200);
  });
});

test('API: visitor can erase own data on consent withdrawal', async () => {
  await withServer(async base => {
    await post(base, '/api/analytics/visit', { visitorId: VID_A, eventId: eid(), page: '/', consent });
    const r: any = await (await post(base, '/api/analytics/visitor/forget', { visitorId: VID_A })).json();
    assert.equal(r.removed.visitor, true);
    assert.equal((await getVisitorAnalyticsSummary('all', store)).totals.uniqueVisitors, 0);
  });
});
