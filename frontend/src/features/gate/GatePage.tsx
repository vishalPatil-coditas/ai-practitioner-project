import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Flag, Icon, LiveIndicator, PassCounter, Sheet, StatusBadge } from '@/components/ui';
import { useAdmit, useArrive, useExit, useGateSnapshot, useLeftBeforeAdmit, useRecordUnscheduled } from '@/hooks/useData';
import { useLive, useLiveStatus } from '@/hooks/useLive';
import { useNow } from '@/hooks/useNow';
import { useOnline } from '@/hooks/useOnline';
import { cameraScanSupported, useQrCamera } from '@/hooks/useQrCamera';
import { useLogout, useSession } from '@/hooks/useSession';
import { ApiError, get, messageOf, post } from '@/services/apiClient';
import { setLocked } from '@/services/live';
import type { GateVisitDTO, PassOutcome } from '@/types/api';
import { fmtSeconds, istHM, liveSeconds } from '@/utils/time';
import { normalisePhone } from '@/utils/phone';

type Tab = 'ready' | 'waiting' | 'inside' | 'next';
const TABS: [Tab, string][] = [['ready', 'Ready queue'], ['waiting', 'Waiting outside'], ['inside', 'Inside'], ['next', 'Expected next hour']];
const IDLE_MS = 9 * 60_000;

function LockScreen({ name, onUnlocked, onSwitch }: { name: string; onUnlocked: () => void; onSwitch: () => void }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const press = (d: string) => { setError(null); setPin((p) => (p.length < 6 ? p + d : p)); };
  const unlock = async () => {
    setBusy(true);
    try {
      await post('/auth/unlock', { secret: pin });
      onUnlocked();
    } catch (e) {
      setPin('');
      setError(e instanceof ApiError && e.code === 'INVALID_CREDENTIALS'
        ? `Wrong PIN.${(e.details as { attemptsRemaining?: number } | undefined)?.attemptsRemaining !== undefined ? ` ${(e.details as { attemptsRemaining: number }).attemptsRemaining} tries left.` : ''}`
        : e instanceof ApiError && e.code === 'ACCOUNT_LOCKED' ? 'Too many wrong PINs. Ask an Admin to unlock your account.' : messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="lock-bg">
      <div className="lock-card" role="dialog" aria-modal="true" aria-label="Gate locked">
        <span className="logo" style={{ width: 56, height: 56, borderRadius: 14 }}><Icon name="lock" className="" /></span>
        <div style={{ textAlign: 'center' }}><div style={{ fontSize: 'var(--fs-h2)', fontWeight: 700 }}>Gate locked</div><div className="muted">{name}: enter your PIN</div></div>
        <div className="dots" aria-label={`${pin.length} of 6 digits entered`}>{Array.from({ length: 6 }, (_, i) => <i key={i} className={i < pin.length ? 'f' : ''} />)}</div>
        {error && <div className="err" role="alert" style={{ fontSize: 'var(--fs-meta)' }}><Icon name="alert" />{error}</div>}
        <div className="keypad">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} className="key" onClick={() => press(d)}>{d}</button>)}
          <button className="key fn" onClick={onSwitch}>Switch user</button>
          <button className="key" onClick={() => press('0')}>0</button>
          <button className="key fn" aria-label="Delete" onClick={() => setPin((p) => p.slice(0, -1))}><Icon name="backspace" /></button>
        </div>
        <button className="btn btn-primary" data-primary style={{ width: '100%' }} onClick={unlock} disabled={pin.length < 6 || busy}>Unlock</button>
      </div>
    </div>
  );
}

export default function GatePage() {
  const { data: me } = useSession();
  const logout = useLogout();
  const online = useOnline();
  const nav = useNavigate();
  useLive('gate');
  const live = useLiveStatus();
  const now = useNow(10_000);
  const { data: snap, isPending, error } = useGateSnapshot();
  const arrive = useArrive();
  const admit = useAdmit();
  const exit = useExit();
  const left = useLeftBeforeAdmit();
  const unscheduled = useRecordUnscheduled();
  const [tab, setTab] = useState<Tab>('ready');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const [picker, setPicker] = useState(false);
  const [pass, setPass] = useState<number | null>(null);
  const [exitFor, setExitFor] = useState<null | { v: GateVisitDTO; kind: 'exit' | 'step-out' }>(null);
  const [scan, setScan] = useState(false);
  const [walkIn, setWalkIn] = useState<null | { name: string; phone: string; note: string; err?: string }>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const locked = live.locked;

  // Idle lock: the server locks at 10 minutes; the client locks at 9 and tells the server (R12).
  const lastTouch = useRef(Date.now());
  useEffect(() => {
    const touch = () => { lastTouch.current = Date.now(); };
    const events = ['pointerdown', 'keydown'] as const;
    events.forEach((e) => window.addEventListener(e, touch));
    const t = setInterval(() => {
      if (!locked && Date.now() - lastTouch.current > IDLE_MS) { setLocked(true); void post('/auth/lock').catch(() => undefined); }
    }, 15_000);
    return () => { events.forEach((e) => window.removeEventListener(e, touch)); clearInterval(t); };
  }, [locked]);

  const trimmed = q.trim();
  const search = useQuery({ queryKey: ['gate', 'search', trimmed], queryFn: () => get<GateVisitDTO[]>('/gate/search', { query: { q: trimmed } }), enabled: trimmed.length >= 2 });

  const visits = snap?.visits ?? [];
  const lists = useMemo<Record<Tab, GateVisitDTO[]>>(() => ({
    ready: visits.filter((v) => v.status === 'arrived_waiting' && v.ready).sort((a, b) => (a.readyAt ?? '').localeCompare(b.readyAt ?? '')),
    waiting: visits.filter((v) => v.status === 'arrived_waiting').sort((a, b) => (a.arrivedAt ?? '').localeCompare(b.arrivedAt ?? '')),
    inside: visits.filter((v) => v.status === 'inside').sort((a, b) => (a.admittedAt ?? '').localeCompare(b.admittedAt ?? '')),
    next: visits.filter((v) => v.status === 'scheduled' && Date.parse(v.slotStart) <= now + 3_600_000).sort((a, b) => Date.parse(a.slotStart) - Date.parse(b.slotStart)),
  }), [visits, now]);

  const searching = trimmed.length >= 2;
  const fresh = new Map(visits.map((v) => [v.id, v]));
  const shown = searching ? (search.data ?? []).map((v) => fresh.get(v.id) ?? v) : lists[tab];
  const selected = [...visits, ...(search.data ?? [])].find((v) => v.id === sel) ?? null;

  if (!me) return null;
  if (isPending) return <div className="page"><p>Loading…</p></div>;
  if (error || !snap) return <div className="page"><div className="alert critical" role="alert"><Icon name="alert" /><div><b>{messageOf(error)}</b></div></div></div>;

  const report = (e: unknown) => {
    if (e instanceof ApiError && e.code === 'SESSION_LOCKED') { setLocked(true); return; }
    const code = e instanceof ApiError ? e.code : '';
    setMsg(({
      NOT_READY_TO_ADMIT: 'The TA has not marked this candidate ready yet.', POOL_FULL: 'All passes are in use. Wait for one to come back.', PASS_IN_USE: 'That pass was just given to someone else. Pick another.',
      PASS_BLOCKED: 'That pass is blocked. Pick another.', INVALID_TRANSITION: 'This candidate was already updated by someone else. The list has been refreshed.', VISIT_NOT_TODAY: 'This visit is not for today.',
    } as Record<string, string>)[code] ?? messageOf(e));
  };
  const act = (p: Promise<unknown>, after?: () => void) => { setMsg(null); p.then(after).catch(report); };
  const free = snap.passList.filter((p) => p.state === 'free' && p.active);
  const reasonText = (v: GateVisitDTO) => (v.admitBlockedReason === 'not_ready' ? 'Waiting for TA to mark Ready' : v.admitBlockedReason === 'pool_full' ? 'All passes are in use. Wait for a pass to be returned.' : null);

  const doScan = async (token: string) => {
    try {
      const v = await post<GateVisitDTO>('/gate/scan', { token });
      setSel(v.id); setQ(''); setScan(false);
    } catch (e) {
      setScan(false);
      if (e instanceof ApiError && e.code.startsWith('QR_')) {
        const d = e.details as { candidateName?: string; phoneLast4?: string } | undefined;
        setMsg(`${e.message}${d?.candidateName ? ` (${d.candidateName})` : ''}. You can record an unscheduled arrival.`);
      } else report(e);
    }
  };

  const saveWalkIn = (e: FormEvent) => {
    e.preventDefault();
    if (!walkIn) return;
    const phone = normalisePhone(walkIn.phone);
    if (walkIn.name.trim().length < 2) return setWalkIn({ ...walkIn, err: 'Enter the name' });
    if (!phone) return setWalkIn({ ...walkIn, err: 'Enter a 10-digit Indian mobile number' });
    unscheduled.mutate({ name: walkIn.name.trim(), phone, ...(walkIn.note.trim() ? { note: walkIn.note.trim() } : {}) }, {
      onSuccess: () => { setWalkIn(null); setMsg('Recorded. The TA has been notified.'); },
      onError: (er) => setWalkIn({ ...walkIn, err: er instanceof ApiError && er.code === 'ALREADY_SCHEDULED_TODAY' ? 'This person is already scheduled today. Search for them and mark arrived.' : messageOf(er) }),
    });
  };

  return (
    <div className="app-shell gate-ui">
      <div className="gate-top">
        <div className="brand"><span className="logo">IVM</span><span>Gate</span></div>
        <div className="who"><b>{me.user.displayName}</b><span className="muted meta">Security</span></div>
        <PassCounter total={snap.passes.total} inUse={snap.passes.inUse} blocked={snap.passes.blocked} gate />
        <div className="right">
          <LiveIndicator state={live.state} />
          <button className="btn btn-outline" onClick={() => { setLocked(true); void post('/auth/lock').catch(() => undefined); }}><Icon name="lock" />Lock</button>
          <button className="btn btn-outline" onClick={() => logout.mutate(undefined, { onSettled: () => nav('/login') })}>Sign out</button>
        </div>
      </div>

      {!online && <div className="banner" role="alert" style={{ margin: '0 16px' }}><Icon name="info" />You are offline. What you see may be out of date and actions will not be saved. Use the paper log and enter it later.</div>}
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
          <div className="gate-col" role={shown.length ? "listbox" : undefined} aria-label={searching ? "Search results" : "List"}>
            {shown.length === 0 && <p className="muted" style={{ padding: 16 }}>{searching ? 'No match. You can record an unscheduled arrival.' : 'Nobody here right now.'}</p>}
            {shown.map((v) => (
              <div key={v.id} className="grow-row" role="option" aria-selected={v.id === sel} tabIndex={0} onClick={() => setSel(v.id)} onKeyDown={(e) => e.key === 'Enter' && setSel(v.id)}>
                <div className="main"><div className="nm trunc">{v.candidateName}</div><div className="muted meta trunc">{v.requirementTitle} · slot {istHM(v.slotStart)} · ••••{v.phoneLast4 ?? ''}</div></div>
                <span className="chips"><StatusBadge status={v.status} />{v.ready && <Flag flag="ready" />}</span>
                <span className="timer" style={{ minWidth: 44, textAlign: 'right' }}>{v.status === 'arrived_waiting' ? fmtSeconds(liveSeconds(v.waitSeconds, v.asOf, now, true)) : ''}</span>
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
              <div className="chips"><StatusBadge status={selected.status} size="lg" />{selected.ready && <Flag flag="ready" />}{selected.late && <Flag flag="late" />}</div>
              <div><div className="big">{selected.candidateName}</div><div className="muted">{selected.requirementTitle} · slot {istHM(selected.slotStart)} · ••••{selected.phoneLast4 ?? ''}</div></div>
              {selected.actions.includes('arrive') && <button className="btn btn-primary" data-primary style={{ width: '100%' }} disabled={arrive.isPending} onClick={() => act(arrive.mutateAsync(selected.id))}><Icon name="door-in" />{selected.status === 'stepped_out' ? 'Mark arrived again' : 'Mark arrived'}</button>}
              {selected.status === 'arrived_waiting' && (
                <>
                  <button className="btn btn-primary" data-primary style={{ width: '100%' }} disabled={!selected.actions.includes('admit')} onClick={() => { setPass(free[0]?.number ?? null); setPicker(true); }}><Icon name="door-in" />Admit: choose pass</button>
                  {reasonText(selected) && <div className="blocked-reason"><Icon name="info" />{reasonText(selected)}</div>}
                  {selected.actions.includes('left_before_admit') && <button className="btn btn-outline" style={{ width: '100%' }} onClick={() => act(left.mutateAsync(selected.id))}>Left before being admitted</button>}
                </>
              )}
              {selected.status === 'inside' && (
                <>
                  <p className="num">Inside with pass <b>#{selected.passNumber}</b></p>
                  <button className="btn btn-primary" data-primary style={{ width: '100%' }} onClick={() => setExitFor({ v: selected, kind: 'exit' })}><Icon name="log-out" />Exit</button>
                  <button className="btn btn-outline" style={{ width: '100%' }} onClick={() => setExitFor({ v: selected, kind: 'step-out' })}><Icon name="swap" />Step out (coming back)</button>
                </>
              )}
              <hr className="sep" />
            </>
          )}
          <button className="btn btn-outline" style={{ width: '100%' }} onClick={() => setWalkIn({ name: '', phone: '', note: '' })}><Icon name="user-plus" />Record unscheduled arrival</button>
          {snap.unscheduledPending.length > 0 && <p className="muted meta">{snap.unscheduledPending.length} unscheduled arrival{snap.unscheduledPending.length > 1 ? 's' : ''} waiting for the TA.</p>}
        </aside>
      </div>

      {picker && selected && (
        <Sheet bottom title={`Admit ${selected.candidateName}: choose a pass`} sub={`${snap.passes.free} of ${snap.passes.total} passes free`} onClose={() => setPicker(false)}
          footer={<><button className="btn btn-outline" onClick={() => setPicker(false)}>Cancel</button>
            <button className="btn btn-primary" data-primary disabled={pass === null || admit.isPending} onClick={() => { if (pass !== null) act(admit.mutateAsync({ id: selected.id, passNumber: pass }), () => setPicker(false)); }}>{pass ? `Admit with pass #${pass}` : 'Choose a pass'}</button></>}>
          <div className="pass-grid">
            {snap.passList.filter((p) => p.active || p.state !== 'free').map((p) => (
              <button key={p.number} className={`pk ${p.state === 'in_use' ? 'u' : p.state === 'blocked' ? 'b' : ''} ${pass === p.number ? 'sel' : ''}`}
                disabled={p.state !== 'free'} aria-disabled={p.state !== 'free'} onClick={() => setPass(p.number)}>
                {p.number}<small>{p.state === 'in_use' ? 'In use' : p.state === 'blocked' ? 'Blocked' : 'Free'}</small>
              </button>
            ))}
          </div>
        </Sheet>
      )}

      {exitFor && (
        <Sheet bottom title={exitFor.kind === 'exit' ? `${exitFor.v.candidateName} is leaving` : `${exitFor.v.candidateName} is stepping out`} sub={`Pass #${exitFor.v.passNumber}: was it handed back?`} onClose={() => setExitFor(null)}>
          <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
            {([['returned', 'Pass returned', 'btn-primary'], ['not_returned', 'Pass NOT returned', 'btn-destructive'], ['lost', 'Pass lost', 'btn-outline']] as [PassOutcome, string, string][]).map(([o, label, cls]) => (
              <button key={o} className={`btn ${cls}`} data-primary disabled={exit.isPending} onClick={() => act(exit.mutateAsync({ id: exitFor.v.id, passOutcome: o, kind: exitFor.kind }), () => setExitFor(null))}>{label}</button>
            ))}
          </div>
        </Sheet>
      )}

      {scan && <ScanSheet onClose={() => setScan(false)} onScan={doScan} />}

      {walkIn && (
        <Sheet title="Record unscheduled arrival" sub="The TA decides what happens next. You cannot admit this person." onClose={() => setWalkIn(null)}
          footer={<><button className="btn btn-outline" onClick={() => setWalkIn(null)}>Cancel</button><button className="btn btn-primary" form="walkin-form" disabled={unscheduled.isPending}>Record</button></>}>
          <form id="walkin-form" className="field" style={{ gap: 14 }} onSubmit={saveWalkIn} noValidate>
            {walkIn.err && <div className="alert critical" role="alert"><Icon name="alert" /><div><b>{walkIn.err}</b></div></div>}
            <div className="field"><label htmlFor="wn">Name</label><input id="wn" className="input" value={walkIn.name} onChange={(e) => setWalkIn({ ...walkIn, name: e.target.value })} /></div>
            <div className="field"><label htmlFor="wp">Mobile phone</label><input id="wp" className="input" value={walkIn.phone} onChange={(e) => setWalkIn({ ...walkIn, phone: e.target.value })} placeholder="98765 43210" /></div>
            <div className="field"><label htmlFor="wt">Note (optional)</label><input id="wt" className="input" value={walkIn.note} onChange={(e) => setWalkIn({ ...walkIn, note: e.target.value })} /></div>
          </form>
        </Sheet>
      )}

      {locked && <LockScreen name={me.user.displayName} onUnlocked={() => setLocked(false)} onSwitch={() => logout.mutate(undefined, { onSettled: () => nav('/login') })} />}
    </div>
  );
}

function ScanSheet({ onClose, onScan }: { onClose: () => void; onScan: (token: string) => void }) {
  const [token, setToken] = useState('');
  const canCamera = cameraScanSupported();
  const { video, error } = useQrCamera(canCamera, (v) => onScan(v.trim()));
  return (
    <Sheet bottom title="Scan QR" sub={canCamera ? 'Hold the QR in front of the camera, use a hardware scanner, or paste the code' : 'Point a hardware scanner at the QR, or paste the code'} onClose={onClose}
      footer={<><button className="btn btn-outline" onClick={onClose}>Cancel</button><button className="btn btn-primary" data-primary disabled={token.trim().length < 8} onClick={() => onScan(token.trim())}>Look up</button></>}>
      {canCamera && !error && <video ref={video} muted playsInline aria-label="Camera view" style={{ width: '100%', maxHeight: 280, borderRadius: 12, background: '#000', marginBottom: 12 }} />}
      {error && <div className="banner" role="alert" style={{ marginBottom: 12 }}><Icon name="info" />{error}</div>}
      <div className="field"><label htmlFor="qr">QR code text</label><input id="qr" className="input" autoFocus value={token} onChange={(e) => setToken(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && token.trim().length >= 8) onScan(token.trim()); }} placeholder="IVM1.…" /></div>
    </Sheet>
  );
}
