import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DiscoveryService } from '@nestjs/core';
import { METHOD_METADATA, PATH_METADATA, VERSION_METADATA } from '@nestjs/common/constants';
import { PUBLIC_META, ROLES_META } from '../../src/common';
import { closeDb, getDb, resetDb } from '../support/db';
import { createE2eApp } from '../support/e2e-app';

type Env = Awaited<ReturnType<typeof createE2eApp>>;
let e: Env;

interface RouteInfo { method: string; path: string; roles: string[] | 'public'; controller: string }
const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'ALL', 'OPTIONS', 'HEAD'];

function collect(app: Env['app']): RouteInfo[] {
  const out: RouteInfo[] = [];
  for (const w of app.get(DiscoveryService).getControllers()) {
    const type = w.metatype as (new (...a: never[]) => unknown) | null;
    if (!type) continue;
    const base = (Reflect.getMetadata(PATH_METADATA, type) as string | undefined) ?? '';
    const classVersion = Reflect.getMetadata(VERSION_METADATA, type) as string | symbol | undefined;
    for (const name of Object.getOwnPropertyNames(type.prototype)) {
      const handler = (type.prototype as Record<string, unknown>)[name];
      if (typeof handler !== 'function') continue;
      const m = Reflect.getMetadata(METHOD_METADATA, handler) as number | undefined;
      if (m === undefined) continue;
      const sub = (Reflect.getMetadata(PATH_METADATA, handler) as string | undefined) ?? '';
      const version = (Reflect.getMetadata(VERSION_METADATA, handler) as string | symbol | undefined) ?? classVersion;
      const prefix = typeof version === 'symbol' ? '/api' : `/api/v${version ?? '1'}`;
      const path = `${prefix}/${[base, sub].filter(Boolean).join('/')}`.replace(/\/+/g, '/').replace(/\/$/, '');
      const isPublic = Reflect.getMetadata(PUBLIC_META, handler) ?? Reflect.getMetadata(PUBLIC_META, type);
      const roles = (Reflect.getMetadata(ROLES_META, handler) ?? Reflect.getMetadata(ROLES_META, type)) as string[] | undefined;
      out.push({ method: METHODS[m] ?? String(m), path, roles: isPublic ? 'public' : (roles ?? []), controller: type.name });
    }
  }
  return out.sort((a, b) => (a.path + a.method).localeCompare(b.path + b.method));
}

beforeAll(async () => {
  await resetDb();
  await getDb().user.deleteMany();
  e = await createE2eApp();
});
afterAll(async () => { await e.app.close(); await closeDb(); });

describe('route catalogue', () => {
  it('every route is @Public or has @Roles (default deny) and the catalogue matches the committed snapshot', () => {
    const routes = collect(e.app);
    expect(routes.length).toBeGreaterThan(80);
    const unguarded = routes.filter((r) => r.roles !== 'public' && r.roles.length === 0);
    expect(unguarded).toEqual([]);
    const snapshotPath = join(__dirname, '..', 'contract', 'routes.snapshot.json');
    const current = routes.map((r) => `${r.method} ${r.path} ${r.roles === 'public' ? 'public' : r.roles.join(',')}`);
    if (!existsSync(snapshotPath) || process.env.UPDATE_SNAPSHOTS === '1') writeFileSync(snapshotPath, `${JSON.stringify(current, null, 2)}\n`);
    expect(current).toEqual(JSON.parse(readFileSync(snapshotPath, 'utf8')));
  });

  it('only the documented routes are public', () => {
    const open = collect(e.app).filter((r) => r.roles === 'public').map((r) => `${r.method} ${r.path}`);
    expect([...open].sort()).toEqual(['GET /api/health', 'GET /api/health/ready', 'POST /api/v1/auth/login', 'POST /api/v1/webhooks/ses']);
  });
});

describe('RBAC matrix over HTTP (GET routes without path parameters)', () => {
  it('no session ⇒ 401; a role outside @Roles ⇒ 403 (admin ⊇ ta; security separate); an allowed role is never 401/403', async () => {
    const routes = collect(e.app).filter((r) => r.method === 'GET' && r.roles !== 'public' && !r.path.includes(':'));
    expect(routes.length).toBeGreaterThan(8);
    const sessions = { admin: await e.login('admin'), ta: await e.login('ta'), security: await e.login('security') };
    for (const r of routes) {
      const roles = r.roles as string[];
      const exportRoute = r.path.includes('/export');
      const fresh = () => { if (exportRoute) (e.clock as unknown as { advance: (ms: number) => void }).advance(61_000); }; // export buckets are 6/min
      if (exportRoute) sessions.security = await e.login('security'); // the gate idle lock (10 min) would otherwise trip
      const allowed = (role: 'admin' | 'ta' | 'security') => roles.includes(role) || (role === 'admin' && roles.includes('ta'));
      fresh();
      expect([r.path, (await e.http.get(r.path)).status]).toEqual([r.path, 401]);
      for (const role of ['admin', 'ta', 'security'] as const) {
        fresh();
        const res = await e.http.get(r.path).set(sessions[role].headers);
        const status = res.status;
        if (allowed(role)) expect([r.path, role, status !== 401 && status !== 403]).toEqual([r.path, role, true]);
        else expect([r.path, role, status]).toEqual([r.path, role, 403]);
      }
    }
  });
});
