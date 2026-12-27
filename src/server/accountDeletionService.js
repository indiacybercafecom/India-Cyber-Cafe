/**
 * Self-service "Data & Account Deletion" (DPDP Act right to erasure).
 *
 * Two request types:
 *  - personal_data: wipes profile PII, uploaded documents, saved address, reviews, Drive link,
 *    and anonymizes PII on retained orders/applications. The Firebase Auth login stays.
 *  - account: everything above, unlinks retained records from the uid, removes the profile,
 *    and deletes the Firebase Auth user as the very last step.
 *
 * Retained (per DATA_RETENTION_SCHEDULE.md): store orders, service applications, invoices and
 * payment metadata are kept for statutory periods but stripped of name/email/phone/address and
 * form details. The deletion request itself is kept as compliance evidence (3 years).
 *
 * Every request is stored in `privacy_requests/{ticketId}` (same node and conventions as the
 * public Privacy Request form, so it appears in the admin dashboard) plus a small per-user status
 * index at `accountDeletionRequests/{uid}` (readable by that user only, server-write only).
 *
 * Processing is idempotent and resumable: each step re-reads current data, skips work that has
 * already been done, and progress is persisted after every step. A lease prevents two workers
 * from processing the same request at once.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express from 'express';
import { getUsableAdminRtdb, getAdminAuthIfConfigured, getSiteStorageBucket, requireAdminCaller, } from './operatorService.js';
import { enqueueOutboxNotification } from './emailNotificationService.js';
import { disconnectUserDrive } from './driveService.js';
import { replaceLocalOrderBackup, findLocalOrderBackups } from './storeOrderService.js';
const SUPER_ADMIN_UID = 'fC9a8NWCx7XsnPb2iJKMa1UtZMr2';
const SUPER_ADMIN_EMAIL = 'indiacybercafe.com@gmail.com';
export const DELETION_CONFIRMATION_PHRASE = 'DELETE';
const REAUTH_MAX_AGE_SECONDS = 5 * 60;
const LEASE_MS = 10 * 60 * 1000;
const ANON_NAME = 'Deleted User';
const REMOVED_TEXT = '[Removed at customer request]';
const APP_ROOT = fs.existsSync(path.join(process.cwd(), 'package.json'))
    ? process.cwd()
    : path.resolve(process.cwd(), '..');
const LOCAL_CUSTOM_IMAGE_DIR = path.join(APP_ROOT, 'data/uploads/custom-images');
/** Storage prefixes that only ever hold customer uploads. Admin catalog / digital product prefixes are never touched. */
const USER_CONTENT_PREFIXES = [
    'applications/',
    'application-attachments/',
    'application-replies/',
    'avatars/',
    'custom-images/',
    'order-notes/',
    'reviews/',
];
const STEP_DEFS = [
    { key: 'drive', label: 'Disconnect Google Drive and document preferences', types: ['personal_data', 'account'] },
    { key: 'applications', label: 'Delete uploaded documents and anonymize service applications', types: ['personal_data', 'account'] },
    { key: 'pending_applications', label: 'Delete unsubmitted application drafts and form uploads', types: ['personal_data', 'account'] },
    { key: 'orders', label: 'Delete custom uploads, revoke downloads and anonymize orders', types: ['personal_data', 'account'] },
    { key: 'reviews', label: 'Delete your product reviews and review photos', types: ['personal_data', 'account'] },
    { key: 'callbacks', label: 'Delete call-back requests', types: ['personal_data', 'account'] },
    { key: 'profile', label: 'Delete profile, photo, phone number and saved address', types: ['personal_data', 'account'] },
    { key: 'auth', label: 'Remove name and photo from your login', types: ['personal_data'] },
    { key: 'auth', label: 'Delete your login account', types: ['account'] },
];
function stepsFor(type) {
    return STEP_DEFS.filter((s) => s.types.includes(type));
}
let hooks = {};
export function configureAccountDeletion(next) {
    hooks = { ...hooks, ...next };
}
// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------
function withTimeout(p, ms, label) {
    let t;
    return Promise.race([
        p,
        new Promise((_, reject) => {
            t = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
        }),
    ]).finally(() => t && clearTimeout(t));
}
const nowIso = () => new Date().toISOString();
function anonRef(uid) {
    const secret = process.env.ACCOUNT_DELETION_HASH_SECRET || process.env.VISITOR_ANALYTICS_SECRET || 'icc-account-deletion';
    return `anon_${crypto.createHmac('sha256', secret).update(uid).digest('hex').slice(0, 20)}`;
}
function cleanError(err) {
    return String(err?.message || err || 'Unknown error')
        .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
        .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
        .slice(0, 300);
}
function clientIp(req) {
    return req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
}
const rateBuckets = new Map();
function rateLimited(key, max, windowMs) {
    const now = Date.now();
    if (rateBuckets.size > 10000) {
        for (const [k, v] of rateBuckets)
            if (v.resetAt < now)
                rateBuckets.delete(k);
    }
    const rec = rateBuckets.get(key);
    if (!rec || rec.resetAt < now) {
        rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
        return false;
    }
    rec.count += 1;
    return rec.count > max;
}
function phoneDigits(raw) {
    const d = String(raw || '').replace(/\D/g, '');
    if (d.length === 12 && d.startsWith('91'))
        return d.slice(2);
    if (d.length === 11 && d.startsWith('0'))
        return d.slice(1);
    return d;
}
/** Recursively collects every string value (URLs, attachment links) from a record. */
function collectStrings(value, out, depth = 0) {
    if (depth > 8 || value === null || value === undefined)
        return;
    if (typeof value === 'string') {
        if (value.length <= 4096)
            out.add(value);
        return;
    }
    if (Array.isArray(value)) {
        for (const v of value)
            collectStrings(v, out, depth + 1);
        return;
    }
    if (typeof value === 'object') {
        for (const v of Object.values(value))
            collectStrings(v, out, depth + 1);
    }
}
function parseStorageDownloadUrl(rawUrl) {
    let url;
    try {
        url = new URL(String(rawUrl || '').trim());
    }
    catch {
        return null;
    }
    if (url.protocol !== 'https:')
        return null;
    const host = url.hostname.toLowerCase();
    const match = host === 'firebasestorage.googleapis.com'
        ? url.pathname.match(/^\/v0\/b\/([^/]+)\/o\/(.+)$/)
        : host === 'storage.googleapis.com'
            ? url.pathname.match(/^\/([^/]+)\/(.+)$/)
            : null;
    if (!match)
        return null;
    try {
        return { bucket: decodeURIComponent(match[1]), path: decodeURIComponent(match[2]) };
    }
    catch {
        return null;
    }
}
function encodeAttachmentRtdbKey(attachmentId) {
    return String(attachmentId || '')
        .trim()
        .replace(/[^A-Za-z0-9_-]/g, (ch) => `_x${ch.charCodeAt(0).toString(16)}_`);
}
function toRtdbKey(id) {
    return String(id || '').trim().replace(/[/.#$[\]]/g, '-');
}
function isSafeKey(id) {
    return typeof id === 'string' && id.length > 0 && id.length <= 200 && !/[.#$[\]/]/.test(id);
}
// ---------------------------------------------------------------------------
// Storage helpers
// ---------------------------------------------------------------------------
function getBucketSafe() {
    try {
        return getSiteStorageBucket();
    }
    catch {
        return null;
    }
}
function isUserContentPath(p) {
    return Boolean(p) && !p.includes('..') && USER_CONTENT_PREFIXES.some((prefix) => p.startsWith(prefix));
}
async function deleteStorageObject(objectPath) {
    if (!isUserContentPath(objectPath))
        return false;
    const bucket = getBucketSafe();
    if (!bucket)
        throw new Error('Firebase Storage is not configured on the server');
    await withTimeout(bucket.file(objectPath).delete({ ignoreNotFound: true }), 15000, 'Delete storage object');
    return true;
}
async function deleteStoragePrefix(prefix) {
    if (!isUserContentPath(prefix) || prefix.split('/').filter(Boolean).length < 2)
        return 0;
    const bucket = getBucketSafe();
    if (!bucket)
        throw new Error('Firebase Storage is not configured on the server');
    const [files] = await withTimeout(bucket.getFiles({ prefix, maxResults: 1000 }), 20000, 'List storage objects');
    let count = 0;
    for (const f of files) {
        await withTimeout(f.delete({ ignoreNotFound: true }), 15000, 'Delete storage object');
        count += 1;
    }
    return count;
}
/**
 * Deletes every customer-upload file referenced by the given strings: Firebase download URLs in our
 * bucket under user-content prefixes, internal attachment links (resolved through RTDB metadata), and
 * legacy local custom-image uploads. Returns the set of URL strings that were removed.
 */
async function deleteReferencedFiles(db, strings, appId) {
    const removed = new Set();
    let count = 0;
    const bucket = getBucketSafe();
    const bucketName = bucket?.name || '';
    for (const raw of strings) {
        const value = raw.trim();
        if (!value)
            continue;
        // 1) Firebase Storage download URLs
        if (/^https:\/\//i.test(value)) {
            const parsed = parseStorageDownloadUrl(value);
            if (parsed && (!bucketName || parsed.bucket === bucketName) && isUserContentPath(parsed.path)) {
                await deleteStorageObject(parsed.path);
                removed.add(raw);
                count += 1;
            }
            continue;
        }
        // 2) Internal attachment links served by the API
        const internal = value.match(/^\/?api\/(operator|applications)\/attachments\/([^?#\s]+)(\?[^#\s]*)?$/);
        if (internal) {
            let attachmentId = '';
            try {
                attachmentId = decodeURIComponent(internal[2]);
            }
            catch {
                attachmentId = internal[2];
            }
            const params = new URLSearchParams((internal[3] || '').replace(/^\?/, '').replace(/&amp;/g, '&'));
            const linkedAppId = params.get('appId') || appId || '';
            const key = encodeAttachmentRtdbKey(attachmentId);
            const metaPaths = [`applicationFormAttachments/${key}`];
            if (linkedAppId && isSafeKey(linkedAppId))
                metaPaths.push(`applicationAttachments/${linkedAppId}/${key}`);
            for (const metaPath of metaPaths) {
                const snap = await withTimeout(db.ref(metaPath).once('value'), 8000, 'Read attachment metadata');
                const meta = snap.val();
                if (meta?.storagePath && typeof meta.storagePath === 'string') {
                    await deleteStorageObject(meta.storagePath);
                    count += 1;
                }
                if (snap.exists())
                    await withTimeout(db.ref(metaPath).remove(), 8000, 'Remove attachment metadata');
            }
            await withTimeout(db.ref(`applicationAttachmentIndex/${key}`).remove(), 8000, 'Remove attachment index');
            removed.add(raw);
            continue;
        }
        // 3) Legacy local custom image uploads
        const local = value.match(/^\/uploads\/custom-images\/([A-Za-z0-9._-]+)$/);
        if (local) {
            const filePath = path.join(LOCAL_CUSTOM_IMAGE_DIR, local[1]);
            if (filePath.startsWith(LOCAL_CUSTOM_IMAGE_DIR) && fs.existsSync(filePath)) {
                try {
                    fs.unlinkSync(filePath);
                    count += 1;
                }
                catch { }
            }
            removed.add(raw);
        }
    }
    return { removed, count };
}
/** Removes attachments that point at deleted files; user-authored notes lose their text too. */
function sanitizeNotes(notes, uid, email, removed) {
    if (!notes || typeof notes !== 'object')
        return notes;
    const cleanEmail = email.toLowerCase();
    const sanitizeOne = (note) => {
        if (!note || typeof note !== 'object')
            return note;
        const next = { ...note };
        const authoredByUser = next.authorUid === uid ||
            next.authorRole === 'user' ||
            (cleanEmail && String(next.email || '').toLowerCase() === cleanEmail);
        if (authoredByUser) {
            next.text = REMOVED_TEXT;
            next.by = ANON_NAME;
            next.email = '';
            if (next.authorUid === uid)
                next.authorUid = '';
            delete next.attachment;
            delete next.attachmentName;
            delete next.attachments;
            return next;
        }
        if (typeof next.attachment === 'string' && removed.has(next.attachment)) {
            delete next.attachment;
            delete next.attachmentName;
        }
        if (Array.isArray(next.attachments)) {
            next.attachments = next.attachments.filter((a) => {
                const url = typeof a === 'string' ? a : a?.url;
                return !(url && removed.has(url));
            });
            if (next.attachments.length === 0)
                delete next.attachments;
        }
        return next;
    };
    if (Array.isArray(notes))
        return notes.map(sanitizeOne);
    const out = {};
    for (const [k, v] of Object.entries(notes))
        out[k] = sanitizeOne(v);
    return out;
}
async function queryByChild(db, node, child, value) {
    if (!value)
        return {};
    const snap = await withTimeout(db.ref(node).orderByChild(child).equalTo(value).once('value'), 15000, `Query ${node}`);
    return snap.val() || {};
}
// ---------------------------------------------------------------------------
// Record persistence
// ---------------------------------------------------------------------------
function legacyStatusFor(deletionStatus) {
    if (deletionStatus === 'completed')
        return 'resolved';
    if (deletionStatus === 'pending')
        return 'submitted';
    return 'in_review';
}
function computeProgress(steps) {
    const values = Object.values(steps || {});
    if (!values.length)
        return 0;
    const done = values.filter((s) => s.status === 'done' || s.status === 'skipped').length;
    return Math.round((done / values.length) * 100);
}
async function patchRecord(db, ticketId, uid, patch) {
    const updatedAt = nowIso();
    const updates = { updatedAt };
    for (const [k, v] of Object.entries(patch))
        updates[`privacy_requests/${ticketId}/${k}`] = v;
    delete updates.updatedAt;
    updates[`privacy_requests/${ticketId}/updatedAt`] = updatedAt;
    const indexPatch = { updatedAt };
    if ('deletionStatus' in patch)
        indexPatch.deletionStatus = patch.deletionStatus;
    if ('progress' in patch)
        indexPatch.progress = patch.progress;
    if ('lastError' in patch)
        indexPatch.lastError = patch.lastError;
    if ('completedAt' in patch)
        indexPatch.completedAt = patch.completedAt;
    const indexSnap = await withTimeout(db.ref(`accountDeletionRequests/${uid}/ticketId`).once('value'), 8000, 'Read deletion index');
    if (indexSnap.val() === ticketId) {
        for (const [k, v] of Object.entries(indexPatch))
            updates[`accountDeletionRequests/${uid}/${k}`] = v;
    }
    await withTimeout(db.ref().update(updates), 10000, 'Save deletion progress');
    try {
        const snap = await withTimeout(db.ref(`privacy_requests/${ticketId}`).once('value'), 8000, 'Reload deletion record');
        if (snap.exists())
            hooks.saveLocalPrivacyRecord?.(snap.val());
    }
    catch { }
}
function publicView(record) {
    if (!record)
        return null;
    return {
        ticketId: record.id,
        deletionType: record.deletionType,
        deletionStatus: record.deletionStatus,
        progress: Number(record.progress) || 0,
        steps: Object.entries(record.steps || {})
            .map(([key, s]) => ({ key, label: s.label, status: s.status, detail: s.detail || '', order: Number(s.order) || 0 }))
            .sort((a, b) => a.order - b.order),
        lastError: record.deletionStatus === 'failed' ? record.lastError || 'Processing stopped unexpectedly.' : '',
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
        completedAt: record.completedAt || '',
    };
}
// ---------------------------------------------------------------------------
// Eligibility
// ---------------------------------------------------------------------------
async function findBlockingActivity(db, uid) {
    const apps = { ...(await queryByChild(db, 'applications', 'uid', uid)), ...(await queryByChild(db, 'applications', 'userId', uid)) };
    const orders = { ...(await queryByChild(db, 'orders', 'uid', uid)), ...(await queryByChild(db, 'orders', 'userId', uid)) };
    const activeApps = Object.values(apps).filter((a) => a && (a.status === 'processing' || a.status === 'clarification')).length;
    const activeOrders = Object.values(orders).filter((o) => {
        if (!o)
            return false;
        if (o.orderStatus === 'processing' || o.orderStatus === 'shipped')
            return true;
        if (o.orderStatus === 'pending')
            return o.paymentStatus === 'completed' || o.paymentMethod === 'cash' || o.paymentMethod === 'bank_transfer';
        return false;
    }).length;
    return { applications: activeApps, orders: activeOrders };
}
async function stepDrive(ctx) {
    try {
        await disconnectUserDrive(ctx.uid);
    }
    catch (err) {
        console.warn('[accountDeletion] Drive disconnect notice:', cleanError(err));
    }
    await withTimeout(ctx.db.ref().update({ [`driveConnections/${ctx.uid}`]: null, [`documentPreferences/${ctx.uid}`]: null }), 10000, 'Remove drive connection');
    return 'Google Drive access revoked (files in your own Google Drive are not touched)';
}
async function stepApplications(ctx) {
    const { db, uid, email, type } = ctx;
    const apps = { ...(await queryByChild(db, 'applications', 'uid', uid)), ...(await queryByChild(db, 'applications', 'userId', uid)) };
    let anonymized = 0;
    let files = 0;
    for (const [appKey, app] of Object.entries(apps)) {
        if (!app || typeof app !== 'object' || !isSafeKey(appKey))
            continue;
        if (app.uid && app.uid !== uid && app.userId !== uid)
            continue;
        if (app.anonymized === true && type === 'personal_data' && app.deletionTicketId === ctx.ticketId)
            continue;
        const appId = String(app.id || appKey);
        // Files first so a retry still finds them while the record is linked.
        const strings = new Set();
        collectStrings(app, strings);
        const { removed, count } = await deleteReferencedFiles(db, strings, appId);
        files += count;
        if (isSafeKey(appId)) {
            files += await deleteStoragePrefix(`application-attachments/${appId}/`);
            files += await deleteStoragePrefix(`applications/${appId}/`);
            await withTimeout(db.ref(`applicationAttachments/${appId}`).remove(), 8000, 'Remove application attachments meta');
        }
        const updates = {
            name: ANON_NAME,
            email: '',
            phone: null,
            details: {},
            detailsRemoved: true,
            fileUrl: null,
            notes: sanitizeNotes(app.notes, uid, email, removed) || null,
            anonymized: true,
            anonymizedAt: nowIso(),
            deletionTicketId: ctx.ticketId,
            customerRef: ctx.ref,
        };
        if (type === 'account') {
            updates.uid = null;
            updates.userId = null;
        }
        await withTimeout(db.ref(`applications/${appKey}`).update(updates), 10000, 'Anonymize application');
        anonymized += 1;
    }
    return `${anonymized} application(s) anonymized, ${files} uploaded file(s) deleted`;
}
async function stepPendingApplications(ctx) {
    const { db, uid } = ctx;
    const pending = await queryByChild(db, 'pendingApplications', 'uid', uid);
    let removedCount = 0;
    let files = 0;
    for (const [key, rec] of Object.entries(pending)) {
        if (!rec || !isSafeKey(key))
            continue;
        const strings = new Set();
        collectStrings(rec, strings);
        files += (await deleteReferencedFiles(db, strings, String(rec.id || key))).count;
        await withTimeout(db.ref(`pendingApplications/${key}`).remove(), 8000, 'Remove pending application');
        removedCount += 1;
    }
    // Form uploads made before an application was created
    const formMeta = await queryByChild(db, 'applicationFormAttachments', 'uploadedByUid', uid);
    for (const [key, meta] of Object.entries(formMeta)) {
        if (!isSafeKey(key))
            continue;
        if (meta?.storagePath) {
            await deleteStorageObject(String(meta.storagePath));
            files += 1;
        }
        await withTimeout(db.ref(`applicationFormAttachments/${key}`).remove(), 8000, 'Remove form attachment meta');
    }
    const safeUid = uid.replace(/[^A-Za-z0-9._-]/g, '');
    if (safeUid) {
        files += await deleteStoragePrefix(`application-attachments/uploads/${safeUid}/`);
        files += await deleteStoragePrefix(`application-replies/${safeUid}/`);
    }
    return `${removedCount} draft(s) and ${files} file(s) deleted`;
}
function anonymizeOrder(order, ctx, removed) {
    const addr = order.deliveryAddress || {};
    const next = {
        ...order,
        email: '',
        deliveryAddress: {
            name: ANON_NAME,
            email: '',
            phone: '',
            addressLine1: '',
            addressLine2: '',
            city: '',
            // State/country kept: GST place-of-supply on the retained tax invoice.
            state: addr.state || '',
            pincode: '',
            country: addr.country || 'India',
        },
        items: Array.isArray(order.items)
            ? order.items.map((it) => {
                const copy = { ...it };
                delete copy.customImageUrl;
                delete copy.specialInstructions;
                return copy;
            })
            : order.items,
        notes: sanitizeNotes(order.notes, ctx.uid, ctx.email, removed) || [],
        anonymized: true,
        anonymizedAt: nowIso(),
        deletionTicketId: ctx.ticketId,
        customerRef: ctx.ref,
    };
    delete next.guestTokenHash;
    delete next.digitalDownloads;
    delete next.digitalResourceNames;
    delete next.phone;
    delete next.name;
    delete next.customerName;
    delete next.customerPhone;
    if (next.digitalDeliveryStatus && next.digitalDeliveryStatus !== 'not_required')
        next.digitalDeliveryStatus = 'revoked';
    if (ctx.type === 'account') {
        delete next.uid;
        delete next.userId;
    }
    return next;
}
async function stepOrders(ctx) {
    const { db, uid, email } = ctx;
    const byUid = { ...(await queryByChild(db, 'orders', 'uid', uid)), ...(await queryByChild(db, 'orders', 'userId', uid)) };
    const byEmail = email ? await queryByChild(db, 'orders', 'email', email) : {};
    const all = { ...byUid };
    for (const [k, o] of Object.entries(byEmail)) {
        // Only unlinked guest orders placed with this email; never another user's order.
        if (o && !o.uid && !o.userId)
            all[k] = o;
    }
    let anonymized = 0;
    let files = 0;
    let revoked = 0;
    for (const [key, order] of Object.entries(all)) {
        if (!order || typeof order !== 'object' || !isSafeKey(key))
            continue;
        const strings = new Set();
        collectStrings(order.items, strings);
        collectStrings(order.notes, strings);
        const { removed, count } = await deleteReferencedFiles(db, strings);
        files += count;
        // Revoke digital download entitlements and tokens
        const orderId = String(order.id || key);
        const entKey = toRtdbKey(orderId);
        const entSnap = await withTimeout(db.ref(`digitalDownloads/orders/${entKey}`).once('value'), 8000, 'Read download entitlement');
        if (entSnap.exists()) {
            const ent = entSnap.val() || {};
            const updates = { [`digitalDownloads/orders/${entKey}`]: null };
            const resources = ent.resources && typeof ent.resources === 'object' ? Object.values(ent.resources) : [];
            for (const r of resources) {
                if (r?.tokenHash && isSafeKey(String(r.tokenHash)))
                    updates[`digitalDownloads/tokens/${r.tokenHash}`] = null;
            }
            if (ent.tokenHash && isSafeKey(String(ent.tokenHash)))
                updates[`digitalDownloads/tokens/${ent.tokenHash}`] = null;
            await withTimeout(db.ref().update(updates), 10000, 'Revoke downloads');
            revoked += 1;
        }
        await withTimeout(db.ref(`orders/${key}`).set(anonymizeOrder(order, ctx, removed)), 10000, 'Anonymize order');
        replaceLocalOrderBackup(orderId, (o) => anonymizeOrder(o, ctx, removed));
        anonymized += 1;
    }
    // Local-only backups that never reached RTDB
    for (const local of findLocalOrderBackups(uid, email)) {
        if (local?.id)
            replaceLocalOrderBackup(String(local.id), (o) => anonymizeOrder(o, ctx, new Set()));
    }
    return `${anonymized} order(s) anonymized, ${files} file(s) deleted, ${revoked} download link set(s) revoked`;
}
async function stepReviews(ctx) {
    const { db, uid } = ctx;
    const mine = await queryByChild(db, 'productReviews', 'uid', uid);
    const products = new Set();
    let deleted = 0;
    let files = 0;
    for (const [key, review] of Object.entries(mine)) {
        if (!review || !isSafeKey(key))
            continue;
        const strings = new Set();
        collectStrings(review.images, strings);
        files += (await deleteReferencedFiles(db, strings)).count;
        if (review.productId && isSafeKey(String(review.productId)))
            products.add(String(review.productId));
        await withTimeout(db.ref(`productReviews/${key}`).remove(), 8000, 'Delete review');
        deleted += 1;
    }
    // Recompute rating aggregates for affected products
    for (const productId of products) {
        try {
            const snap = await withTimeout(db.ref('productReviews').orderByChild('productId').equalTo(productId).once('value'), 10000, 'Read product reviews');
            const all = Object.values(snap.val() || {});
            const breakdown = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
            let total = 0;
            for (const r of all) {
                const rv = Math.max(1, Math.min(5, Math.round(Number(r?.rating) || 5)));
                breakdown[rv] += 1;
                total += rv;
            }
            const ratings = all.length ? { average: Math.round((total / all.length) * 10) / 10, count: all.length, breakdown } : null;
            await withTimeout(db.ref(`products/${productId}/ratings`).set(ratings), 8000, 'Update product rating');
        }
        catch (err) {
            console.warn('[accountDeletion] Rating recompute notice:', cleanError(err));
        }
    }
    return `${deleted} review(s) and ${files} photo(s) deleted`;
}
async function stepCallbacks(ctx) {
    const { db, uid } = ctx;
    const profileSnap = await withTimeout(db.ref(`users/${uid}/phone`).once('value'), 8000, 'Read profile phone');
    const digits = phoneDigits(profileSnap.val());
    const found = {};
    if (digits.length === 10)
        Object.assign(found, await queryByChild(db, 'callbackRequests', 'mobileNumber', digits));
    Object.assign(found, await queryByChild(db, 'callbackRequests', 'uid', uid));
    const updates = {};
    for (const key of Object.keys(found))
        if (isSafeKey(key))
            updates[`callbackRequests/${key}`] = null;
    if (Object.keys(updates).length)
        await withTimeout(db.ref().update(updates), 10000, 'Delete callback requests');
    return `${Object.keys(updates).length} call-back request(s) deleted`;
}
async function stepProfile(ctx) {
    const { db, uid, type } = ctx;
    const snap = await withTimeout(db.ref(`users/${uid}`).once('value'), 8000, 'Read profile');
    const profile = snap.val() || null;
    let files = 0;
    if (profile) {
        const strings = new Set();
        if (typeof profile.avatar === 'string')
            strings.add(profile.avatar);
        files += (await deleteReferencedFiles(db, strings)).count;
    }
    // Phone index entries that point at this uid
    const updates = {};
    const digits = phoneDigits(profile?.phone);
    if (digits) {
        const idx = await withTimeout(db.ref(`phoneIndex/${digits}`).once('value'), 8000, 'Read phone index');
        if (idx.exists() && (!idx.val()?.uid || idx.val()?.uid === uid))
            updates[`phoneIndex/${digits}`] = null;
    }
    const byUid = await queryByChild(db, 'phoneIndex', 'uid', uid);
    for (const key of Object.keys(byUid))
        if (isSafeKey(key))
            updates[`phoneIndex/${key}`] = null;
    hooks.removeLocalPhoneIndexForUid?.(uid);
    if (type === 'account') {
        updates[`users/${uid}`] = null;
    }
    else if (profile) {
        updates[`users/${uid}`] = {
            uid,
            email: profile.email || ctx.email,
            role: profile.role || 'user',
            ...(profile.disabled === true ? { disabled: true } : {}),
            ...(profile.authProvider ? { authProvider: profile.authProvider } : {}),
            name: '',
            phone: '',
            profileCompleted: false,
            createdAt: profile.createdAt || Date.now(),
            updatedAt: Date.now(),
            personalDataDeletedAt: Date.now(),
        };
    }
    if (Object.keys(updates).length)
        await withTimeout(db.ref().update(updates), 10000, 'Update profile');
    return type === 'account'
        ? `Profile deleted${files ? ', photo deleted' : ''}`
        : `Name, phone, photo and saved address removed (email kept for sign-in)`;
}
async function stepAuth(ctx) {
    const adminAuth = getAdminAuthIfConfigured();
    if (!adminAuth)
        throw new Error('Firebase Admin Auth is not configured on the server');
    if (ctx.type === 'personal_data') {
        try {
            await withTimeout(adminAuth.updateUser(ctx.uid, { displayName: null, photoURL: null }), 10000, 'Clear login profile');
        }
        catch (err) {
            if (err?.code !== 'auth/user-not-found')
                throw err;
        }
        return 'Display name and photo removed from your login';
    }
    try {
        await withTimeout(adminAuth.revokeRefreshTokens(ctx.uid), 10000, 'Revoke sessions');
        await withTimeout(adminAuth.deleteUser(ctx.uid), 10000, 'Delete login');
    }
    catch (err) {
        if (err?.code !== 'auth/user-not-found')
            throw err;
    }
    // A still-open session may have re-created an empty profile while deletion ran; remove it again.
    await withTimeout(ctx.db.ref(`users/${ctx.uid}`).remove(), 8000, 'Final profile cleanup');
    return 'Login account deleted and all sessions signed out';
}
const STEP_RUNNERS = {
    drive: stepDrive,
    applications: stepApplications,
    pending_applications: stepPendingApplications,
    orders: stepOrders,
    reviews: stepReviews,
    callbacks: stepCallbacks,
    profile: stepProfile,
    auth: stepAuth,
};
// ---------------------------------------------------------------------------
// Orchestrator (lease + resumable steps)
// ---------------------------------------------------------------------------
const localInFlight = new Set();
export async function processDeletionRequest(ticketId, opts = {}) {
    const db = await getUsableAdminRtdb();
    if (!db)
        return { ok: false, error: 'Firebase Admin database is not configured on the server' };
    if (!isSafeKey(ticketId))
        return { ok: false, error: 'Invalid ticket' };
    if (localInFlight.has(ticketId))
        return { ok: true, status: 'processing' };
    const leaseOwner = `${process.pid}_${crypto.randomBytes(4).toString('hex')}`;
    let claimed = false;
    const tx = await withTimeout(db.ref(`privacy_requests/${ticketId}`).transaction((rec) => {
        if (!rec)
            return rec;
        if (rec.source !== 'account_deletion_portal' || rec.deletionStatus === 'completed')
            return; // abort
        const leaseUntil = Number(rec.processingLeaseUntil || 0);
        if (!opts.force && rec.deletionStatus === 'processing' && leaseUntil > Date.now())
            return; // abort: someone else
        rec.deletionStatus = 'processing';
        rec.status = legacyStatusFor('processing');
        rec.processingLeaseOwner = leaseOwner;
        rec.processingLeaseUntil = Date.now() + LEASE_MS;
        rec.attempts = (Number(rec.attempts) || 0) + 1;
        rec.lastError = '';
        rec.processingStartedAt = rec.processingStartedAt || nowIso();
        rec.updatedAt = nowIso();
        return rec;
    }), 15000, 'Claim deletion request');
    claimed = Boolean(tx.committed && tx.snapshot.val()?.processingLeaseOwner === leaseOwner);
    const record = tx.snapshot.val();
    if (!claimed) {
        return { ok: Boolean(record), status: record?.deletionStatus, error: record ? undefined : 'Request not found' };
    }
    localInFlight.add(ticketId);
    const uid = String(record.uid || '');
    const type = record.deletionType === 'account' ? 'account' : 'personal_data';
    const ctx = { db, ticketId, uid, email: String(record.email || '').toLowerCase(), type, ref: anonRef(uid) };
    const steps = { ...(record.steps || {}) };
    try {
        if (!uid)
            throw new Error('Request has no linked account');
        await patchRecord(db, ticketId, uid, { deletionStatus: 'processing', status: 'in_review', progress: computeProgress(steps), lastError: '' });
        for (const def of stepsFor(type)) {
            const current = steps[def.key];
            if (current?.status === 'done' || current?.status === 'skipped')
                continue;
            steps[def.key] = { ...(current || { label: def.label }), status: 'running', updatedAt: nowIso() };
            await patchRecord(db, ticketId, uid, {
                [`steps/${def.key}/status`]: 'running',
                [`steps/${def.key}/updatedAt`]: nowIso(),
                processingLeaseUntil: Date.now() + LEASE_MS,
            });
            try {
                const detail = await STEP_RUNNERS[def.key](ctx);
                steps[def.key] = { ...steps[def.key], status: 'done', detail, error: '', updatedAt: nowIso() };
                await patchRecord(db, ticketId, uid, {
                    [`steps/${def.key}/status`]: 'done',
                    [`steps/${def.key}/detail`]: detail,
                    [`steps/${def.key}/error`]: '',
                    [`steps/${def.key}/updatedAt`]: nowIso(),
                    progress: computeProgress(steps),
                });
            }
            catch (err) {
                const message = cleanError(err);
                await patchRecord(db, ticketId, uid, {
                    [`steps/${def.key}/status`]: 'failed',
                    [`steps/${def.key}/error`]: message,
                    [`steps/${def.key}/updatedAt`]: nowIso(),
                });
                throw new Error(`${def.label}: ${message}`);
            }
        }
        const completedAt = nowIso();
        await patchRecord(db, ticketId, uid, {
            deletionStatus: 'completed',
            status: 'resolved',
            resolvedAt: completedAt,
            completedAt,
            progress: 100,
            lastError: '',
            phone: '',
            processingLeaseOwner: null,
            processingLeaseUntil: null,
            adminNotes: record.adminNotes || `Self-service ${type === 'account' ? 'account' : 'personal data'} deletion completed automatically.`,
        });
        enqueueOutboxNotification({
            idempotencyKey: `account_deletion:${ticketId}:completed`,
            kind: 'account_deletion',
            ticketId,
            payload: { ticketId, deletionType: type, phase: 'completed', name: record.name, email: record.email, timestamp: completedAt },
            maxAttempts: 5,
        });
        return { ok: true, status: 'completed' };
    }
    catch (err) {
        const message = cleanError(err);
        console.error(`[accountDeletion] ${ticketId} failed:`, message);
        try {
            await patchRecord(db, ticketId, uid || 'unknown', {
                deletionStatus: 'failed',
                status: 'in_review',
                lastError: message,
                processingLeaseOwner: null,
                processingLeaseUntil: null,
                progress: computeProgress(steps),
            });
            enqueueOutboxNotification({
                idempotencyKey: `account_deletion:${ticketId}:failed:${record.attempts || 1}`,
                kind: 'account_deletion',
                ticketId,
                payload: { ticketId, deletionType: type, phase: 'failed', name: record.name, email: record.email, error: message, timestamp: nowIso() },
                maxAttempts: 3,
            });
        }
        catch { }
        return { ok: false, status: 'failed', error: message };
    }
    finally {
        localInFlight.delete(ticketId);
    }
}
/** Resumes requests left pending/processing by a restart (expired lease). */
export async function resumeStaleDeletionRequests() {
    const db = await getUsableAdminRtdb();
    if (!db)
        return 0;
    let resumed = 0;
    for (const status of ['pending', 'processing']) {
        const snap = await withTimeout(db.ref('accountDeletionRequests').orderByChild('deletionStatus').equalTo(status).once('value'), 15000, 'Scan deletion requests');
        for (const entry of Object.values(snap.val() || {})) {
            if (!entry?.ticketId)
                continue;
            const rec = (await db.ref(`privacy_requests/${entry.ticketId}`).once('value')).val();
            if (!rec || Number(rec.processingLeaseUntil || 0) > Date.now())
                continue;
            resumed += 1;
            void processDeletionRequest(String(entry.ticketId)).catch(() => { });
        }
    }
    return resumed;
}
// ---------------------------------------------------------------------------
// HTTP layer
// ---------------------------------------------------------------------------
async function verifyToken(req, checkRevoked) {
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer '))
        return null;
    const token = header.slice(7).trim();
    if (!token)
        return null;
    const adminAuth = getAdminAuthIfConfigured();
    if (!adminAuth)
        throw Object.assign(new Error('Firebase Admin Auth is not configured on the server'), { statusCode: 503 });
    try {
        return await withTimeout(adminAuth.verifyIdToken(token, checkRevoked), 8000, 'Verify ID token');
    }
    catch {
        return null;
    }
}
function newTicketId() {
    return `DEL-${Date.now().toString().slice(-6)}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}
export function createAccountDeletionRouter() {
    const router = express.Router();
    // Current user's latest deletion request status.
    router.get('/api/account/deletion-request', async (req, res) => {
        try {
            // Revocation is not checked so the client can still read the final status after its
            // sessions were revoked by a permanent deletion. Only non-PII status is returned.
            const decoded = await verifyToken(req, false);
            if (!decoded)
                return res.status(401).json({ success: false, error: 'Please sign in again.' });
            if (rateLimited(`del-status:${decoded.uid}`, 120, 60000)) {
                return res.status(429).json({ success: false, error: 'Too many requests. Please wait a moment.' });
            }
            const db = await getUsableAdminRtdb();
            if (!db)
                return res.status(503).json({ success: false, error: 'Deletion service is temporarily unavailable.' });
            const idx = (await withTimeout(db.ref(`accountDeletionRequests/${decoded.uid}`).once('value'), 8000, 'Read deletion index')).val();
            if (!idx?.ticketId)
                return res.json({ success: true, request: null });
            const rec = (await withTimeout(db.ref(`privacy_requests/${idx.ticketId}`).once('value'), 8000, 'Read deletion record')).val();
            return res.json({ success: true, request: publicView(rec) });
        }
        catch (err) {
            return res.status(err?.statusCode || 500).json({ success: false, error: 'Could not load deletion status.' });
        }
    });
    // Create a verified deletion request.
    router.post('/api/account/deletion-request', async (req, res) => {
        try {
            const ip = clientIp(req);
            if (rateLimited(`del-ip:${ip}`, 10, 60 * 60 * 1000)) {
                return res.status(429).json({ success: false, code: 'RATE_LIMITED', error: 'Too many deletion attempts. Please try again in an hour.' });
            }
            const decoded = await verifyToken(req, true);
            if (!decoded)
                return res.status(401).json({ success: false, code: 'AUTH_REQUIRED', error: 'Please sign in again to continue.' });
            if (rateLimited(`del-uid:${decoded.uid}`, 5, 60 * 60 * 1000)) {
                return res.status(429).json({ success: false, code: 'RATE_LIMITED', error: 'Too many deletion attempts. Please try again in an hour.' });
            }
            const authAgeSeconds = Math.floor(Date.now() / 1000) - Number(decoded.auth_time || 0);
            if (!decoded.auth_time || authAgeSeconds > REAUTH_MAX_AGE_SECONDS) {
                return res.status(401).json({ success: false, code: 'REAUTH_REQUIRED', error: 'For your security, please confirm your identity again (sign-in must be within the last 5 minutes).' });
            }
            const { deletionType, confirmation } = req.body || {};
            const type = deletionType === 'account' ? 'account' : deletionType === 'personal_data' ? 'personal_data' : null;
            if (!type)
                return res.status(400).json({ success: false, error: 'Choose what you want to delete.' });
            if (String(confirmation || '').trim() !== DELETION_CONFIRMATION_PHRASE) {
                return res.status(400).json({ success: false, code: 'CONFIRMATION_MISMATCH', error: `Type ${DELETION_CONFIRMATION_PHRASE} exactly to confirm.` });
            }
            const db = await getUsableAdminRtdb();
            if (!db || !getBucketSafe()) {
                return res.status(503).json({ success: false, error: 'Deletion service is temporarily unavailable. Please try again later.' });
            }
            const uid = decoded.uid;
            const profile = (await withTimeout(db.ref(`users/${uid}`).once('value'), 8000, 'Read profile')).val() || {};
            const email = String(profile.email || decoded.email || '').toLowerCase().trim();
            if (uid === SUPER_ADMIN_UID || email === SUPER_ADMIN_EMAIL || profile.role === 'admin' || profile.role === 'operator') {
                return res.status(403).json({ success: false, code: 'STAFF_ACCOUNT', error: 'Staff accounts (admin/operator) cannot be deleted here. Ask the super admin to remove your role first.' });
            }
            if (profile.disabled === true) {
                return res.status(403).json({ success: false, error: 'This account is disabled. Contact icc@indiacybercafe.com for deletion.' });
            }
            const blocking = await findBlockingActivity(db, uid);
            if (blocking.applications || blocking.orders) {
                const parts = [];
                if (blocking.applications)
                    parts.push(`${blocking.applications} application(s) in progress`);
                if (blocking.orders)
                    parts.push(`${blocking.orders} order(s) being fulfilled`);
                return res.status(409).json({
                    success: false,
                    code: 'ACTIVE_ACTIVITY',
                    error: `You have ${parts.join(' and ')}. Please wait until they are completed or cancelled, then try again.`,
                    blocking,
                });
            }
            const ticketId = newTicketId();
            const createdAt = nowIso();
            // Atomic duplicate guard: only one pending/processing request per user.
            const lock = await withTimeout(db.ref(`accountDeletionRequests/${uid}`).transaction((cur) => {
                if (cur && (cur.deletionStatus === 'pending' || cur.deletionStatus === 'processing'))
                    return; // abort
                return { ticketId, deletionType: type, deletionStatus: 'pending', progress: 0, createdAt, updatedAt: createdAt, ...(cur?.ticketId ? { previousTicketId: cur.ticketId } : {}) };
            }), 10000, 'Lock deletion request');
            if (!lock.committed) {
                const existing = lock.snapshot.val();
                return res.status(409).json({ success: false, code: 'DUPLICATE_REQUEST', error: 'A deletion request is already in progress.', ticketId: existing?.ticketId });
            }
            const steps = {};
            stepsFor(type).forEach((s, i) => {
                steps[s.key] = { label: s.label, status: 'pending', order: i + 1 };
            });
            const name = String(profile.name || decoded.name || email.split('@')[0] || 'User').slice(0, 100);
            const record = {
                id: ticketId,
                category: type === 'account' ? 'account_deletion' : 'personal_data_deletion',
                source: 'account_deletion_portal',
                name,
                email,
                phone: '',
                referenceId: '',
                description: type === 'account'
                    ? 'Self-service request to permanently delete the account and all eligible personal data (identity verified by recent sign-in and typed confirmation).'
                    : 'Self-service request to delete personal data while keeping the login account (identity verified by recent sign-in and typed confirmation).',
                status: 'submitted',
                uid,
                deletionType: type,
                deletionStatus: 'pending',
                progress: 0,
                steps,
                attempts: 0,
                lastError: '',
                verification: {
                    method: 'firebase_recent_auth',
                    signInProvider: decoded.firebase?.sign_in_provider || '',
                    authTime: new Date(Number(decoded.auth_time) * 1000).toISOString(),
                    confirmationPhrase: DELETION_CONFIRMATION_PHRASE,
                },
                createdAt,
                updatedAt: createdAt,
            };
            await withTimeout(db.ref(`privacy_requests/${ticketId}`).set(record), 10000, 'Save deletion request');
            hooks.saveLocalPrivacyRecord?.(record);
            enqueueOutboxNotification({
                idempotencyKey: `account_deletion:${ticketId}:received`,
                kind: 'account_deletion',
                ticketId,
                payload: { ticketId, deletionType: type, phase: 'received', name, email, timestamp: createdAt },
                maxAttempts: 5,
            });
            setImmediate(() => {
                void processDeletionRequest(ticketId).catch((err) => console.error('[accountDeletion] process error:', cleanError(err)));
            });
            return res.status(201).json({ success: true, ticketId, request: publicView(record) });
        }
        catch (err) {
            console.error('[accountDeletion] create error:', cleanError(err));
            return res.status(err?.statusCode || 500).json({ success: false, error: 'Could not submit the deletion request. Please try again.' });
        }
    });
    // User retry of their own failed request (requires fresh sign-in again).
    router.post('/api/account/deletion-request/retry', async (req, res) => {
        try {
            const decoded = await verifyToken(req, true);
            if (!decoded)
                return res.status(401).json({ success: false, code: 'AUTH_REQUIRED', error: 'Please sign in again to continue.' });
            if (rateLimited(`del-retry:${decoded.uid}`, 5, 60 * 60 * 1000)) {
                return res.status(429).json({ success: false, code: 'RATE_LIMITED', error: 'Too many retries. Please try again later.' });
            }
            const authAgeSeconds = Math.floor(Date.now() / 1000) - Number(decoded.auth_time || 0);
            if (authAgeSeconds > REAUTH_MAX_AGE_SECONDS) {
                return res.status(401).json({ success: false, code: 'REAUTH_REQUIRED', error: 'Please confirm your identity again.' });
            }
            const db = await getUsableAdminRtdb();
            if (!db)
                return res.status(503).json({ success: false, error: 'Deletion service is temporarily unavailable.' });
            const idx = (await db.ref(`accountDeletionRequests/${decoded.uid}`).once('value')).val();
            if (!idx?.ticketId)
                return res.status(404).json({ success: false, error: 'No deletion request found.' });
            if (idx.deletionStatus !== 'failed')
                return res.status(409).json({ success: false, error: 'This request does not need a retry.' });
            setImmediate(() => void processDeletionRequest(String(idx.ticketId)).catch(() => { }));
            return res.json({ success: true, ticketId: idx.ticketId });
        }
        catch (err) {
            return res.status(err?.statusCode || 500).json({ success: false, error: 'Could not retry the request.' });
        }
    });
    // Admin: process / retry a deletion request.
    router.post('/api/admin/privacy-requests/:id/process-deletion', async (req, res) => {
        const caller = await requireAdminCaller(req, res);
        if (!caller)
            return;
        const id = String(req.params.id || '');
        if (!isSafeKey(id))
            return res.status(400).json({ success: false, error: 'Invalid request id' });
        const db = await getUsableAdminRtdb();
        if (!db)
            return res.status(503).json({ success: false, error: 'Firebase Admin database is not configured on the server.' });
        const rec = (await db.ref(`privacy_requests/${id}`).once('value')).val();
        if (!rec || rec.source !== 'account_deletion_portal')
            return res.status(404).json({ success: false, error: 'Not a self-service deletion request.' });
        if (rec.deletionStatus === 'completed')
            return res.status(409).json({ success: false, error: 'Request is already completed.' });
        const leaseActive = rec.deletionStatus === 'processing' && Number(rec.processingLeaseUntil || 0) > Date.now();
        if (leaseActive && !req.body?.force) {
            return res.status(409).json({ success: false, error: 'Request is processing right now. Wait for it to finish or force a takeover.' });
        }
        const result = await withTimeout(processDeletionRequest(id, { force: Boolean(req.body?.force) }), 110000, 'Process deletion').catch((err) => ({ ok: false, status: undefined, error: cleanError(err) }));
        const fresh = (await db.ref(`privacy_requests/${id}`).once('value')).val();
        return res.status(result.ok ? 200 : 500).json({ success: result.ok, error: result.error, request: fresh });
    });
    return router;
}
