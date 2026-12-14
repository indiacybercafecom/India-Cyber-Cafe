import { auth } from '../firebase';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';

export type VisitorAnalyticsRange = '24h' | '7d' | '30d' | '90d' | 'all';

export interface VisitorDevice {
  deviceType: 'mobile' | 'tablet' | 'desktop' | 'unknown';
  os: string;
  browser: string;
  browserVersion: string;
  screen?: string;
  language?: string;
  timezone?: string;
}

export interface VisitorVisit {
  visitId: string;
  visitorKey: string;
  type: 'new' | 'returning';
  startedAt: number;
  lastActivityAt: number;
  pageCount: number;
  entryPage: string;
  lastPage: string;
  referrerHost: string;
  device: VisitorDevice;
}

export interface VisitorProfile {
  visitorKey: string;
  firstSeenAt: number;
  lastSeenAt: number;
  totalVisits: number;
  totalPageViews: number;
  lastPage: string;
  device: VisitorDevice;
}

export interface VisitorPageView {
  eventId: string;
  visitorKey: string;
  visitId: string;
  page: string;
  at: number;
}

export interface LabelCount { label: string; count: number }

export interface VisitorAnalyticsSummary {
  range: VisitorAnalyticsRange;
  since: string | null;
  generatedAt: string;
  storage: 'rtdb' | 'local';
  retentionDays: number;
  sessionInactivityMinutes: number;
  truncated: boolean;
  totals: {
    uniqueVisitors: number;
    newVisitors: number;
    returningVisitors: number;
    totalVisits: number;
    newVisits: number;
    returningVisits: number;
    pageViews: number;
  };
  daily: { date: string; newVisits: number; returningVisits: number; pageViews: number }[];
  topPages: LabelCount[];
  devices: LabelCount[];
  browsers: LabelCount[];
  operatingSystems: LabelCount[];
  referrers: LabelCount[];
  recentVisits: VisitorVisit[];
}

async function authHeaders(json = false): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  const idToken = await auth.currentUser?.getIdToken();
  if (idToken) headers.Authorization = `Bearer ${idToken}`;
  if (json) headers['Content-Type'] = 'application/json';
  return headers;
}

async function readJson(response: Response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.success === false) {
    throw new Error(data?.error || `Request failed (${response.status})`);
  }
  return data;
}

export async function fetchVisitorAnalytics(range: VisitorAnalyticsRange): Promise<VisitorAnalyticsSummary> {
  const response = await fetchWithTimeout(`/api/admin/visitor-analytics?range=${encodeURIComponent(range)}`, {
    headers: await authHeaders(),
    timeoutMs: 15000,
  });
  return (await readJson(response)) as VisitorAnalyticsSummary;
}

export async function fetchVisitorHistory(visitorKey: string): Promise<{ visitor: VisitorProfile | null; visits: VisitorVisit[]; pageViews: VisitorPageView[] }> {
  const response = await fetchWithTimeout(`/api/admin/visitor-analytics/visitors/${encodeURIComponent(visitorKey)}`, {
    headers: await authHeaders(),
    timeoutMs: 15000,
  });
  return readJson(response);
}

export async function eraseVisitorAnalytics(visitorKey: string): Promise<void> {
  const response = await fetchWithTimeout(`/api/admin/visitor-analytics/visitors/${encodeURIComponent(visitorKey)}`, {
    method: 'DELETE',
    headers: await authHeaders(),
    timeoutMs: 15000,
  });
  await readJson(response);
}

export async function purgeVisitorAnalytics(): Promise<{ retentionDays: number; removed: Record<string, number> }> {
  const response = await fetchWithTimeout('/api/admin/visitor-analytics/purge', {
    method: 'POST',
    headers: await authHeaders(true),
    body: '{}',
    timeoutMs: 30000,
  });
  return readJson(response);
}
