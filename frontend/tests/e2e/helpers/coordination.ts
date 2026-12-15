// Seeding for the coordination E2E specs. Same approach as helpers/api.ts: the public API of a running dev backend,
// admin from E2E_ADMIN_USER / E2E_ADMIN_SECRET. (api.ts keeps its helpers private, so the small HTTP part is repeated here.)
import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';

const B = process.env.E2E_API ?? 'http://localhost:3000/api/v1';
const base = { Origin: 'http://localhost:5173', 'X-Requested-With': 'ivm', 'Content-Type': 'application/json' };

async function login(username: string, secret: string) {
  const l = await fetch(B + '/auth/login', { method: 'POST', headers: base, body: JSON.stringify({ username, secret }) });
  if (!l.ok) throw new Error(`login ${username} failed ${l.status}`);
  return (l.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
}

async function call(method: string, path: string, cookie: string, body?: unknown, extra: Record<string, string> = {}): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const send = () => fetch(B + path, { method, headers: { ...base, 'Idempotency-Key': randomUUID(), ...extra, Cookie: cookie }, body: body ? JSON.stringify(body) : undefined });
  let r = await send();
  for (let i = 0; i < 4 && r.status === 429; i++) {
    await new Promise((res) => setTimeout(res, (Number(r.headers.get('retry-after') ?? 3) + 1) * 1000));
    r = await send();
  }
  const t = await r.text();
  const j = (t ? JSON.parse(t) : {}) as { data: unknown; error?: { code: string } };
  if (!r.ok) throw new Error(`${path} -> ${r.status} ${j.error?.code}`);
  return j.data;
}

let counter = 0;
const nextTag = () => String((Date.now() + counter++ * 7919) % 1e7).padStart(7, '0');

export const istDate = (offsetDays = 0) => new Date(Date.now() + 5.5 * 3600e3 + offsetDays * 86400e3).toISOString().slice(0, 10);
export const istHour = () => Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date()));

/** A 10:00 slot only counts as Late (grace 15 min) once it is well in the past; late-flag cases are skipped before that. */
export const lateSlotIsPast = () => istHour() >= 11;
/** The 23:00 "later today" slot is only safely not-late and in the future before 23:00. */
export const laterSlotIsFuture = () => istHour() < 22;

export interface CoordVisit { id: string; name: string; phone: string }

export interface Coord {
  tag: string;
  ta: { username: string; secret: string };
  guard: { username: string; pin: string };
  /** New requirement (role) so pull-forward suggestions of one test never leak into another. */
  requirement(label: string): Promise<{ id: string; title: string }>;
  /** A visit for `label` at `hh`:00 IST (today unless dayOffset). Name is `${label} ${tag}`. */
  visit(o: { label: string; hh: string; requirementId: string; dayOffset?: number; phone?: string }): Promise<CoordVisit>;
  taReady(id: string): Promise<void>;
  guardArrive(id: string): Promise<void>;
  /** Security records a walk-in at the gate. */
  walkIn(o: { name: string; phone: string }): Promise<string>;
}

/** A TA and a guard on a throwaway tag, office hours widened so 23:00 slots exist. */
export async function seedCoord(): Promise<Coord> {
  const admin = await login(process.env.E2E_ADMIN_USER ?? 'root', process.env.E2E_ADMIN_SECRET ?? 'another long password 99');
  const tag = nextTag();
  const ta = await call('POST', '/users', admin, { username: `e2e.tc${tag}`, displayName: `E2E TA ${tag}`, role: 'ta' });
  const secret = `E2E long passphrase ${tag}`;
  const c0 = await login(ta.user.username, ta.initialCredential);
  await call('POST', '/auth/change-credential', c0, { currentSecret: ta.initialCredential, newSecret: secret });
  const taCookie = await login(ta.user.username, secret);
  const sec = await call('POST', '/users', admin, { username: `e2e.gc${tag}`, displayName: `E2E Guard ${tag}`, role: 'security' });
  const guardCookie = await login(sec.user.username, sec.initialCredential);
  await widenOfficeHours(admin);
  let n = 0;
  return {
    tag,
    ta: { username: ta.user.username, secret },
    guard: { username: sec.user.username, pin: sec.initialCredential },
    requirement: async (label) => {
      const r = await call('POST', '/requirements', admin, { code: `E2E-${tag}-${++n}`, title: `E2E ${label} ${tag}` });
      return { id: r.id, title: r.title };
    },
    visit: async ({ label, hh, requirementId, dayOffset = 0, phone }) => {
      const name = `${label} ${tag}`;
      const ph = phone ?? `97${tag}${++n % 10}`.slice(0, 10);
      const day = istDate(dayOffset);
      const v = await call('POST', '/visits', admin, { candidate: { name, email: `${label.toLowerCase()}${tag}@example.test`, phone: ph }, requirementId, visitDate: day, slotStart: `${day}T${hh}:00:00+05:30` });
      return { id: v.id, name, phone: ph };
    },
    taReady: async (id) => { await call('POST', `/visits/${id}/ready`, taCookie, {}); },
    guardArrive: async (id) => { await call('POST', `/visits/${id}/arrive`, guardCookie, {}); },
    walkIn: async ({ name, phone }) => (await call('POST', '/unscheduled-arrivals', guardCookie, { name, phone })).id as string,
  };
}

export async function signIn(page: Page, username: string, secret: string, landing: RegExp) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password or PIN').fill(secret);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(landing);
}

/** Same widening as helpers/api.ts: late-day runs need slots after the normal close (throwaway dev DB). */
async function widenOfficeHours(admin: string) {
  const cur = await call('GET', '/admin/settings', admin);
  if (cur.officeCloseTime >= '23:59') return;
  const body = { ...cur, officeCloseTime: '23:59', endOfDayTime: '23:59' };
  for (const k of ['version', 'updatedAt', 'updatedById', 'id']) delete body[k];
  await call('PUT', '/admin/settings', admin, body, { 'If-Match': `"${cur.version}"` });
}
