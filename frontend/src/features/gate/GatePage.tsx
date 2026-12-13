import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Flag, Icon, LiveIndicator, PassCounter, Sheet, StatusBadge } from '@/components/ui';
import { useNow } from '@/hooks/useNow';
import { DEMO_PIN, admit, arrive, counters, exitVisit, resetDemo, signOut, stepOut, useDemo, useDemoUser, waitingMinutes } from '@/demo/store';
import { fmtDuration, istDate, slotMs } from '@/demo/time';
import type { PassOutcome, Visit } from '@/demo/types';

type Tab = 'ready' | 'waiting' | 'inside' | 'next';
const TABS: [Tab, string][] = [['ready', 'Ready queue'], ['waiting', 'Waiting outside'], ['inside', 'Inside'], ['next', 'Expected next hour']];
const last4 = (v: Visit) => v.phone.slice(-4);

function LockScreen({ name, onUnlock }: { name: string; onUnlock: () => void }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState(false);
  const press = (d: string) => { setError(false); setPin((p) => (p.length < 6 ? p + d : p)); };
  const unlock = () => { if (pin === DEMO_PIN) onUnlock(); else { setError(true); setPin(''); } };
  return (
    <div className="lock-bg">
      <div className="lock-card" role="dialog" aria-modal="true" aria-label="Gate locked">
        <span className="logo" style={{ width: 56, height: 56, borderRadius: 14 }}><Icon name="lock" className="" /></span>
        <div style={{ textAlign: 'center' }}><div style={{ fontSize: 'var(--fs-h2)', fontWeight: 700 }}>Gate locked</div><div className="muted">{name}: enter your PIN</div></div>
        <div className="dots" aria-label={`${pin.length} of 6 digits entered`}>{Array.from({ length: 6 }, (_, i) => <i key={i} className={i < pin.length ? 'f' : ''} />)}</div>
        {error && <div className="err" role="alert" style={{ fontSize: 'var(--fs-meta)' }}><Icon name="alert" />Wrong PIN. Try again.</div>}
        <div className="keypad">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} className="key" onClick={() => press(d)}>{d}</button>)}
          <button className="key fn" onClick={() => { signOut(); }}>Switch user</button>
          <button className="key" onClick={() => press('0')}>0</button>
          <button className="key fn" aria-label="Delete" onClick={() => setPin((p) => p.slice(0, -1))}><Icon name="backspace" /></button>
        </div>
        <button className="btn btn-primary" data-primary style={{ width: '100%' }} onClick={unlock} disabled={pin.length < 6}>Unlock</button>
        <p className="hint">Demo PIN: {DEMO_PIN}</p>
      </div>
    </div>
  );
}

export default function GatePage() {
  const s = useDemo();
  const user = useDemoUser();
  const now = useNow(10_000);
  const nav = useNavigate();
  const [tab, setTab] = useState<Tab>('ready');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const [picker, setPicker] = useState(false);
  const [pass, setPass] = useState<number | null>(null);
  const [exitFor, setExitFor] = useState<null | { v: Visit; kind: 'exit' | 'step' }>(null);
  const [scan, setScan] = useState(false);
  const [locked, setLocked] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const today = istDate(now);
  const day = s.visits.filter((v) => v.date === today);
  const c = counters(s, now);

  const lists: Record<Tab, Visit[]> = useMemo(() => ({
    ready: day.filter((v) => v.status === 'arrived_waiting' && v.ready).sort((a, b) => (a.readyAt ?? 0) - (b.readyAt ?? 0)),
    waiting: day.filter((v) => v.status === 'arrived_waiting').sort((a, b) => (a.arrivedAt ?? 0) - (b.arrivedAt ?? 0)),
    inside: day.filter((v) => v.status === 'inside').sort((a, b) => (a.admittedAt ?? 0) - (b.admittedAt ?? 0)),
    next: day.filter((v) => v.status === 'scheduled' && slotMs(v.date, v.slot) <= now + 3_600_000 && slotMs(v.date, v.slot) >= now - 3_600_000)
      .sort((a, b) => a.slot.localeCompare(b.slot)),
  }), [day, now]);

  const searching = q.trim().length > 0;
  const shown = searching
    ? day.filter((v) => ['scheduled', 'arrived_waiting', 'inside', 'stepped_out'].includes(v.status) &&
        (v.name.toLowerCase().includes(q.toLowerCase()) || v.phone.endsWith(q.replace(/\D/g, '')) && q.replace(/\D/g, '').length >= 3))
    : lists[tab];
  const selected = day.find((v) => v.id === sel) ?? null;
  const freePasses = s.passes.filter((p) => p.state === 'free');

  if (!user) return null;
  const run = (r: string | null) => { setMsg(r); };

  const blockedReason = (v: Visit): string | null =>
    v.status !== 'arrived_waiting' ? null : !v.ready ? 'Waiting for TA to mark Ready' : freePasses.length === 0 ? 'All passes are in use. Wait for a pass to be returned.' : null;

  return (
    <div className="app-shell gate-ui">
      <div className="gate-top">
        <div className="brand"><span className="logo">IVM</span><span>Gate</span></div>
        <div className="who"><b>{user.name}</b><span className="muted meta">Security · session 12 h</span></div>
        <PassCounter total={c.pool.total} inUse={c.pool.inUse} blocked={c.pool.blocked} gate />
        <div className="right">
          <LiveIndicator />
          <button className="btn btn-outline" onClick={resetDemo}>Reset demo</button>
          <button className="btn btn-outline" onClick={() => setLocked(true)}><Icon name="lock" />Lock</button>
          <button className="btn btn-outline" onClick={() => { signOut(); nav('/login'); }}>Sign out</button>
        </div>
      </div>

      {msg && <div className="banner" role="alert" style={{ margin: '0 16px' }}><Icon name="info" />{msg}<button className="btn btn-ghost btn-sm" onClick={() => setMsg(null)}>Dismiss</button></div>}

      <div className="gate-body">
        <div className="gate-col">
          <button className="scan" data-primary onClick={() => setScan(true)}><Icon name="qr" />Scan QR</button>
          <div className="input-wrap gate-search"><Icon name="search" /><input className="input" placeholder="Search name or phone" aria-label="Search name or phone" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          {!searching && (
            <div className="gate-tabs" role="tablist" aria-label="Gate lists">
              {TABS.map(([k, label]) => (
                <button key={k} className="gtab" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{label} <span className="count">{lists[k].length}</span></button>
              ))}
            </div>
          )}
          <div className="gate-col" role="listbox" aria-label={searching ? 'Search results' : 'List'}>
            {shown.length === 0 && <p className="muted" style={{ padding: 16 }}>{searching ? 'No match. You can record an unscheduled arrival.' : 'Nobody here right now.'}</p>}
            {shown.map((v) => (
              <div key={v.id} className="grow-row" role="option" aria-selected={v.id === sel} tabIndex={0} onClick={() => setSel(v.id)} onKeyDown={(e) => e.key === 'Enter' && setSel(v.id)}>
                <div className="main"><div className="nm trunc">{v.name}</div><div className="muted meta trunc">{v.requirement} · slot {v.slot} · ••••{last4(v)}</div></div>
                <span className="chips"><StatusBadge status={v.status} />{v.ready && <Flag flag="ready" />}</span>
                <span className="timer" style={{ minWidth: 44, textAlign: 'right' }}>{v.status === 'arrived_waiting' ? fmtDuration(waitingMinutes(v, now)) : ''}</span>
                <Icon name="chevron-right" />
              </div>
            ))}
          </div>
        </div>

        <aside className="card gate-card" aria-label="Selected candidate">
          {!selected ? (
            <p className="muted">Scan a QR code or pick someone from the list.</p>
          ) : (
            <>
              <div className="chips"><StatusBadge status={selected.status} size="lg" />{selected.ready && <Flag flag="ready" />}</div>
              <div><div className="big">{selected.name}</div><div className="muted">{selected.requirement} · slot {selected.slot} · ••••{last4(selected)}</div></div>
              {selected.status === 'scheduled' && <button className="btn btn-primary" data-primary style={{ width: '100%' }} onClick={() => run(arrive(selected.id))}><Icon name="door-in" />Mark arrived</button>}
              {selected.status === 'arrived_waiting' && (
                <>
                  <button className="btn btn-primary" data-primary style={{ width: '100%' }} disabled={!!blockedReason(selected)}
                    onClick={() => { setPass(freePasses[0]?.number ?? null); setPicker(true); }}><Icon name="door-in" />Admit: choose pass</button>
                  {blockedReason(selected) && <div className="blocked-reason"><Icon name="info" />{blockedReason(selected)}</div>}
                </>
              )}
              {selected.status === 'inside' && (
                <>
                  <p className="num">Inside with pass <b>#{selected.pass}</b></p>
                  <button className="btn btn-primary" data-primary style={{ width: '100%' }} onClick={() => setExitFor({ v: selected, kind: 'exit' })}><Icon name="log-out" />Exit</button>
                  <button className="btn btn-outline" style={{ width: '100%' }} onClick={() => setExitFor({ v: selected, kind: 'step' })}><Icon name="swap" />Step out (coming back)</button>
                </>
              )}
              {selected.status === 'stepped_out' && <button className="btn btn-primary" data-primary style={{ width: '100%' }} onClick={() => run(arrive(selected.id))}><Icon name="door-in" />Mark arrived again</button>}
              <hr className="sep" />
              <button className="btn btn-outline" style={{ width: '100%' }} onClick={() => setMsg('Unscheduled arrival form is not part of this preview.')}><Icon name="user-plus" />Record unscheduled arrival</button>
            </>
          )}
        </aside>
      </div>

      {picker && selected && (
        <Sheet bottom title={`Admit ${selected.name}: choose a pass`} sub={`${freePasses.length} of ${s.passes.length} passes free`} onClose={() => setPicker(false)}
          footer={<><button className="btn btn-outline" onClick={() => setPicker(false)}>Cancel</button>
            <button className="btn btn-primary" data-primary disabled={pass === null} onClick={() => { if (pass !== null) { run(admit(selected.id, pass)); setPicker(false); } }}>{pass ? `Admit with pass #${pass}` : 'Choose a pass'}</button></>}>
          <div className="pass-grid">
            {s.passes.map((p) => (
              <button key={p.number} className={`pk ${p.state === 'in_use' ? 'u' : p.state === 'blocked' ? 'b' : ''} ${pass === p.number ? 'sel' : ''}`}
                disabled={p.state !== 'free'} aria-disabled={p.state !== 'free'} onClick={() => setPass(p.number)}>
                {p.number}<small>{p.state === 'in_use' ? 'In use' : p.state === 'blocked' ? 'Blocked' : 'Free'}</small>
              </button>
            ))}
          </div>
        </Sheet>
      )}

      {exitFor && (
        <Sheet bottom title={exitFor.kind === 'exit' ? `${exitFor.v.name} is leaving` : `${exitFor.v.name} is stepping out`} sub={`Pass #${exitFor.v.pass}: was it handed back?`} onClose={() => setExitFor(null)}>
          <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
            {([['returned', 'Pass returned', 'btn-primary'], ['not_returned', 'Pass NOT returned', 'btn-destructive'], ['lost', 'Pass lost', 'btn-outline']] as [PassOutcome, string, string][]).map(([o, label, cls]) => (
              <button key={o} className={`btn ${cls}`} data-primary onClick={() => { run((exitFor.kind === 'exit' ? exitVisit : stepOut)(exitFor.v.id, o)); setExitFor(null); }}>{label}</button>
            ))}
          </div>
        </Sheet>
      )}

      {scan && (
        <Sheet bottom title="Scan QR (demo)" sub="No camera in this preview: pick a candidate to simulate scanning their invite QR" onClose={() => setScan(false)}>
          <div className="gate-col">
            {day.filter((v) => ['scheduled', 'stepped_out'].includes(v.status)).slice(0, 8).map((v) => (
              <div key={v.id} className="grow-row" tabIndex={0} onClick={() => { setSel(v.id); setQ(''); setScan(false); }}>
                <div className="main"><div className="nm">{v.name}</div><div className="muted meta">{v.requirement} · slot {v.slot}</div></div><Icon name="qr" />
              </div>
            ))}
          </div>
        </Sheet>
      )}

      {locked && <LockScreen name={user.name} onUnlock={() => setLocked(false)} />}
    </div>
  );
}
