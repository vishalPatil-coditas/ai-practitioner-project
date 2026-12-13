import { useSyncExternalStore } from 'react';
import type { Alert, DemoState, DemoUser, Pass, PassOutcome, Role, Visit } from './types';
import { istDate, istHM, minutesBetween, slotMs } from './time';

const KEY = 'ivm-demo-state-v1';
const USER_KEY = 'ivm-demo-user-v1';
const POOL = 15;

export const DEMO_PIN = '135790';

const USERS: Record<string, DemoUser> = {
  'priya.nair': { username: 'priya.nair', name: 'Priya Nair', role: 'ta' },
  'asha.rao': { username: 'asha.rao', name: 'Asha Rao', role: 'admin' },
  'ramesh.k': { username: 'ramesh.k', name: 'Ramesh K.', role: 'security' },
};

const uid = () => Math.random().toString(36).slice(2, 10);

function seed(now: number): DemoState {
  const date = istDate(now);
  const base = Math.floor(now / 1_800_000) * 1_800_000; // current half hour
  const slot = (offsetMin: number) => istHM(base + offsetMin * 60_000);
  const ago = (min: number) => now - min * 60_000;
  const mk = (name: string, req: [string, string], offset: number, over: Partial<Visit> = {}): Visit => ({
    id: uid(), name, email: `${name.toLowerCase().replace(/[^a-z]+/g, '.').replace(/\.$/, '')}@example.test`,
    phone: `+9190000${String(10000 + Math.floor(Math.random() * 89999))}`,
    requirement: req[0], reqCode: req[1], panel: 'R. Kapoor', date, slot: slot(offset), status: 'scheduled', ready: false, invite: 'delivered', ...over,
  });
  const JAVA: [string, string] = ['Java Senior Engineer', 'JR-1042'];
  const QA: [string, string] = ['QA Engineer', 'JR-1051'];
  const DATA: [string, string] = ['Data Engineer', 'JR-1060'];
  const visits: Visit[] = [
    mk('A. Sharma', JAVA, -90, { status: 'inside', arrivedAt: ago(100), admittedAt: ago(80), pass: 4 }),
    mk('N. Verma', DATA, -90, { status: 'stepped_out', arrivedAt: ago(95), admittedAt: ago(70), passOutcome: 'returned' }),
    mk('T. Joshi', QA, -120, { status: 'exited', arrivedAt: ago(130), admittedAt: ago(115), exitedAt: ago(40), passOutcome: 'returned' }),
    mk('J. Nambiar', JAVA, -90, { status: 'inside', arrivedAt: ago(85), admittedAt: ago(60), pass: 1 }),
    mk('R. Iyer', QA, -30, { status: 'arrived_waiting', arrivedAt: ago(12), ready: true, readyAt: ago(8) }),
    mk('S. Menon', DATA, -30, { status: 'arrived_waiting', arrivedAt: ago(15), ready: true, readyAt: ago(6) }),
    mk('V. Pillai', JAVA, 0, { status: 'arrived_waiting', arrivedAt: ago(3) }),
    mk('K. Das', JAVA, -60, { invite: 'bounced', panel: 'R. Kapoor' }),
    mk('M. Rao', QA, -90, { status: 'no_show', noShowAt: ago(30), invite: 'delivered' }),
    mk('P. Kulkarni', QA, 30),
    mk('D. Bhat', QA, 60),
    mk('L. Fernandes', DATA, 30, { invite: 'failed' }),
    mk('G. Banerjee', JAVA, 60, { invite: 'pending' }),
    mk('H. Singh', DATA, 90),
  ];
  const passes: Pass[] = Array.from({ length: POOL }, (_, i) => ({ number: i + 1, state: 'free' as const }));
  for (const v of visits) {
    if (v.status === 'inside' && v.pass) {
      const p = passes[v.pass - 1];
      if (p) { p.state = 'in_use'; p.visitId = v.id; }
    }
  }
  const blocked = passes[6];
  if (blocked) blocked.state = 'blocked';
  const alerts: Alert[] = [
    { id: uid(), severity: 'warning', icon: 'clock', title: 'K. Das is late', sub: `Slot ${slot(-60)} · Java Senior Engineer`, at: ago(45), requiresAck: true },
    { id: uid(), severity: 'info', icon: 'door-in', title: 'S. Menon arrived', sub: 'Information only', at: ago(15), requiresAck: false },
  ];
  return { visits, passes, alerts, graceMinutes: 15, version: 1 };
}

let state: DemoState = load();
const listeners = new Set<() => void>();

function load(): DemoState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as DemoState;
  } catch { /* fall through to seed */ }
  const s = seed(Date.now());
  persist(s);
  return s;
}

function persist(s: DemoState): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* ignore quota */ }
}

function commit(mutate: (s: DemoState) => void): void {
  const next: DemoState = structuredClone(state);
  mutate(next);
  next.version += 1;
  state = next;
  persist(next);
  listeners.forEach((l) => l());
}

// other tabs: this is the demo's "real-time"
window.addEventListener('storage', (e) => {
  if (e.key === KEY && e.newValue) {
    state = JSON.parse(e.newValue) as DemoState;
    listeners.forEach((l) => l());
  }
});

export function useDemo(): DemoState {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => state);
}

export function resetDemo(): void {
  state = seed(Date.now());
  persist(state);
  listeners.forEach((l) => l());
}

// ---------- session (per tab, so two tabs can be TA and Security) ----------
const userListeners = new Set<() => void>();
let userSnapshot = readUser();
function readUser(): DemoUser | null {
  try { return JSON.parse(sessionStorage.getItem(USER_KEY) ?? 'null') as DemoUser | null; } catch { return null; }
}
export function useDemoUser(): DemoUser | null {
  return useSyncExternalStore((cb) => { userListeners.add(cb); return () => userListeners.delete(cb); }, () => userSnapshot);
}
export function signIn(username: string, secret: string): { ok: true; user: DemoUser } | { ok: false; message: string } {
  const user = USERS[username.trim().toLowerCase()];
  if (!user || secret.length === 0) return { ok: false, message: 'Wrong username or password/PIN' };
  if (user.role === 'security' && secret !== DEMO_PIN) return { ok: false, message: 'Wrong PIN' };
  sessionStorage.setItem(USER_KEY, JSON.stringify(user));
  userSnapshot = user;
  userListeners.forEach((l) => l());
  return { ok: true, user };
}
export function signOut(): void {
  sessionStorage.removeItem(USER_KEY);
  userSnapshot = null;
  userListeners.forEach((l) => l());
}
export const DEMO_USERS = USERS;
export const homeFor = (r: Role): string => (r === 'security' ? '/gate' : '/dashboard');

// ---------- derived ----------
export const isLate = (v: Visit, now: number, grace: number): boolean =>
  v.status === 'scheduled' && now >= slotMs(v.date, v.slot) + grace * 60_000;

export function counters(s: DemoState, now: number) {
  const day = s.visits.filter((v) => v.date === istDate(now));
  const c = (st: Visit['status']) => day.filter((v) => v.status === st).length;
  const waiting = day.filter((v) => v.status === 'arrived_waiting');
  const inUse = s.passes.filter((p) => p.state === 'in_use').length;
  const blocked = s.passes.filter((p) => p.state === 'blocked').length;
  const left = day.filter((v) => v.status === 'exited');
  return {
    scheduled: day.filter((v) => v.status !== 'cancelled' && v.status !== 'rescheduled').length,
    arrived: day.filter((v) => v.arrivedAt).length,
    waiting: waiting.length, waitingReady: waiting.filter((v) => v.ready).length,
    inside: c('inside'), steppedOut: c('stepped_out'), left: left.length, leftBefore: left.filter((v) => v.leftBeforeAdmit).length,
    noShow: c('no_show'), late: day.filter((v) => isLate(v, now, s.graceMinutes)).length,
    pool: { total: s.passes.length, inUse, blocked },
  };
}

// ---------- actions (mirror server rules; return an error message or null) ----------
type Result = string | null;
const find = (s: DemoState, id: string) => s.visits.find((v) => v.id === id);
const raise = (s: DemoState, a: Omit<Alert, 'id' | 'at'>) => s.alerts.unshift({ ...a, id: uid(), at: Date.now() });

export function addVisit(input: { name: string; email: string; phone: string; requirement: string; slot: string; date: string; panel: string }): Result {
  const dup = state.visits.find((v) => v.date === input.date && v.status !== 'cancelled' && v.status !== 'rescheduled' &&
    (v.email === input.email.toLowerCase() || v.phone === input.phone));
  if (dup) return `${dup.name} is already scheduled for ${dup.date} (one visit per candidate per day).`;
  const [req, code] = input.requirement.split('|');
  commit((s) => s.visits.push({
    id: uid(), name: input.name, email: input.email.toLowerCase(), phone: input.phone, requirement: req ?? input.requirement, reqCode: code ?? '',
    panel: input.panel, date: input.date, slot: input.slot, status: 'scheduled', ready: false, invite: 'pending',
  }));
  return null;
}

export function cancelVisit(id: string): Result {
  const v = find(state, id);
  if (!v) return 'Visit not found';
  if (v.status !== 'scheduled') return 'Only scheduled visits can be cancelled.';
  commit((s) => { const x = find(s, id); if (x) { x.status = 'cancelled'; x.ready = false; } });
  return null;
}

export function setReady(id: string, ready: boolean): Result {
  const v = find(state, id);
  if (!v) return 'Visit not found';
  if (!['scheduled', 'arrived_waiting'].includes(v.status)) return 'Ready can only be set before admission.';
  commit((s) => { const x = find(s, id); if (x) { x.ready = ready; if (ready) x.readyAt = Date.now(); } });
  return null;
}

export function confirmNoShow(id: string, now: number): Result {
  const v = find(state, id);
  if (!v) return 'Visit not found';
  if (!isLate(v, now, state.graceMinutes)) return 'Only a late visit can be marked no-show.';
  commit((s) => { const x = find(s, id); if (x) { x.status = 'no_show'; x.ready = false; x.noShowAt = now; } });
  return null;
}

export function undoNoShow(id: string): Result {
  commit((s) => { const x = find(s, id); if (x && x.status === 'no_show') { x.status = 'scheduled'; delete x.noShowAt; } });
  return null;
}

export function arrive(id: string): Result {
  const v = find(state, id);
  if (!v) return 'Visit not found';
  if (!['scheduled', 'stepped_out'].includes(v.status)) return 'This visit cannot be marked arrived.';
  commit((s) => {
    const x = find(s, id);
    if (!x) return;
    x.status = 'arrived_waiting'; x.arrivedAt = Date.now(); x.ready = false;
    raise(s, { severity: 'info', icon: 'door-in', title: `${x.name} arrived`, sub: 'Information only', requiresAck: false });
  });
  return null;
}

export function admit(id: string, passNumber: number): Result {
  const v = find(state, id);
  const p = state.passes.find((x) => x.number === passNumber);
  if (!v || v.status !== 'arrived_waiting') return 'This visit is not waiting outside.';
  if (!v.ready) return 'Waiting for TA to mark Ready';
  if (!p || p.state !== 'free') return 'That pass is not available. Pick another.';
  if (state.passes.filter((x) => x.state === 'in_use').length >= state.passes.length) return 'All passes are in use';
  commit((s) => {
    const x = find(s, id);
    const pp = s.passes.find((q) => q.number === passNumber);
    if (!x || !pp) return;
    x.status = 'inside'; x.admittedAt = Date.now(); x.pass = passNumber; x.ready = false;
    pp.state = 'in_use'; pp.visitId = id;
    if (!s.passes.some((q) => q.state === 'free')) {
      raise(s, { severity: 'critical', icon: 'ticket', title: `All ${s.passes.length} passes in use`, sub: 'Candidates who are Ready must wait', requiresAck: true });
    }
  });
  return null;
}

function release(s: DemoState, v: Visit, outcome: PassOutcome) {
  const p = s.passes.find((q) => q.visitId === v.id && q.state === 'in_use');
  if (p) {
    delete p.visitId;
    p.state = outcome === 'returned' ? 'free' : 'blocked';
  }
  v.passOutcome = outcome;
  if (outcome === 'not_returned') raise(s, { severity: 'warning', icon: 'ticket', title: `Pass #${v.pass} not returned`, sub: `${v.name} left without the pass`, requiresAck: true });
}

export function exitVisit(id: string, outcome: PassOutcome): Result {
  const v = find(state, id);
  if (!v || v.status !== 'inside') return 'This visit is not inside.';
  commit((s) => { const x = find(s, id); if (x) { release(s, x, outcome); x.status = 'exited'; x.exitedAt = Date.now(); } });
  return null;
}

export function stepOut(id: string, outcome: PassOutcome): Result {
  const v = find(state, id);
  if (!v || v.status !== 'inside') return 'This visit is not inside.';
  commit((s) => { const x = find(s, id); if (x) { release(s, x, outcome); x.status = 'stepped_out'; x.ready = false; } });
  return null;
}

export function ackAlert(id: string): void {
  commit((s) => { const a = s.alerts.find((x) => x.id === id); if (a && !a.ackAt) a.ackAt = Date.now(); });
}
export function ackAll(): void {
  commit((s) => { for (const a of s.alerts) if (a.requiresAck && !a.ackAt) a.ackAt = Date.now(); });
}

export const waitingMinutes = (v: Visit, now: number): number => (v.arrivedAt ? minutesBetween(v.arrivedAt, now) : 0);
