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
const CODE_TTL_MS = 60_000;
const CODES_PATH = 'mobileAuthExchangeCodes';
const CODE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const DEFAULT_APP_LINK = 'https://b.indiacybercafe.com/app-auth/open';
const DEFAULT_PACKAGE = 'com.indiacybercafe.app';
function hashCode(code) {
    return crypto.createHash('sha256').update(code).digest('hex');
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
    await admin.db.ref(`${CODES_PATH}/${hashCode(code)}`).set({ uid, expiresAt, createdAt: now });
    return { code, expiresAt };
}
/** Atomically consume: returns the uid once; reused/expired/unknown -> reason. */
export async function consumeExchangeCode(code) {
    const admin = getFirebaseAdminServices();
    if (!admin)
        throw new Error('admin_unavailable');
    const ref = admin.db.ref(`${CODES_PATH}/${hashCode(code)}`);
    let captured = null;
    const result = await ref.transaction((current) => {
        if (!current) {
            captured = null;
            return;
        } // abort: nothing to consume
        captured = current;
        return null; // delete = consume
    }, undefined, false);
    if (!result.committed || !captured)
        return { error: 'invalid_code' };
    const stored = captured;
    if (!stored.uid || Date.now() > Number(stored.expiresAt))
        return { error: 'expired_code' };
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
    router.post('/api/auth/mobile-session-exchange', async (req, res) => {
        noStore(res);
        if (rateLimited(req))
            return res.status(429).json({ ok: false, error: 'rate_limited' });
        const header = String(req.headers.authorization || '');
        const idToken = (header.startsWith('Bearer ') ? header.slice(7) : String(req.body?.idToken || '')).trim();
        if (!idToken || idToken.length > 8192)
            return res.status(400).json({ ok: false, error: 'missing_id_token' });
        const admin = getFirebaseAdminServices();
        if (!admin)
            return res.status(503).json({ ok: false, error: 'auth_unavailable' });
        try {
            const decoded = await admin.auth.verifyIdToken(idToken, true);
            const { code, expiresAt } = await createExchangeCode(decoded.uid);
            return res.status(200).json({ ok: true, code, expiresAt, expiresIn: Math.round(CODE_TTL_MS / 1000), callbackUrl: `/app-auth/callback?code=${code}` });
        }
        catch (err) {
            const c = String(err?.code || '');
            if (c.startsWith('auth/'))
                return res.status(401).json({ ok: false, error: 'invalid_id_token' });
            console.error('[mobileAuth] exchange failed:', err?.message || err);
            return res.status(500).json({ ok: false, error: 'exchange_failed' });
        }
    });
    router.post('/api/auth/redeem-exchange-code', async (req, res) => {
        noStore(res);
        if (rateLimited(req, 30))
            return res.status(429).json({ ok: false, error: 'rate_limited' });
        const code = String(req.body?.code || '').trim();
        if (!CODE_PATTERN.test(code))
            return res.status(400).json({ ok: false, error: 'invalid_code' });
        const admin = getFirebaseAdminServices();
        if (!admin)
            return res.status(503).json({ ok: false, error: 'auth_unavailable' });
        try {
            const consumed = await consumeExchangeCode(code);
            if ('error' in consumed)
                return res.status(consumed.error === 'expired_code' ? 410 : 400).json({ ok: false, error: consumed.error });
            const customToken = await admin.auth.createCustomToken(consumed.uid, { via: 'android_app_google' });
            return res.status(200).json({ ok: true, customToken, uid: consumed.uid });
        }
        catch (err) {
            console.error('[mobileAuth] redeem failed:', err?.message || err);
            return res.status(500).json({ ok: false, error: 'redeem_failed' });
        }
    });
    // Browser landing after Chrome sign-in: hands the one-time code to the verified App Link.
    router.get('/app-auth/callback', async (req, res) => {
        noStore(res);
        res.set('X-Robots-Tag', 'noindex');
        const code = String(req.query.code || '').trim();
        const fail = (status, title, msg) => res.status(status).type('html').send(callbackPage(title, msg));
        if (!CODE_PATTERN.test(code))
            return fail(400, 'Sign-in link invalid', 'This sign-in link is not valid. Please start Google sign-in again from the app.');
        try {
            const state = await peekExchangeCode(code);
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
