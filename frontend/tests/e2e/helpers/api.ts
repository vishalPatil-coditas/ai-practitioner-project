// Seeds a running dev backend through its public API (admin from E2E_ADMIN_USER / E2E_ADMIN_SECRET).
const B = process.env.E2E_API ?? 'http://localhost:3000/api/v1';
const base = { Origin: 'http://localhost:5173', 'X-Requested-With': 'ivm', 'Content-Type': 'application/json' };

export interface Seed {
  security: { username: string; pin: string };
  candidate: { name: string; phone: string };
  markReady(): Promise<void>;
}

async function login(username: string, secret: string) {
  const l = await fetch(B + '/auth/login', { method: 'POST', headers: base, body: JSON.stringify({ username, secret }) });
  if (!l.ok) throw new Error(`login ${username} failed ${l.status}`);
  return (l.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
}

async function call(method: string, path: string, cookie: string, body?: unknown, extra: Record<string, string> = {}): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  let r = await fetch(B + path, { method, headers: { ...base, ...extra, Cookie: cookie }, body: body ? JSON.stringify(body) : undefined });
  for (let i = 0; i < 4 && r.status === 429; i++) {
    const wait = Number(r.headers.get('retry-after') ?? 3) + 1;
    await new Promise((res) => setTimeout(res, wait * 1000));
    r = await fetch(B + path, { method, headers: { ...base, ...extra, Cookie: cookie }, body: body ? JSON.stringify(body) : undefined });
  }
  const t = await r.text();
  const j = (t ? JSON.parse(t) : {}) as { data: unknown; error?: { code: string } };
  if (!r.ok) throw new Error(`${path} -> ${r.status} ${j.error?.code} ${JSON.stringify((j.error as { details?: unknown } | undefined)?.details)}`);
  return j.data;
}

export async function seed(): Promise<Seed> {
  const admin = await login(process.env.E2E_ADMIN_USER ?? 'root', process.env.E2E_ADMIN_SECRET ?? 'another long password 99');
  const tag = String(Date.now()).slice(-7);
  const sec = await call('POST', '/users', admin, { username: `e2e.sec${tag}`, displayName: `E2E Guard ${tag}`, role: 'security' });
  const ta = await call('POST', '/users', admin, { username: `e2e.ta${tag}`, displayName: `E2E TA ${tag}`, role: 'ta' });
  const taNew = `E2E long passphrase ${tag}`;
  const taCookie = await login(ta.user.username, ta.initialCredential);
  await call('POST', '/auth/change-credential', taCookie, { currentSecret: ta.initialCredential, newSecret: taNew });
  const taCookie2 = await login(ta.user.username, taNew);

  const reqs = await call('GET', '/requirements', admin);
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  const name = `E2E Visitor ${tag}`;
  const phone = `9${tag}00`.slice(0, 10);
  const visit = await call('POST', '/visits', admin, { candidate: { name, email: `e2e${tag}@example.test`, phone }, requirementId: reqs[0].id, visitDate: today, slotStart: `${today}T10:00:00+05:30` });
  return {
    security: { username: sec.user.username, pin: sec.initialCredential },
    candidate: { name, phone },
    markReady: async () => { await call('POST', `/visits/${visit.id}/ready`, taCookie2, {}); },
  };
}

export interface SeedB { ta: { username: string; secret: string }; guard: { username: string; pin: string }; late: string; later: string }

/** A TA plus two visits today under their own requirement: one long past (will be Late) and one later in the day. */
export async function seedFlowB(): Promise<SeedB> {
  const admin = await login(process.env.E2E_ADMIN_USER ?? 'root', process.env.E2E_ADMIN_SECRET ?? 'another long password 99');
  const tag = String(Date.now()).slice(-7);
  const ta = await call('POST', '/users', admin, { username: `e2e.tb${tag}`, displayName: `E2E TA ${tag}`, role: 'ta' });
  const secret = `E2E long passphrase ${tag}`;
  const c = await login(ta.user.username, ta.initialCredential);
  await call('POST', '/auth/change-credential', c, { currentSecret: ta.initialCredential, newSecret: secret });
  const sec = await call('POST', '/users', admin, { username: `e2e.gb${tag}`, displayName: `E2E Guard ${tag}`, role: 'security' });
  await widenOfficeHours(admin);
  const req = await call('POST', '/requirements', admin, { code: `E2E-${tag}`, title: `E2E Role ${tag}` });
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  const mk = async (label: string, hh: string, n: number) => {
    const name = `${label} ${tag}`;
    await call('POST', '/visits', admin, { candidate: { name, email: `${label.toLowerCase()}${tag}@example.test`, phone: `98${tag}${n}`.slice(0, 10) }, requirementId: req.id, visitDate: today, slotStart: `${today}T${hh}:00:00+05:30` });
    return name;
  };
  return { ta: { username: ta.user.username, secret }, guard: { username: sec.user.username, pin: sec.initialCredential }, late: await mk('Lateone', '10', 1), later: await mk('Laterone', '23', 2) };
}

/** Late-day runs need slots after the normal close; widen office hours on the dev DB (e2e environments are throwaway). */
async function widenOfficeHours(admin: string) {
  const cur = await call('GET', '/admin/settings', admin);
  if (cur.officeCloseTime >= '23:59') return;
  const body = { ...cur, officeCloseTime: '23:59', endOfDayTime: '23:59' };
  for (const k of ['version', 'updatedAt', 'updatedById', 'id']) delete body[k];
  await call('PUT', '/admin/settings', admin, body, { 'If-Match': `"${cur.version}"` });
}
