// Gate E2E seeding through the public API (same approach as helpers/api.ts, kept separate on purpose).
// Order matters: do all guard-side API set-up BEFORE the guard signs in through the UI, because a new
// login for the same user may end the older session.
const B = process.env.E2E_API ?? 'http://localhost:3000/api/v1';
const base = { Origin: 'http://localhost:5173', 'X-Requested-With': 'ivm', 'X-Device-Id': 'e2e-gate-seed', 'Content-Type': 'application/json' };

async function login(username: string, secret: string): Promise<string> {
  for (let i = 0; i < 4; i++) {
    const l = await fetch(B + '/auth/login', { method: 'POST', headers: base, body: JSON.stringify({ username, secret }) });
    if (l.status === 429) { await new Promise((r) => setTimeout(r, (Number(l.headers.get('retry-after') ?? 3) + 1) * 1000)); continue; }
    if (!l.ok) throw new Error(`login ${username} failed ${l.status}`);
    return (l.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  }
  throw new Error(`login ${username} rate limited`);
}

async function call(method: string, path: string, cookie: string, body?: unknown, extra: Record<string, string> = {}): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const go = () => fetch(B + path, { method, headers: { ...base, 'Idempotency-Key': crypto.randomUUID(), ...extra, Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  let r = await go();
  for (let i = 0; i < 4 && r.status === 429; i++) {
    await new Promise((res) => setTimeout(res, (Number(r.headers.get('retry-after') ?? 3) + 1) * 1000));
    r = await go();
  }
  const t = await r.text();
  const j = (t ? JSON.parse(t) : {}) as { data: unknown; error?: { code: string } };
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${j.error?.code}`);
  return j.data;
}

export type GateState = 'scheduled' | 'waiting' | 'ready' | 'inside' | 'stepped_out' | 'no_show' | 'cancelled';
export type PassOutcome = 'returned' | 'not_returned' | 'lost';

export interface GateVisit {
  id: string;
  name: string;
  phone: string;
  /** Drive the visit to a state through the API (guard and TA actions). */
  to(state: GateState): Promise<GateVisit>;
  markReady(): Promise<void>;
  clearReady(): Promise<void>;
}

export interface GateWorld {
  guard: { username: string; pin: string; displayName: string };
  guardB: { username: string; pin: string; displayName: string };
  ta: { username: string; secret: string };
  /** hour is IST, 24h. dayOffset 1 = tomorrow. */
  visit(opts?: { label?: string; hour?: number; dayOffset?: number }): Promise<GateVisit>;
}

const istDay = (offset = 0) => new Date(Date.now() + 5.5 * 3600e3 + offset * 86400e3).toISOString().slice(0, 10);
const rand = (n: number) => String(Math.floor(Math.random() * 10 ** n)).padStart(n, '0');

async function widenOfficeHours(admin: string) {
  const cur = await call('GET', '/admin/settings', admin);
  if (cur.officeCloseTime >= '23:59') return;
  const body = { ...cur, officeCloseTime: '23:59', endOfDayTime: '23:59' };
  for (const k of ['version', 'updatedAt', 'updatedById', 'id']) delete body[k];
  await call('PUT', '/admin/settings', admin, body, { 'If-Match': `"${cur.version}"` });
}

/** One Security guard (plus a second for shift change) and one TA; visits are created per test. */
export async function seedGate(): Promise<GateWorld> {
  const admin = await login(process.env.E2E_ADMIN_USER ?? 'root', process.env.E2E_ADMIN_SECRET ?? 'another long password 99');
  const tag = String(Date.now()).slice(-7);
  const mkSec = async (p: string) => {
    const u = await call('POST', '/users', admin, { username: `e2e.${p}${tag}`, displayName: `E2E Guard ${p.toUpperCase()} ${tag}`, role: 'security' });
    return { username: u.user.username as string, pin: u.initialCredential as string, displayName: u.user.displayName as string };
  };
  const guard = await mkSec('ga');
  const guardB = await mkSec('gb');
  const taUser = await call('POST', '/users', admin, { username: `e2e.tg${tag}`, displayName: `E2E TA ${tag}`, role: 'ta' });
  const taSecret = `E2E long passphrase ${tag}`;
  const first = await login(taUser.user.username, taUser.initialCredential);
  await call('POST', '/auth/change-credential', first, { currentSecret: taUser.initialCredential, newSecret: taSecret });
  const ta = { username: taUser.user.username as string, secret: taSecret };
  await widenOfficeHours(admin);
  const reqs = await call('GET', '/requirements', admin);

  const taCookie = () => login(ta.username, ta.secret);

  return {
    guard, guardB, ta,
    async visit(opts = {}) {
      const label = opts.label ?? 'Gatevisitor';
      const name = `${label} ${tag}${rand(3)}`;
      const phone = `9${rand(9)}`;
      const day = istDay(opts.dayOffset ?? 0);
      const hh = String(opts.hour ?? 10).padStart(2, '0');
      const v = await call('POST', '/visits', admin, { candidate: { name, email: `${label.toLowerCase()}${tag}${rand(4)}@example.test`, phone }, requirementId: reqs[0].id, visitDate: day, slotStart: `${day}T${hh}:00:00+05:30` });
      const id = v.id as string;
      const self: GateVisit = {
        id, name, phone,
        async markReady() { await call('POST', `/visits/${id}/ready`, await taCookie(), {}); },
        async clearReady() { await call('DELETE', `/visits/${id}/ready`, await taCookie()); },
        async to(state) {
          if (state === 'scheduled') return self;
          if (state === 'cancelled') { await call('POST', `/visits/${id}/cancel`, admin, {}); return self; }
          if (state === 'no_show') { await call('POST', `/visits/${id}/no-show`, await taCookie(), {}); return self; }
          const g = await login(guard.username, guard.pin);
          await call('POST', `/gate/visits/${id}/arrive`, g, {});
          if (state === 'waiting') return self;
          await self.markReady();
          if (state === 'ready') return self;
          const passes = await call('GET', '/gate/passes', g);
          const free = (passes.passes as { number: number; state: string; active: boolean }[]).find((p) => p.state === 'free' && p.active);
          if (!free) throw new Error('no free pass for e2e set-up');
          await call('POST', `/gate/visits/${id}/admit`, g, { passNumber: free.number });
          if (state === 'inside') return self;
          await call('POST', `/gate/visits/${id}/step-out`, g, { passOutcome: 'returned' });
          return self;
        },
      };
      return self;
    },
  };
}
