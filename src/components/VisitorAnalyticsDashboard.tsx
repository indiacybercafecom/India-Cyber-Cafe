import { useCallback, useEffect, useRef, useState } from 'react';
import { IconRenderer } from './Icons';
import { showToast } from './Toast';
import { ConfirmationModal } from './ConfirmationModal';
import {
  VisitorAnalyticsRange,
  VisitorAnalyticsSummary,
  VisitorVisit,
  VisitorProfile,
  VisitorPageView,
  LabelCount,
  fetchVisitorAnalytics,
  fetchVisitorHistory,
  eraseVisitorAnalytics,
  purgeVisitorAnalytics,
} from '../services/visitorAnalyticsAdminService';

const AUTO_REFRESH_MS = 30000;

const RANGE_OPTIONS: { value: VisitorAnalyticsRange; label: string }[] = [
  { value: '24h', label: 'Last 24 hours' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: '90d', label: 'Last 90 days' },
  { value: 'all', label: 'All (within retention)' },
];

function formatIST(ms: number | undefined): string {
  if (!ms) return '-';
  try {
    return new Date(ms).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return new Date(ms).toISOString();
  }
}

function durationLabel(start: number, end: number): string {
  const mins = Math.max(0, Math.round((end - start) / 60000));
  if (mins < 1) return '< 1 min';
  if (mins < 60) return `${mins} min`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

function deviceIcon(deviceType: string): string {
  return deviceType === 'mobile' || deviceType === 'tablet' ? 'mobile' : 'desktop';
}

function TypeBadge({ type }: { type: 'new' | 'returning' }) {
  return type === 'new' ? (
    <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-100">New</span>
  ) : (
    <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-100">Returning</span>
  );
}

function BreakdownList({ title, items }: { title: string; items: LabelCount[] }) {
  const max = Math.max(1, ...items.map(i => i.count));
  return (
    <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
      <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">{title}</h4>
      {items.length === 0 ? (
        <p className="text-sm text-slate-400">No data yet</p>
      ) : (
        <ul className="space-y-2">
          {items.map(item => (
            <li key={item.label} className="space-y-1">
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="font-medium text-navy truncate" title={item.label}>{item.label}</span>
                <span className="font-bold text-slate-600 shrink-0">{item.count}</span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                <div className="h-full rounded-full bg-primary" style={{ width: `${(item.count / max) * 100}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function VisitorAnalyticsDashboard() {
  const [range, setRange] = useState<VisitorAnalyticsRange>('7d');
  const [summary, setSummary] = useState<VisitorAnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'new' | 'returning'>('all');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [history, setHistory] = useState<{ visitor: VisitorProfile | null; visits: VisitorVisit[]; pageViews: VisitorPageView[] } | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [confirmErase, setConfirmErase] = useState(false);
  const [confirmPurge, setConfirmPurge] = useState(false);
  const [visibleCount, setVisibleCount] = useState(50);
  const seenVisitIds = useRef<Set<string> | null>(null);

  const load = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true);
    try {
      const data = await fetchVisitorAnalytics(range);
      // Notify admin about visits that arrived since the last refresh.
      const ids = new Set(data.recentVisits.map(v => v.visitId));
      if (seenVisitIds.current) {
        const fresh = data.recentVisits.filter(v => !seenVisitIds.current!.has(v.visitId));
        const freshNew = fresh.filter(v => v.type === 'new').length;
        const freshReturning = fresh.length - freshNew;
        if (fresh.length > 0) {
          const parts = [];
          if (freshNew) parts.push(`${freshNew} new visitor${freshNew > 1 ? 's' : ''}`);
          if (freshReturning) parts.push(`${freshReturning} returning visitor${freshReturning > 1 ? 's' : ''}`);
          showToast(`Live: ${parts.join(' and ')} just arrived`, 'info');
        }
      }
      seenVisitIds.current = ids;
      setSummary(data);
      setError(null);
    } catch (err: any) {
      setError(err?.message || 'Failed to load visitor analytics');
    } finally {
      if (!opts?.silent) setLoading(false);
    }
  }, [range]);

  useEffect(() => {
    setVisibleCount(50);
  }, [range, search, typeFilter]);

  useEffect(() => {
    seenVisitIds.current = null;
    void load();
  }, [load]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load({ silent: true });
    }, AUTO_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [autoRefresh, load]);

  const openVisitor = async (visitorKey: string) => {
    setSelectedKey(visitorKey);
    setHistory(null);
    setHistoryLoading(true);
    try {
      setHistory(await fetchVisitorHistory(visitorKey));
    } catch (err: any) {
      showToast(err, 'error', 'Failed to load visitor history');
      setSelectedKey(null);
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleErase = async () => {
    if (!selectedKey) return;
    try {
      await eraseVisitorAnalytics(selectedKey);
      showToast('Visitor analytics data erased.', 'success');
      setSelectedKey(null);
      setHistory(null);
      void load();
    } catch (err: any) {
      showToast(err, 'error', 'Failed to erase visitor');
    } finally {
      setConfirmErase(false);
    }
  };

  const handlePurge = async () => {
    try {
      const result = await purgeVisitorAnalytics();
      const removed = Object.values(result.removed || {}).reduce((a, b) => a + Number(b || 0), 0);
      showToast(`Retention purge complete (${result.retentionDays} days). ${removed} record(s) removed.`, 'success');
      void load();
    } catch (err: any) {
      showToast(err, 'error', 'Purge failed');
    } finally {
      setConfirmPurge(false);
    }
  };

  const visits = (summary?.recentVisits || []).filter(v => {
    if (typeFilter !== 'all' && v.type !== typeFilter) return false;
    if (!search) return true;
    const q = search.toLowerCase();
    return (
      v.visitorKey.toLowerCase().includes(q) ||
      (v.entryPage || '').toLowerCase().includes(q) ||
      (v.lastPage || '').toLowerCase().includes(q) ||
      (v.device?.browser || '').toLowerCase().includes(q) ||
      (v.device?.os || '').toLowerCase().includes(q) ||
      (v.referrerHost || '').toLowerCase().includes(q)
    );
  });

  const exportCsv = () => {
    if (!summary) return;
    const header = ['Visit ID', 'Visitor', 'Type', 'Started (IST)', 'Last activity (IST)', 'Pages', 'Entry page', 'Last page', 'Device', 'OS', 'Browser', 'Referrer'];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = visits.map(v => [
      v.visitId, v.visitorKey, v.type, formatIST(v.startedAt), formatIST(v.lastActivityAt), v.pageCount, v.entryPage, v.lastPage,
      v.device?.deviceType, v.device?.os, `${v.device?.browser || ''} ${v.device?.browserVersion || ''}`.trim(), v.referrerHost,
    ].map(esc).join(','));
    const blob = new Blob([[header.map(esc).join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `visitor-analytics-${range}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const totals = summary?.totals;
  const dailyMax = Math.max(1, ...(summary?.daily || []).map(d => d.newVisits + d.returningVisits));

  return (
    <div className="space-y-6">
      {/* Stats Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm space-y-1">
          <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Unique Visitors</span>
          <p className="text-2xl sm:text-3xl font-extrabold text-navy">{totals?.uniqueVisitors ?? '-'}</p>
          <p className="text-xs text-slate-400">{totals ? `${totals.totalVisits} visits` : ''}</p>
        </div>
        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm space-y-1">
          <span className="text-xs font-semibold text-emerald-600 uppercase tracking-wider">New Visitors</span>
          <p className="text-2xl sm:text-3xl font-extrabold text-emerald-600">{totals?.newVisitors ?? '-'}</p>
          <p className="text-xs text-slate-400">First visit in this period</p>
        </div>
        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm space-y-1">
          <span className="text-xs font-semibold text-blue-600 uppercase tracking-wider">Returning Visitors</span>
          <p className="text-2xl sm:text-3xl font-extrabold text-blue-600">{totals?.returningVisitors ?? '-'}</p>
          <p className="text-xs text-slate-400">{totals ? `${totals.returningVisits} returning visits` : ''}</p>
        </div>
        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm space-y-1">
          <span className="text-xs font-semibold text-amber-600 uppercase tracking-wider">Page Views</span>
          <p className="text-2xl sm:text-3xl font-extrabold text-amber-600">{totals?.pageViews ?? '-'}</p>
          <p className="text-xs text-slate-400">Consented visitors only</p>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
        <div className="flex flex-1 flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <div className="relative flex-1 max-w-md sm:min-w-[260px]">
            <IconRenderer name="magnifying-glass" className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search visitor, page, browser..."
              className="w-full pl-11 pr-4 py-3 rounded-xl border border-slate-200 focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition-all text-xs sm:text-sm"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
          <select
            value={range}
            onChange={e => setRange(e.target.value as VisitorAnalyticsRange)}
            className="px-4 py-3 rounded-xl border border-slate-200 bg-white text-xs sm:text-sm font-semibold text-slate-700 outline-none"
            aria-label="Date range"
          >
            {RANGE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          <select
            value={typeFilter}
            onChange={e => setTypeFilter(e.target.value as any)}
            className="px-4 py-3 rounded-xl border border-slate-200 bg-white text-xs sm:text-sm font-semibold text-slate-700 outline-none"
            aria-label="Visit type"
          >
            <option value="all">All visits</option>
            <option value="new">New only</option>
            <option value="returning">Returning only</option>
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 px-3 py-3 rounded-xl bg-slate-50 text-xs sm:text-sm font-semibold text-slate-600 cursor-pointer">
            <input type="checkbox" checked={autoRefresh} onChange={e => setAutoRefresh(e.target.checked)} className="accent-primary" />
            Live (30s)
          </label>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="px-4 py-3 rounded-xl bg-primary/10 text-primary hover:bg-primary/20 transition font-bold text-xs sm:text-sm flex items-center gap-2 disabled:opacity-60"
          >
            <IconRenderer name="refresh" className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={exportCsv}
            disabled={!summary}
            className="px-4 py-3 rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200 transition font-bold text-xs sm:text-sm flex items-center gap-2 disabled:opacity-60"
          >
            <IconRenderer name="file-export" className="w-4 h-4" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => setConfirmPurge(true)}
            className="px-4 py-3 rounded-xl bg-red-50 text-red-600 hover:bg-red-100 transition font-bold text-xs sm:text-sm flex items-center gap-2"
          >
            <IconRenderer name="trash" className="w-4 h-4" />
            Purge expired
          </button>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-2xl bg-red-50 border border-red-100 text-sm text-red-700 flex items-center gap-2">
          <IconRenderer name="circle-exclamation" className="w-4 h-4 shrink-0" />
          {error}
        </div>
      )}

      {/* Daily trend */}
      <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Visits per day (IST)</h4>
          <div className="flex items-center gap-4 text-xs font-semibold text-slate-500">
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" />New</span>
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-blue-500" />Returning</span>
          </div>
        </div>
        {!summary || summary.daily.length === 0 ? (
          <p className="text-sm text-slate-400">{loading ? 'Loading...' : 'No visits recorded in this period yet.'}</p>
        ) : (
          <div className="flex items-end gap-1 h-32 overflow-x-auto">
            {summary.daily.map(d => {
              const total = d.newVisits + d.returningVisits;
              return (
                <div key={d.date} className="flex-1 min-w-[10px] h-full flex flex-col justify-end group relative" title={`${d.date}: ${d.newVisits} new, ${d.returningVisits} returning, ${d.pageViews} page views`}>
                  <div className="w-full bg-blue-500 rounded-t-sm" style={{ height: `${(d.returningVisits / dailyMax) * 100}%` }} />
                  <div className={`w-full bg-emerald-500 ${d.returningVisits === 0 ? 'rounded-t-sm' : ''}`} style={{ height: `${(d.newVisits / dailyMax) * 100}%` }} />
                  {total === 0 && <div className="w-full h-0.5 bg-slate-200" />}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Breakdowns */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        <BreakdownList title="Top pages" items={summary?.topPages || []} />
        <BreakdownList title="Devices" items={summary?.devices || []} />
        <BreakdownList title="Browsers" items={summary?.browsers || []} />
        <BreakdownList title="Operating systems" items={summary?.operatingSystems || []} />
      </div>

      {/* Visit history */}
      <div className="bg-white rounded-3xl shadow-xl overflow-hidden border border-slate-100">
        <div className="px-5 sm:px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-bold text-navy">Visit history</h4>
          <span className="text-xs text-slate-400">
            New visit after {summary?.sessionInactivityMinutes ?? 10}+ min inactivity · Retention {summary?.retentionDays ?? 180} days
            {summary?.truncated ? ' · showing latest 5,000 records' : ''}
          </span>
        </div>
        {loading && !summary ? (
          <div className="p-12 text-center text-slate-400">Loading visitor analytics...</div>
        ) : visits.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <IconRenderer name="fingerprint" className="h-10 w-10 text-slate-300 mx-auto" />
            <h4 className="font-bold text-navy">No Visits Found</h4>
            <p className="text-sm text-slate-400">Visits appear here once visitors accept analytics cookies.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-5 py-3 font-semibold">Started (IST)</th>
                  <th className="px-5 py-3 font-semibold">Visitor</th>
                  <th className="px-5 py-3 font-semibold">Type</th>
                  <th className="px-5 py-3 font-semibold">Pages</th>
                  <th className="px-5 py-3 font-semibold">Entry → Last page</th>
                  <th className="px-5 py-3 font-semibold">Device / Browser</th>
                  <th className="px-5 py-3 font-semibold">Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visits.slice(0, visibleCount).map(v => (
                  <tr key={v.visitId} onClick={() => void openVisitor(v.visitorKey)} className="hover:bg-slate-50 cursor-pointer">
                    <td className="px-5 py-3 whitespace-nowrap text-slate-600">{formatIST(v.startedAt)}</td>
                    <td className="px-5 py-3 font-mono text-xs text-navy" title={v.visitorKey}>{v.visitorKey.slice(0, 10)}…</td>
                    <td className="px-5 py-3"><TypeBadge type={v.type} /></td>
                    <td className="px-5 py-3 font-bold text-navy">{v.pageCount}</td>
                    <td className="px-5 py-3 text-slate-600 max-w-[260px]">
                      <span className="block truncate" title={`${v.entryPage} → ${v.lastPage}`}>
                        {v.entryPage}{v.lastPage && v.lastPage !== v.entryPage ? ` → ${v.lastPage}` : ''}
                      </span>
                      {v.referrerHost && <span className="block text-[11px] text-slate-400 truncate">via {v.referrerHost}</span>}
                    </td>
                    <td className="px-5 py-3 text-slate-600 whitespace-nowrap">
                      <span className="flex items-center gap-2">
                        <IconRenderer name={deviceIcon(v.device?.deviceType)} className="w-4 h-4 text-slate-400" />
                        {v.device?.browser} {v.device?.browserVersion} · {v.device?.os}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-slate-500 whitespace-nowrap">{durationLabel(v.startedAt, v.lastActivityAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {visits.length > visibleCount && (
              <div className="p-4 text-center border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setVisibleCount(c => c + 50)}
                  className="px-4 py-2.5 rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200 transition font-bold text-sm"
                >
                  Show more ({visits.length - visibleCount} remaining)
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Visitor history modal */}
      {selectedKey && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-navy/60 backdrop-blur-sm" onClick={() => setSelectedKey(null)}>
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-2xl max-h-[85vh] overflow-hidden flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-bold text-navy">Visitor history</h3>
                <p className="font-mono text-xs text-slate-400 truncate">{selectedKey}</p>
              </div>
              <button type="button" onClick={() => setSelectedKey(null)} className="p-2 rounded-xl hover:bg-slate-100" aria-label="Close">
                <IconRenderer name="x" className="w-5 h-5 text-slate-500" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto space-y-5">
              {historyLoading || !history ? (
                <p className="text-center text-slate-400 py-8">Loading history...</p>
              ) : (
                <>
                  {history.visitor && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                      <div className="p-3 rounded-xl bg-slate-50"><p className="text-[11px] uppercase text-slate-400 font-semibold">First seen</p><p className="font-bold text-navy">{formatIST(history.visitor.firstSeenAt)}</p></div>
                      <div className="p-3 rounded-xl bg-slate-50"><p className="text-[11px] uppercase text-slate-400 font-semibold">Last seen</p><p className="font-bold text-navy">{formatIST(history.visitor.lastSeenAt)}</p></div>
                      <div className="p-3 rounded-xl bg-slate-50"><p className="text-[11px] uppercase text-slate-400 font-semibold">Visits</p><p className="font-bold text-navy">{history.visitor.totalVisits}</p></div>
                      <div className="p-3 rounded-xl bg-slate-50"><p className="text-[11px] uppercase text-slate-400 font-semibold">Page views</p><p className="font-bold text-navy">{history.visitor.totalPageViews}</p></div>
                      <div className="p-3 rounded-xl bg-slate-50 col-span-2 sm:col-span-4">
                        <p className="text-[11px] uppercase text-slate-400 font-semibold">Device</p>
                        <p className="font-medium text-navy">
                          {history.visitor.device?.deviceType} · {history.visitor.device?.os} · {history.visitor.device?.browser} {history.visitor.device?.browserVersion}
                          {history.visitor.device?.screen ? ` · ${history.visitor.device.screen}` : ''}
                          {history.visitor.device?.language ? ` · ${history.visitor.device.language}` : ''}
                          {history.visitor.device?.timezone ? ` · ${history.visitor.device.timezone}` : ''}
                        </p>
                      </div>
                    </div>
                  )}
                  <div className="space-y-3">
                    {history.visits.map(visit => (
                      <div key={visit.visitId} className="rounded-2xl border border-slate-100 p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                          <div className="flex items-center gap-2">
                            <TypeBadge type={visit.type} />
                            <span className="text-sm font-semibold text-navy">{formatIST(visit.startedAt)}</span>
                          </div>
                          <span className="text-xs text-slate-400">{visit.pageCount} page(s) · {durationLabel(visit.startedAt, visit.lastActivityAt)}</span>
                        </div>
                        <ol className="space-y-1">
                          {history.pageViews
                            .filter(pv => pv.visitId === visit.visitId)
                            .sort((a, b) => a.at - b.at)
                            .map(pv => (
                              <li key={pv.eventId} className="flex items-center justify-between gap-3 text-xs">
                                <span className="text-slate-700 truncate">{pv.page}</span>
                                <span className="text-slate-400 shrink-0">{formatIST(pv.at)}</span>
                              </li>
                            ))}
                        </ol>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
            <div className="px-6 py-4 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={() => setConfirmErase(true)}
                className="px-4 py-2.5 rounded-xl bg-red-50 text-red-600 hover:bg-red-100 transition font-bold text-sm flex items-center gap-2"
              >
                <IconRenderer name="trash" className="w-4 h-4" />
                Erase this visitor's data
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmationModal
        isOpen={confirmErase}
        onClose={() => setConfirmErase(false)}
        onConfirm={() => void handleErase()}
        title="Erase visitor data"
        message="This permanently deletes all visits and page views stored for this visitor (e.g. for a DPDP erasure request). This cannot be undone."
        confirmText="Erase"
        type="danger"
      />
      <ConfirmationModal
        isOpen={confirmPurge}
        onClose={() => setConfirmPurge(false)}
        onConfirm={() => void handlePurge()}
        title="Purge expired visitor data"
        message={`Deletes visitor analytics older than the ${summary?.retentionDays ?? 180}-day retention period. This also runs automatically every 6 hours.`}
        confirmText="Purge"
        type="warning"
      />
    </div>
  );
}
