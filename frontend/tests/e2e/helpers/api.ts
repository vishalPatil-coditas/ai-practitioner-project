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

async function call(method: string, path: string, cookie: string, body?: unknown): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const r = await fetch(B + path, { method, headers: { ...base, Cookie: cookie }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  const j = (t ? JSON.parse(t) : {}) as { data: unknown; error?: { code: string } };
  if (!r.ok) throw new Error(`${path} -> ${r.status} ${j.error?.code}`);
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
