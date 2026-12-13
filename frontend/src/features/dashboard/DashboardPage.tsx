import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Flag, Icon, PassCounter, Sheet, StatusBadge } from '@/components/ui';
import { useAckAlert, useAckAll, useDashboard, useNoShow, usePullForward, usePullSuggestions, useRequirements, useSetReady, useUndoNoShow } from '@/hooks/useData';
import { useNow } from '@/hooks/useNow';
import { get, messageOf, post } from '@/services/apiClient';
import { qk } from '@/services/queryKeys';
import type { AlertDTO, UnscheduledDTO, VisitDTO } from '@/types/api';
import { addDays, fmtSeconds, istDate, istHM, istLong, liveSeconds } from '@/utils/time';

const STATUSES = ['scheduled', 'arrived_waiting', 'inside', 'stepped_out', 'exited', 'no_show', 'cancelled'] as const;
const ALERT_ICON: Record<string, string> = { visit_arrived: 'door-in', visit_late: 'clock', unscheduled_arrival: 'user-plus', passes_full: 'alert', pass_not_returned: 'ticket', eod_open_items: 'file' };

function ResolveSheet({ item, onClose }: { item: UnscheduledDTO; onClose: () => void }) {
  const qc = useQueryClient();
  const reqs = useRequirements();
  const matches = useQuery({ queryKey: ['unscheduled', item.id, 'matches'], queryFn: () => get<{ visit: VisitDTO; matchedOn: string[] }[]>(`/unscheduled-arrivals/${item.id}/matches`) });
  const [reqId, setReqId] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (body: object) => {
    setBusy(true);
    setErr(null);
    try {
      await post(`/unscheduled-arrivals/${item.id}/resolve`, body, { ifMatch: item.version, idempotent: true });
      await qc.invalidateQueries({ queryKey: qk.dashboardAll });
      onClose();
    } catch (e) {
      setErr(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet title={`Resolve ${item.name ?? 'walk-in'}`} sub={`Recorded ${istHM(item.recordedAt)} by ${item.recordedBy.displayName} · ${item.phone ?? ''}`} onClose={onClose}>
      {err && <div className="alert critical" role="alert"><Icon name="alert" /><div><b>{err}</b></div></div>}
      <h4>Possible matches</h4>
      {matches.data?.length === 0 && <p className="muted">No matching visit found.</p>}
      {matches.data?.map((m) => (
        <div className="grow-row" key={m.visit.id}>
          <div className="main"><div className="nm">{m.visit.candidate.name}</div><div className="muted meta">{m.visit.requirement.title} · {m.visit.visitDate} {istHM(m.visit.slotStart)} · matched on {m.matchedOn.join(', ')}</div></div>
          <button className="btn btn-outline btn-sm" disabled={busy} onClick={() => run({ action: 'link_visit', linkVisitId: m.visit.id })}>Link</button>
        </div>
      ))}
      <hr className="sep" />
      <div className="field"><label htmlFor="rq">Add as a new visit today</label>
        <select id="rq" className="select" value={reqId} onChange={(e) => setReqId(e.target.value)}>
          <option value="">Choose requirement</option>
          {reqs.data?.map((r) => <option key={r.id} value={r.id}>{r.title} ({r.code})</option>)}
        </select>
      </div>
      <div className="row" style={{ gap: 8, marginTop: 12 }}>
        <button className="btn btn-primary" disabled={!reqId || busy} onClick={() => run({ action: 'add_to_today', requirementId: reqId })}>Add to today</button>
        <button className="btn btn-destructive" disabled={busy} onClick={() => run({ action: 'turn_away' })}>Turn away</button>
      </div>
    </Sheet>
  );
}

export default function DashboardPage() {
  const now = useNow();
  const today = istDate(now);
  const [params, setParams] = useSearchParams();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') ?? '') ? (params.get('date') as string) : today;
  const isToday = date === today;
  const panel = params.get('panel') !== 'off';
  const { data: snap, isPending, error } = useDashboard(date);
  const ready = useSetReady();
  const noShow = useNoShow();
  const undo = useUndoNoShow();
  const pull = usePullForward();
  const [pullFor, setPullFor] = useState<VisitDTO | null>(null);
  const [pullTime, setPullTime] = useState("");
  const suggestions = usePullSuggestions(pullFor?.id ?? null);
  const [undoFor, setUndoFor] = useState<string | null>(null);
  const [undoReason, setUndoReason] = useState("");
  const ack = useAckAlert();
  const ackAll = useAckAll();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [confirm, setConfirm] = useState<VisitDTO | null>(null);
  const [resolve, setResolve] = useState<UnscheduledDTO | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const rows = useMemo(() => (snap?.visits ?? [])
    .filter((v) => v.source !== 'unscheduled' || v.status !== 'rescheduled')
    .filter((v) => !status || v.status === status)
    .filter((v) => !q || v.candidate.name.toLowerCase().includes(q.toLowerCase()) || (v.candidate.phone ?? '').includes(q))
    .sort((a, b) => Date.parse(a.slotStart) - Date.parse(b.slotStart) || a.candidate.name.localeCompare(b.candidate.name)), [snap, status, q]);

  const setParam = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) { if (v === null) next.delete(k); else next.set(k, v); }
    setParams(next);
  };
  const run = (p: Promise<unknown>) => { setToast(null); p.catch((e: unknown) => setToast(messageOf(e))); };

  if (isPending) return <div className="page"><p>Loading…</p></div>;
  if (error || !snap) return <div className="page"><div className="alert critical" role="alert"><Icon name="alert" /><div><b>{messageOf(error)}</b></div></div></div>;

  const c = snap.counters;
  const pool = snap.passes;
  const alerts: AlertDTO[] = [...snap.alerts].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const open = alerts.filter((a) => a.requiresAck && !a.acknowledgedAt);
  const tiles: [string, string, string, string, string][] = [
    ['Scheduled', 'calendar', String(c.scheduled), '', 'var(--status-scheduled-fg)'],
    ['Arrived', 'door-in', String(c.arrived), '', 'var(--status-inside-fg)'],
    ['Waiting outside', 'hourglass', String(c.waiting), `${c.waitingReady} ready`, 'var(--status-waiting-fg)'],
    ['Inside', 'users', String(c.inside), pool ? `of ${pool.total} passes` : '', 'var(--status-inside-fg)'],
    ['Stepped out', 'swap', String(c.steppedOut), '', 'var(--status-stepped_out-fg)'],
    ['Left', 'log-out', String(c.left), `${c.leftBeforeAdmit} left before admit`, 'var(--status-exited-fg)'],
    ['No-show / Late', 'user-x', `${c.noShow} / ${c.late}`, '', 'var(--status-no_show-fg)'],
  ];

  return (
    <div className="page">
      <div className="page-h">
        <div>
          <h1>{isToday ? 'Today' : 'Day view'}</h1>
          <p>{istLong(`${date}T12:00:00+05:30`)} · times in IST{!isToday && ' · read-only'}</p>
        </div>
        <div className="actions">
          <button className="btn btn-outline btn-icon" aria-label="Previous day" onClick={() => setParam({ date: addDays(date, -1) })}><Icon name="chevron-left" /></button>
          <button className="btn btn-outline" onClick={() => setParam({ date: null })} disabled={isToday}>Today</button>
          <button className="btn btn-outline btn-icon" aria-label="Next day" onClick={() => setParam({ date: addDays(date, 1) })}><Icon name="chevron-right" /></button>
          {pool && <div className="card" style={{ padding: '10px 16px' }}><PassCounter total={pool.total} inUse={pool.inUse} blocked={pool.blocked} /></div>}
        </div>
      </div>

      <div className="counters">
        {tiles.map(([l, i, v, sub, col]) => (
          <div className="tile" key={l} style={{ '--tc': col } as React.CSSProperties}>
            <div className="lbl"><Icon name={i} />{l}</div><div className="val">{v}</div><div className="sub">{sub || ' '}</div>
          </div>
        ))}
      </div>

      {snap.unscheduledPending.length > 0 && (
        <div className="alert warning" role="status" style={{ marginBottom: 8 }}>
          <Icon name="user-plus" />
          <div style={{ flex: 1 }}><b>{snap.unscheduledPending.length} walk-in{snap.unscheduledPending.length > 1 ? 's' : ''} waiting for a decision</b>
            {snap.unscheduledPending.map((u) => (
              <div key={u.id} className="row" style={{ gap: 8, marginTop: 6 }}>
                <span>{u.name} · {u.phone}</span>
                {isToday && <button className="btn btn-outline btn-sm" onClick={() => setResolve(u)}>Resolve…</button>}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="toolbar">
        <div className="input-wrap"><Icon name="search" /><input className="input" placeholder="Search name or phone" aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <select className="select" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {STATUSES.map((x) => <option key={x} value={x}>{x.replace('_', ' ')}</option>)}
        </select>
        <span className="muted meta">Showing {rows.length} of {snap.visits.length}</span>
        <span className="spacer" />
        {isToday && <button className="btn btn-outline" aria-pressed={panel} onClick={() => setParam({ panel: panel ? 'off' : null })}><Icon name="bell" />Alerts panel</button>}
      </div>

      {toast && <div className="alert warning" role="alert" style={{ marginBottom: 8 }}><Icon name="info" /><div><b>{toast}</b></div><button className="btn btn-ghost btn-sm" onClick={() => setToast(null)}>Dismiss</button></div>}

      <div className={`dash-grid${panel && isToday ? ' panel' : ''}`}>
        <div className="tbl-wrap">
          <table>
            <caption className="sr">Visits of {date}</caption>
            <thead><tr><th>Name</th><th>Requirement</th><th>Slot</th><th>Arrived</th><th>Status</th><th>Waiting</th><th>Pass</th><th><span className="sr">Actions</span></th></tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={8} className="muted">No visits match.</td></tr>}
              {rows.map((v) => {
                const live = isToday && ['scheduled', 'arrived_waiting'].includes(v.status);
                return (
                  <tr key={v.id} className={v.late && v.status === 'scheduled' ? 'late' : ''}>
                    <td><div className="name">{v.candidate.name}</div></td>
                    <td>{v.requirement.title}</td>
                    <td className="num">{istHM(v.slotStart)}</td>
                    <td className="num">{v.arrivedAt ? istHM(v.arrivedAt) : '—'}</td>
                    <td><span className="chips">
                      <StatusBadge status={v.status} />
                      {v.late && <Flag flag="late" />}
                      {v.ready && <Flag flag="ready" />}
                      {v.backEntered && <Flag flag="back_entered" />}
                      {['bounced', 'failed', 'complaint'].includes(v.inviteStatus) && <Flag flag="invite_problem" label={`Invite ${v.inviteStatus}`} />}
                    </span></td>
                    <td className="timer">{v.status === 'arrived_waiting' ? fmtSeconds(liveSeconds(v.waitSeconds, v.asOf, now, true)) : '—'}</td>
                    <td>{v.currentPassNumber && v.status === 'inside' ? <span className="pn">#{v.currentPassNumber}</span> : '—'}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {live && v.ready && <button className="btn btn-outline btn-sm" onClick={() => run(ready.mutateAsync({ id: v.id, ready: false }))}><Icon name="check" />Unmark ready</button>}
                      {live && !v.ready && <button className="btn btn-outline btn-sm" onClick={() => run(ready.mutateAsync({ id: v.id, ready: true }))}><Icon name="check" />Mark ready</button>}
                      {isToday && v.status === 'scheduled' && v.late && <>{' '}<button className="btn btn-destructive btn-sm" onClick={() => setConfirm(v)}>No-show…</button></>}
                      {isToday && v.status === 'no_show' && <><button className="btn btn-outline btn-sm" onClick={() => { setPullFor(v); setPullTime(istHM(Math.max(new Date(v.slotStart).getTime(), Math.ceil((now + 60_000) / 300_000) * 300_000))); }}>Pull someone forward</button>{' '}<button className="btn btn-outline btn-sm" onClick={() => { setUndoFor(v.id); setUndoReason(''); }}>Undo no-show</button></>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {panel && isToday && (
          <aside className="card" aria-label="Alerts">
            <div className="card-h">
              <h3>Alerts <span className="count" style={{ verticalAlign: 'middle' }}>{open.length}</span></h3>
              <button className="btn btn-outline btn-sm" onClick={() => run(ackAll.mutateAsync(undefined))} disabled={open.length === 0}>Acknowledge all</button>
            </div>
            <div className="card-b" style={{ padding: '8px 0 0' }}>
              {alerts.length === 0 && <p className="muted" style={{ padding: 16 }}>No alerts.</p>}
              {alerts.map((a) => (
                <div className="alert-item" key={a.id}>
                  <span className={`sev ${a.severity === 'info' ? '' : a.severity}`}><Icon name={ALERT_ICON[a.type] ?? 'info'} /></span>
                  <div style={{ flex: 1 }}><div className="t">{a.title}</div><div className="m">{istHM(a.createdAt)}{a.resolvedAt ? ' · resolved' : ''}</div></div>
                  {a.requiresAck && !a.acknowledgedAt && <button className="btn btn-outline btn-sm" onClick={() => run(ack.mutateAsync(a.id))}>Acknowledge</button>}
                </div>
              ))}
            </div>
          </aside>
        )}
      </div>

      {confirm && (
        <Sheet title={`Confirm no-show for ${confirm.candidate.name}?`} sub={`Slot ${istHM(confirm.slotStart)} · ${confirm.requirement.title}`} onClose={() => setConfirm(null)}
          footer={<><button className="btn btn-outline" onClick={() => setConfirm(null)}>Keep waiting</button><button className="btn btn-destructive" onClick={() => { run(noShow.mutateAsync({ id: confirm.id })); setConfirm(null); }}>Confirm no-show</button></>}>
          <p>The candidate is more than {snap.settings.graceMinutes} minutes late. You can undo this later with a reason.</p>
        </Sheet>
      )}
      {resolve && <ResolveSheet item={resolve} onClose={() => setResolve(null)} />}
      {pullFor && (
        <Sheet title="Pull someone forward" sub="Later today, same requirement, not yet arrived. Phone them first; if they agree, move them to the time below (not in the past)." onClose={() => setPullFor(null)}>
          <div className="field"><label htmlFor="pull-time">New slot time (IST)</label><input id="pull-time" type="time" className="input" value={pullTime} onChange={(e) => setPullTime(e.target.value)} /></div>
          {suggestions.isPending && <p className="muted">Looking for candidates…</p>}
          {suggestions.data?.length === 0 && <p className="muted">Nobody to pull forward.</p>}
          {suggestions.error && <div className="banner" role="alert"><Icon name="info" />{messageOf(suggestions.error)}</div>}
          {suggestions.data?.map((s) => (
            <div key={s.visit.id} className="row" style={{ justifyContent: 'space-between', gap: 12, padding: '8px 0' }}>
              <div><b>{s.visit.candidate.name}</b><div className="muted meta">slot {istHM(s.visit.slotStart)}{s.visit.candidate.phone ? ` · ${s.visit.candidate.phone}` : ''}</div></div>
              <button className="btn btn-primary btn-sm" disabled={pull.isPending || !/^\d{2}:\d{2}$/.test(pullTime)} onClick={() => { run(pull.mutateAsync({ candidate: s.visit, slotStart: `${istDate(pullFor.slotStart)}T${pullTime}:00+05:30`, replacesVisitId: pullFor.id, notify: true })); setPullFor(null); }}>Move to {pullTime}</button>
            </div>
          ))}
        </Sheet>
      )}
      {undoFor && (
        <Sheet title="Undo no-show" sub="Say why. This is recorded in the history." onClose={() => setUndoFor(null)}
          footer={<><button className="btn btn-outline" onClick={() => setUndoFor(null)}>Cancel</button>
            <button className="btn btn-primary" data-primary disabled={undoReason.trim().length < 5 || undo.isPending} onClick={() => { run(undo.mutateAsync({ id: undoFor, reason: undoReason.trim() })); setUndoFor(null); }}>Undo no-show</button></>}>
          <div className="field"><label htmlFor="undo-reason">Reason (at least 5 characters)</label><input id="undo-reason" className="input" autoFocus value={undoReason} onChange={(e) => setUndoReason(e.target.value)} /></div>
        </Sheet>
      )}
    </div>
  );
}
