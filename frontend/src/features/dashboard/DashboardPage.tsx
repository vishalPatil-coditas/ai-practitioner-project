import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Flag, Icon, PassCounter, Sheet, StatusBadge } from '@/components/ui';
import { useNow } from '@/hooks/useNow';
import { ackAlert, ackAll, confirmNoShow, counters, isLate, setReady, undoNoShow, useDemo, waitingMinutes } from '@/demo/store';
import { fmtDuration, istDate, istHM, istLong } from '@/demo/time';
import type { Visit } from '@/demo/types';

const STATUSES = ['scheduled', 'arrived_waiting', 'inside', 'stepped_out', 'exited', 'no_show', 'cancelled'] as const;

export default function DashboardPage() {
  const s = useDemo();
  const now = useNow();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [confirm, setConfirm] = useState<Visit | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const panel = params.get('panel') !== 'off';

  const c = counters(s, now);
  const today = istDate(now);
  const rows = useMemo(
    () => s.visits
      .filter((v) => v.date === today)
      .filter((v) => !status || v.status === status)
      .filter((v) => !q || v.name.toLowerCase().includes(q.toLowerCase()) || v.phone.includes(q))
      .sort((a, b) => a.slot.localeCompare(b.slot) || a.name.localeCompare(b.name)),
    [s.visits, today, status, q],
  );
  const total = s.visits.filter((v) => v.date === today).length;
  const alerts = [...s.alerts].sort((a, b) => b.at - a.at);
  const open = alerts.filter((a) => a.requiresAck && !a.ackAt);

  const act = (r: string | null) => setToast(r);

  const tiles: [string, string, string, string, string][] = [
    ['Scheduled', 'calendar', String(c.scheduled), '', 'var(--status-scheduled-fg)'],
    ['Arrived', 'door-in', String(c.arrived), '', 'var(--status-inside-fg)'],
    ['Waiting outside', 'hourglass', String(c.waiting), `${c.waitingReady} ready`, 'var(--status-waiting-fg)'],
    ['Inside', 'users', String(c.inside), `of ${c.pool.total} passes`, 'var(--status-inside-fg)'],
    ['Stepped out', 'swap', String(c.steppedOut), 'pass returned', 'var(--status-stepped_out-fg)'],
    ['Left', 'log-out', String(c.left), `${c.leftBefore} left before admit`, 'var(--status-exited-fg)'],
    ['No-show / Late', 'user-x', `${c.noShow} / ${c.late}`, '', 'var(--status-no_show-fg)'],
  ];

  return (
    <div className="page">
      <div className="page-h">
        <div><h1>Today</h1><p>{istLong(now)} · times in IST</p></div>
        <div className="actions"><div className="card" style={{ padding: '10px 16px' }}><PassCounter total={c.pool.total} inUse={c.pool.inUse} blocked={c.pool.blocked} /></div></div>
      </div>

      <div className="counters">
        {tiles.map(([l, i, v, sub, col]) => (
          <div className="tile" key={l} style={{ '--tc': col } as React.CSSProperties}>
            <div className="lbl"><Icon name={i} />{l}</div><div className="val">{v}</div><div className="sub">{sub || '\u00a0'}</div>
          </div>
        ))}
      </div>

      <div className="toolbar">
        <div className="input-wrap"><Icon name="search" /><input className="input" placeholder="Search name or phone" aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <select className="select" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {STATUSES.map((x) => <option key={x} value={x}>{x.replace('_', ' ')}</option>)}
        </select>
        <span className="muted meta">Showing {rows.length} of {total}</span>
        <span className="spacer" />
        <button className="btn btn-outline" aria-pressed={panel} onClick={() => setParams(panel ? { panel: 'off' } : {})}><Icon name="bell" />Alerts panel</button>
      </div>

      {toast && <div className="alert warning" role="alert" style={{ marginBottom: 8 }}><Icon name="info" /><div><b>{toast}</b></div><button className="btn btn-ghost btn-sm" onClick={() => setToast(null)}>Dismiss</button></div>}

      <div className={`dash-grid${panel ? ' panel' : ''}`}>
        <div className="tbl-wrap">
          <table>
            <caption className="sr">Today's visits</caption>
            <thead><tr><th>Name</th><th>Requirement</th><th>Slot</th><th>Arrived</th><th>Status</th><th>Waiting</th><th>Pass</th><th><span className="sr">Actions</span></th></tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={8} className="muted">No visits match.</td></tr>}
              {rows.map((v) => {
                const late = isLate(v, now, s.graceMinutes);
                return (
                  <tr key={v.id} className={late ? 'late' : ''}>
                    <td><div className="name">{v.name}</div></td>
                    <td>{v.requirement}</td>
                    <td className="num">{v.slot}</td>
                    <td className="num">{v.arrivedAt ? istHM(v.arrivedAt) : '—'}</td>
                    <td><span className="chips">
                      <StatusBadge status={v.status} />
                      {late && <Flag flag="late" />}
                      {v.ready && <Flag flag="ready" />}
                      {(v.invite === 'bounced' || v.invite === 'failed') && <Flag flag="invite_problem" label={v.invite === 'bounced' ? 'Invite bounced' : 'Invite failed'} />}
                    </span></td>
                    <td className="timer">{v.status === 'arrived_waiting' ? fmtDuration(waitingMinutes(v, now)) : '—'}</td>
                    <td>{v.pass && v.status === 'inside' ? <span className="pn">#{v.pass}</span> : '—'}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {v.ready && ['scheduled', 'arrived_waiting'].includes(v.status) && <button className="btn btn-outline btn-sm" onClick={() => act(setReady(v.id, false))}><Icon name="check" />Unmark ready</button>}
                      {!v.ready && ['scheduled', 'arrived_waiting'].includes(v.status) && !late && <button className="btn btn-outline btn-sm" onClick={() => act(setReady(v.id, true))}><Icon name="check" />Mark ready</button>}
                      {late && <><button className="btn btn-outline btn-sm" onClick={() => act(setReady(v.id, true))}><Icon name="check" />Mark ready</button>{' '}<button className="btn btn-destructive btn-sm" onClick={() => setConfirm(v)}>No-show…</button></>}
                      {v.status === 'no_show' && <button className="btn btn-outline btn-sm" onClick={() => act(undoNoShow(v.id))}>Undo no-show</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {panel && (
          <aside className="card" aria-label="Alerts">
            <div className="card-h">
              <h3>Alerts <span className="count" style={{ verticalAlign: 'middle' }}>{open.length}</span></h3>
              <button className="btn btn-outline btn-sm" onClick={ackAll} disabled={open.length === 0}>Acknowledge all</button>
            </div>
            <div className="card-b" style={{ padding: '8px 0 0' }}>
              {alerts.length === 0 && <p className="muted" style={{ padding: 16 }}>No alerts.</p>}
              {alerts.map((a) => (
                <div className="alert-item" key={a.id} style={a.ackAt || !a.requiresAck ? { opacity: 0.7 } : undefined}>
                  <span className={`sev ${a.severity === 'info' ? '' : a.severity}`}><Icon name={a.icon} /></span>
                  <div style={{ flex: 1 }}><div className="t">{a.title}</div><div className="m">{a.sub} · {istHM(a.at)}</div></div>
                  {a.requiresAck && !a.ackAt && <button className="btn btn-outline btn-sm" onClick={() => ackAlert(a.id)}>Acknowledge</button>}
                </div>
              ))}
            </div>
          </aside>
        )}
      </div>

      {confirm && (
        <Sheet title={`Confirm no-show for ${confirm.name}?`} sub={`Slot ${confirm.slot} · ${confirm.requirement}`} onClose={() => setConfirm(null)}
          footer={<><button className="btn btn-outline" onClick={() => setConfirm(null)}>Keep waiting</button><button className="btn btn-destructive" onClick={() => { act(confirmNoShow(confirm.id, now)); setConfirm(null); }}>Confirm no-show</button></>}>
          <p>The candidate is more than {s.graceMinutes} minutes late. You can undo this later with a reason.</p>
        </Sheet>
      )}
    </div>
  );
}
