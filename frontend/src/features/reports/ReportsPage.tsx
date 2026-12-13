import { useState } from 'react';
import { Icon, StatusBadge } from '@/components/ui';
import { useHistory, useMetrics } from '@/hooks/useData';
import { useNow } from '@/hooks/useNow';
import { messageOf } from '@/services/apiClient';
import { addDays, fmtSeconds, istDate, istHM } from '@/utils/time';

const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v * 100)}%`);
const dur = (v: number | null) => (v === null ? '—' : fmtSeconds(v));

export default function ReportsPage() {
  const now = useNow(60_000);
  const today = istDate(now);
  const [from, setFrom] = useState(addDays(today, -6));
  const [to, setTo] = useState(today);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const filters = { dateFrom: from, dateTo: to, ...(q.trim().length >= 2 ? { q: q.trim() } : {}), ...(status ? { status } : {}) };
  const history = useHistory({ ...filters, page, pageSize: 25 });
  const metrics = useMetrics({ dateFrom: from, dateTo: to });
  const m = metrics.data?.totals;
  const qs = new URLSearchParams(Object.entries(filters)).toString();
  const rows = history.data ?? [];

  return (
    <div className="page">
      <div className="page-h">
        <div><h1>Reports</h1><p>History and metrics · times in IST</p></div>
        <div className="actions">
          <a className="btn btn-outline" href={`/api/v1/reports/export/visits.csv?${qs}`}><Icon name="download" />Visits CSV</a>
          <a className="btn btn-outline" href={`/api/v1/reports/export/metrics.csv?dateFrom=${from}&dateTo=${to}`}><Icon name="download" />Metrics CSV</a>
          <a className="btn btn-outline" href={`/api/v1/reports/eod/export.csv?date=${to}`}><Icon name="download" />End-of-day CSV</a>
        </div>
      </div>

      <div className="toolbar">
        <label className="muted meta" htmlFor="rf">From</label><input id="rf" className="input" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} style={{ width: 160 }} />
        <label className="muted meta" htmlFor="rt">To</label><input id="rt" className="input" type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} style={{ width: 160 }} />
        <div className="input-wrap"><Icon name="search" /><input className="input" placeholder="Name, phone or email" aria-label="Search" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></div>
        <select className="select" aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">All statuses</option>
          {['scheduled', 'arrived_waiting', 'inside', 'stepped_out', 'exited', 'no_show', 'cancelled', 'rescheduled'].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
        </select>
      </div>

      {metrics.error && <div className="alert critical" role="alert"><Icon name="alert" /><div><b>{messageOf(metrics.error)}</b></div></div>}
      {m && (
        <div className="counters">
          {([['Scheduled', m.scheduled], ['Arrived', m.arrived], ['No-show', `${m.noShow} (${pct(m.noShowRate)})`], ['Late', `${m.late} (${pct(m.lateRate)})`], ['Avg wait', dur(m.avgWaitSec)], ['Max wait', dur(m.maxWaitSec)], ['Avg inside', dur(m.avgInsideSec)], ['Peak passes', m.peakPassesInUse]] as [string, string | number][]).map(([l, v]) => (
            <div className="tile" key={l}><div className="lbl">{l}</div><div className="val">{v}</div></div>
          ))}
        </div>
      )}

      {history.error && <div className="alert critical" role="alert"><Icon name="alert" /><div><b>{messageOf(history.error)}</b></div></div>}
      <div className="tbl-wrap">
        <table>
          <caption className="sr">Visit history</caption>
          <thead><tr><th>Date</th><th>Slot</th><th>Candidate</th><th>Requirement</th><th>Status</th><th>Arrived</th><th>Wait</th><th>Inside</th><th>Pass</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={9} className="muted">{history.isPending ? 'Loading…' : 'No visits in this range.'}</td></tr>}
            {rows.map((v) => (
              <tr key={v.id}>
                <td className="num">{v.visitDate}</td><td className="num">{istHM(v.slotStart)}</td>
                <td><div className="name">{v.candidate.name}</div></td><td>{v.requirement.title}</td>
                <td><StatusBadge status={v.status} /></td>
                <td className="num">{v.arrivedAt ? istHM(v.arrivedAt) : '—'}</td>
                <td className="num">{v.waitSeconds ? fmtSeconds(v.waitSeconds) : '—'}</td><td className="num">{v.insideSeconds ? fmtSeconds(v.insideSeconds) : '—'}</td>
                <td>{v.passNumber ? `#${v.passNumber}` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row" style={{ gap: 8, marginTop: 12 }}>
        <button className="btn btn-outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
        <span className="muted meta">Page {page}</span>
        <button className="btn btn-outline" disabled={rows.length < 25} onClick={() => setPage(page + 1)}>Next</button>
      </div>
    </div>
  );
}
