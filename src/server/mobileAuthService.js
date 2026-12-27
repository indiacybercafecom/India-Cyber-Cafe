/**
 * Mobile (Android app) Google sign-in bridge.
 *
 * Flow:
 *  1. App opens Chrome at /auth/google-start?app_mode=1 (Google redirect sign-in runs in Chrome only).
 *  2. Page POSTs the Firebase ID token to /api/auth/mobile-session-exchange -> one-time code (60 s).
 *  3. Page navigates to /app-auth/callback?code=... which hands the code to the verified Android App Link.
 *  4. App POSTs the code to /api/auth/redeem-exchange-code -> Firebase custom token (HTTPS body only).
 *
 * Codes are 256-bit random, stored only as SHA-256 hashes in RTDB, consumed with a transaction.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express from 'express';
import { getFirebaseAdminServices } from './storeOrderService.js';
// Long enough for Chrome -> App Link -> app cold start -> redeem; configurable, clamped 30..300 s.
const CODE_TTL_MS = Math.min(300, Math.max(30, Number(process.env.MOBILE_AUTH_CODE_TTL_SECONDS) || 120)) * 1000;
const CODES_PATH = 'mobileAuthExchangeCodes';
const CODE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const DEFAULT_APP_LINK = 'https://b.indiacybercafe.com/app-auth/open';
const DEFAULT_PACKAGE = 'com.indiacybercafe.app';
function hashCode(code) {
    return crypto.createHash('sha256').update(code).digest('hex');
}
/** Safe log id: first 8 hex of the code's SHA-256 (never the code or any token). */
function logId(code) { return hashCode(code).slice(0, 8); }
function logMobileAuth(event, fields = {}) {
    console.log(`[mobileAuth] ${event} ${JSON.stringify({ ...fields, at: new Date().toISOString() })}`);
}
function noStore(res) {
    res.set('Cache-Control', 'no-store, max-age=0');
    res.set('Pragma', 'no-cache');
}
// Lightweight per-IP limiter (in-memory, per instance).
const hits = new Map();
function rateLimited(req, limit = 20, windowMs = 60_000) {
    const ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim() || 'unknown';
    const now = Date.now();
    const cur = hits.get(ip);
    if (!cur || now - cur.t > windowMs) {
        hits.set(ip, { n: 1, t: now });
        return false;
    }
    cur.n += 1;
    if (hits.size > 5000)
        hits.clear();
    return cur.n > limit;
}
export async function createExchangeCode(uid) {
    const admin = getFirebaseAdminServices();
    if (!admin)
        throw new Error('admin_unavailable');
    const code = crypto.randomBytes(32).toString('base64url');
    const now = Date.now();
    const expiresAt = now + CODE_TTL_MS;
    // Awaited write: the code is durable in RTDB before the response (and callback URL) is returned.
    await admin.db.ref(`${CODES_PATH}/${hashCode(code)}`).set({ uid, expiresAt, createdAt: now });
    logMobileAuth('code_created', { id: logId(code), ttlMs: CODE_TTL_MS });
    return { code, expiresAt };
}
/**
 * Atomically consume: returns the uid once; reused/expired/unknown -> reason.
 *
 * ROOT-CAUSE FIX: the Admin SDK runs a transaction's update function first against its
 * local cache, which is empty (null) on a fresh server. The previous version aborted on
 * null, so the transaction never reached the server value and every valid code was
 * reported as invalid. Now null is answered with a no-op delete, the SDK retries with the
 * real server value, and only the final invocation's value is trusted.
 */
export async function consumeExchangeCode(code) {
    const admin = getFirebaseAdminServices();
    if (!admin)
        throw new Error('admin_unavailable');
    const ref = admin.db.ref(`${CODES_PATH}/${hashCode(code)}`);
    let captured = null;
    const result = await ref.transaction((current) => {
        captured = current ?? null;
        return null; // delete = consume (no-op when absent)
    }, undefined, false);
    const stored = captured;
    if (!result.committed || !stored || !stored.uid) {
        logMobileAuth('redeem_rejected', { id: logId(code), reason: 'not_found_or_used', committed: result.committed });
        return { error: 'invalid_code' };
    }
    const now = Date.now();
    if (now > Number(stored.expiresAt)) {
        logMobileAuth('redeem_rejected', { id: logId(code), reason: 'expired', ageMs: now - Number(stored.createdAt), ttlMs: Number(stored.expiresAt) - Number(stored.createdAt) });
        return { error: 'expired_code' };
    }
    logMobileAuth('redeem_consumed', { id: logId(code), ageMs: now - Number(stored.createdAt) });
    return { uid: stored.uid };
}
/** Non-consuming check used by the browser callback page. */
export async function peekExchangeCode(code) {
    const admin = getFirebaseAdminServices();
    if (!admin)
        throw new Error('admin_unavailable');
    const snap = await admin.db.ref(`${CODES_PATH}/${hashCode(code)}`).get();
    if (!snap.exists())
        return 'invalid';
    const v = snap.val();
    return Date.now() > Number(v.expiresAt) ? 'expired' : 'valid';
}
async function sweepExpired() {
    const admin = getFirebaseAdminServices();
    if (!admin)
        return;
    try {
        const snap = await admin.db.ref(CODES_PATH).orderByChild('expiresAt').endAt(Date.now() - CODE_TTL_MS).limitToFirst(200).get();
        const updates = {};
        snap.forEach(child => { updates[child.key] = null; });
        if (Object.keys(updates).length)
            await admin.db.ref(CODES_PATH).update(updates);
    }
    catch { /* best effort */ }
}
function escapeHtml(s) {
    return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function callbackPage(title, body, appUrl, intentUrl) {
    const openScript = appUrl
        ? `<script>setTimeout(function(){location.replace(${JSON.stringify(appUrl)});},150);</script>`
        : '';
    const buttons = appUrl
        ? `<a class="btn" href="${escapeHtml(intentUrl || appUrl)}">Open India Cyber Cafe app</a>`
        : `<a class="btn" href="/auth/google-start?app_mode=1">Try again</a>`;
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><title>${escapeHtml(title)}</title><style>body{font-family:system-ui,sans-serif;background:#f8fafc;color:#0f172a;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:24px}main{background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:28px;max-width:420px;text-align:center}h1{font-size:20px;color:#000080;margin:0 0 8px}p{color:#475569;font-size:14px;line-height:1.5}.btn{display:inline-block;margin-top:12px;background:#000080;color:#fff;text-decoration:none;padding:12px 20px;border-radius:12px;font-weight:700}</style></head><body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(body)}</p>${buttons}</main>${openScript}</body></html>`;
}
export function createMobileAuthRouter() {
    const router = express.Router();
    const sweep = setInterval(sweepExpired, 5 * 60_000);
    sweep.unref?.();
    const bodyParsers = [express.urlencoded({ extended: false, limit: '8kb' }), express.text({ type: 'text/plain', limit: '8kb' })];
    const readBody = (req) => {
        let body = req.body;
        if (typeof body === 'string') {
            try {
                body = JSON.parse(body);
            }
            catch {
                body = { code: body };
            }
        }
        return body || {};
    };
    // Every response carries both `success` (Android contract) and `ok` (website).
    const send = (res, status, payload) => {
        const success = status >= 200 && status < 300;
        return res.status(status).json({ success, ok: success, ...payload });
    };
    /** Code -> Firebase custom token (single use). Shared by both endpoints. */
    async function redeemCode(req, res, rawCode, endpoint) {
        const code = String(rawCode || '').trim();
        if (!CODE_PATTERN.test(code)) {
            logMobileAuth('redeem_rejected', { endpoint, reason: 'bad_format', len: code.length, contentType: String(req.headers['content-type'] || '') });
            return send(res, 400, { error: 'invalid_code', message: 'Exchange code is missing or malformed.' });
        }
        const admin = getFirebaseAdminServices();
        if (!admin)
            return send(res, 503, { error: 'auth_unavailable', message: 'Authentication service unavailable.' });
        try {
            const consumed = await consumeExchangeCode(code);
            if ('error' in consumed) {
                return send(res, consumed.error === 'expired_code' ? 410 : 400, {
                    error: consumed.error,
                    message: consumed.error === 'expired_code' ? 'Exchange code expired.' : 'Exchange code invalid or already used.'
                });
            }
            // Confirm the UID still exists and is enabled before minting a token.
            const record = await admin.auth.getUser(consumed.uid);
            if (record.disabled) {
                logMobileAuth('redeem_rejected', { endpoint, reason: 'user_disabled' });
                return send(res, 403, { error: 'user_disabled', message: 'This account is disabled.' });
            }
            const customToken = await admin.auth.createCustomToken(consumed.uid, { via: 'android_app_google' });
            logMobileAuth('custom_token_issued', { endpoint, id: logId(code) });
            return send(res, 200, { customToken, uid: consumed.uid, email: record.email || null, tokenType: 'firebase_custom_token', expiresIn: 3600 });
        }
        catch (err) {
            logMobileAuth('redeem_failed', { endpoint, reason: String(err?.code || err?.message || 'unknown').slice(0, 80) });
            return send(res, 500, { error: 'redeem_failed', message: 'Could not complete sign-in.' });
        }
    }
    /**
     * POST /api/auth/mobile-session-exchange
     *  - Android:  { "code": "<one-time code>" }          -> { success, customToken, uid, ... }
     *  - Website:  Authorization: Bearer <Firebase ID token> -> { success, code, expiresIn, callbackUrl }
     * A body `code` always means redeem; the ID-token path is used only when no code is sent.
     */
    router.post('/api/auth/mobile-session-exchange', ...bodyParsers, async (req, res) => {
        noStore(res);
        if (rateLimited(req, 30))
            return send(res, 429, { error: 'rate_limited', message: 'Too many attempts. Try again shortly.' });
        const body = readBody(req);
        const bodyCode = body.code ?? body.exchangeCode ?? body.exchange_code ?? req.query?.code;
        if (bodyCode)
            return redeemCode(req, res, String(bodyCode), 'mobile-session-exchange');
        const header = String(req.headers.authorization || '');
        const idToken = (header.startsWith('Bearer ') ? header.slice(7) : String(body.idToken || body.id_token || '')).trim();
        if (!idToken || idToken.length > 8192) {
            logMobileAuth('exchange_rejected', { reason: 'missing_code_and_id_token', contentType: String(req.headers['content-type'] || ''), keys: Object.keys(body).slice(0, 5) });
            return send(res, 400, { error: 'missing_code', message: 'Send {"code":"..."} (Android) or a Firebase ID token (website).' });
        }
        const admin = getFirebaseAdminServices();
        if (!admin)
            return send(res, 503, { error: 'auth_unavailable', message: 'Authentication service unavailable.' });
        try {
            const decoded = await admin.auth.verifyIdToken(idToken, true);
            const { code, expiresAt } = await createExchangeCode(decoded.uid);
            return send(res, 200, { code, expiresAt, expiresIn: Math.round(CODE_TTL_MS / 1000), callbackUrl: `/app-auth/callback?code=${code}` });
        }
        catch (err) {
            const c = String(err?.code || '');
            if (c.startsWith('auth/')) {
                logMobileAuth('exchange_rejected', { reason: c });
                return send(res, 401, { error: 'invalid_id_token', message: 'Firebase ID token invalid or expired.' });
            }
            logMobileAuth('exchange_failed', { reason: String(err?.message || 'unknown').slice(0, 80) });
            return send(res, 500, { error: 'exchange_failed', message: 'Could not create exchange code.' });
        }
    });
    // Same redeem behaviour, kept for compatibility.
    router.post('/api/auth/redeem-exchange-code', ...bodyParsers, async (req, res) => {
        noStore(res);
        if (rateLimited(req, 30))
            return send(res, 429, { error: 'rate_limited', message: 'Too many attempts. Try again shortly.' });
        const body = readBody(req);
        return redeemCode(req, res, String(body.code ?? body.exchangeCode ?? req.query?.code ?? ''), 'redeem-exchange-code');
    });
    // Browser landing after Chrome sign-in: hands the one-time code to the verified App Link.
    router.get('/app-auth/callback', async (req, res) => {
        noStore(res);
        res.set('X-Robots-Tag', 'noindex');
        const code = String(req.query.code || '').trim();
        const fail = (status, title, msg) => res.status(status).type('html').send(callbackPage(title, msg));
        if (!CODE_PATTERN.test(code)) {
            logMobileAuth('callback_rejected', { reason: 'bad_format', len: code.length });
            return fail(400, 'Sign-in link invalid', 'This sign-in link is not valid. Please start Google sign-in again from the app.');
        }
        try {
            const state = await peekExchangeCode(code);
            logMobileAuth('callback_checked', { id: logId(code), state });
            if (state === 'expired')
                return fail(410, 'Sign-in link expired', 'This sign-in link expired. Please start Google sign-in again from the app.');
            if (state === 'invalid')
                return fail(400, 'Sign-in link already used', 'This sign-in link was already used or is not valid. Please start again from the app.');
        }
        catch {
            return fail(503, 'Sign-in unavailable', 'Sign-in is temporarily unavailable. Please try again in a moment.');
        }
        // Server-side 302 keeps the navigation inside the user-initiated Google sign-in chain,
        // which is what lets Chrome hand the verified App Link to the Android app.
        const base = process.env.ANDROID_APP_LINK_URL || DEFAULT_APP_LINK;
        const appUrl = `${base}${base.includes('?') ? '&' : '?'}code=${encodeURIComponent(code)}`;
        res.set('Referrer-Policy', 'no-referrer');
        return res.redirect(302, appUrl);
    });
    // App Link target opened in a browser (app not installed / link not verified).
    router.get('/app-auth/open', (req, res) => {
        noStore(res);
        res.status(200).type('html').send(callbackPage('Open the app', 'Please open this link with the India Cyber Cafe Android app to finish signing in.'));
    });
    // Digital Asset Links. Served explicitly (express.static ignores dot-folders) with JSON content type.
    router.get('/.well-known/assetlinks.json', (_req, res) => {
        res.set('Cache-Control', 'public, max-age=300');
        res.set('Access-Control-Allow-Origin', '*');
        const envFingerprints = String(process.env.ANDROID_APP_SHA256_CERT_FINGERPRINTS || '')
            .split(',').map(s => s.trim().toUpperCase()).filter(s => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(s));
        if (envFingerprints.length) {
            return res.status(200).type('application/json').send(JSON.stringify([{
                    relation: ['delegate_permission/common.handle_all_urls'],
                    target: { namespace: 'android_app', package_name: process.env.ANDROID_APP_PACKAGE || DEFAULT_PACKAGE, sha256_cert_fingerprints: envFingerprints }
                }], null, 2));
        }
        const candidates = [
            path.resolve(process.cwd(), 'dist', '.well-known', 'assetlinks.json'),
            path.resolve(process.cwd(), 'public', '.well-known', 'assetlinks.json')
        ];
        for (const file of candidates) {
            try {
                const raw = fs.readFileSync(file, 'utf8');
                JSON.parse(raw);
                return res.status(200).type('application/json').send(raw);
            }
            catch { /* try next */ }
        }
        return res.status(404).type('application/json').send('[]');
    });
    return router;
}
// ---- Firebase auth helper proxy: lets signInWithRedirect use this domain as authDomain (Chrome storage partitioning). ----
const FIREBASE_AUTH_HOST = 'https://india-cyber-cafe.firebaseapp.com';
export async function proxyFirebaseAuthHelper(req, res) {
    try {
        const upstream = await fetch(FIREBASE_AUTH_HOST + req.originalUrl, {
            method: req.method === 'HEAD' ? 'HEAD' : 'GET',
            headers: { 'user-agent': String(req.headers['user-agent'] || ''), accept: String(req.headers.accept || '*/*') },
            redirect: 'manual'
        });
        res.status(upstream.status);
        for (const h of ['content-type', 'cache-control', 'location', 'content-security-policy', 'x-frame-options']) {
            const v = upstream.headers.get(h);
            if (v)
                res.set(h, v);
        }
        const buf = Buffer.from(await upstream.arrayBuffer());
        return res.send(buf);
    }
    catch (err) {
        console.error('[mobileAuth] /__/ proxy failed:', err?.message || err);
        return res.status(502).send('Auth helper unavailable');
    }
}
