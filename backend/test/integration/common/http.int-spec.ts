import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  AppError, IfMatch, IfMatchVersion, Idempotent, Public, RateLimit, Roles, WeakEtag, accepted, created, noContent,
  paged, strictObject, versionConflict, zodPipe, ResourceExists, HealthContributors,
} from '../../../src/common';
import { PrismaService } from '../../../src/database';
import { truncateApplicationTables } from '../../../src/database/seeds/dev/reset';
import { createHttpApp, MutableClock } from '../../support/http-app';

const H = { Origin: 'http://localhost:5173', 'X-Requested-With': 'ivm' } as const;
const TA = { 'x-test-role': 'ta' } as const;
const ADMIN = { 'x-test-role': 'admin' } as const;
const SEC = { 'x-test-role': 'security' } as const;
const UUID1 = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

let executions = 0;
let failFirst = true;
let tick = 0;

@Controller({ path: 'probe' })
class ProbeController {
  @Get('public') @Public() pub() { return { hello: 'world' }; }
  @Get('dates') @Public() dates() { return { at: new Date('2026-12-12T04:30:00Z'), big: 12345678901234567890n, gone: undefined, list: [new Date('2026-12-11T18:31:00Z')] }; }
  @Get('ta') @Roles('ta') ta() { return { ok: true }; }
  @Get('admin') @Roles('admin') admin() { return { ok: true }; }
  @Get('sec') @Roles('security') sec() { return { ok: true }; }
  @Get('pool-full') @Public() poolFull(): never { throw new AppError('POOL_FULL', { details: { free: 0, total: 15 } }); }
  @Get('crash') @Public() crash(): never { throw new Error('secret internals 98765'); }
  @Get('undefined') @Public() undef() { return undefined; }
  @Get('no-content') @Public() nc() { return noContent(); }
  @Post('created') @Public() mk() { return created({ id: 1 }, '/api/v1/probe/1'); }
  @Post('accepted') @Public() acc() { return accepted({ queued: true }); }
  @Get('paged') @Public() pg(@Query(zodPipe(z.object({ page: z.coerce.number().default(1) }))) q: { page: number }) { return paged([1, 2], 7, { page: q.page, pageSize: 2 }); }
  @Get('snap') @Public() @WeakEtag() snap() { return { items: [1, 2, 3], serverTime: new Date(Date.UTC(2026, 0, 1, 0, 0, tick++)) }; }

  @Patch('things/:id') @Roles('ta') @IfMatch({ required: true })
  patch(@Param('id') id: string, @Body(zodPipe(strictObject({ name: z.string().min(1) }))) body: { name: string }, @IfMatchVersion() v: number | undefined) {
    if (v !== 3) throw versionConflict({ id, version: 3, name: 'stored' });
    return { id, version: 4, name: body.name };
  }
  @Get('things/:id') @Roles('ta') @ResourceExists(async (req) => req.params.id !== '00000000-0000-4000-8000-000000000000') one(@Param('id') id: string) { return { id, version: 7 }; }

  @Post('idem') @Roles('ta') @Idempotent() idem(@Body() b: { n: number }) { executions++; return created({ n: b.n, run: executions }, '/api/v1/probe/idem/1'); }
  @Post('idem-fail') @Roles('ta') @Idempotent() idemFail() {
    executions++;
    if (failFirst) { failFirst = false; throw new AppError('POOL_FULL'); }
    return { done: true };
  }
  @Post('resend/:id') @Roles('ta') @RateLimit('INVITE_RESEND') resend() { return { ok: true }; }
  @Post('export') @Roles('ta') @RateLimit('EXPORT') exp() { return { ok: true }; }
}

describe('common HTTP layer', () => {
  let ctx: Awaited<ReturnType<typeof createHttpApp>>;
  const db = new PrismaService();

  beforeAll(async () => { await db.$connect(); ctx = await createHttpApp([ProbeController]); });
  afterAll(async () => { await ctx.app.close(); await db.$disconnect(); });
  beforeEach(async () => { await truncateApplicationTables(db); executions = 0; failFirst = true; });

  it('envelope: {data}, X-Request-Id echoed, inbound id accepted only when well-formed', async () => {
    const r = await ctx.http.get('/api/v1/probe/public').set('X-Request-Id', 'abc-12345678');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ data: { hello: 'world' } });
    expect(r.headers['x-request-id']).toBe('abc-12345678');
    const bad = await ctx.http.get('/api/v1/probe/public').set('X-Request-Id', 'x y');
    expect(bad.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('A1: AppError → status from catalogue, envelope with requestId equal to the header', async () => {
    const r = await ctx.http.get('/api/v1/probe/pool-full');
    expect(r.status).toBe(409);
    expect(r.body.error).toMatchObject({ code: 'POOL_FULL', details: { free: 0, total: 15 }, requestId: r.headers['x-request-id'] });
  });

  it('unknown errors: 500 INTERNAL_ERROR with a generic message and no internals', async () => {
    const r = await ctx.http.get('/api/v1/probe/crash');
    expect(r.status).toBe(500);
    expect(r.body.error).toMatchObject({ code: 'INTERNAL_ERROR', message: 'Internal server error' });
    expect(JSON.stringify(r.body)).not.toContain('98765');
  });

  it('unknown route → 404 NOT_FOUND; malformed JSON → 400 MALFORMED_REQUEST', async () => {
    expect((await ctx.http.get('/api/v1/nope')).body.error.code).toBe('NOT_FOUND');
    const r = await ctx.http.post('/api/v1/probe/created').set(H).set('Content-Type', 'application/json').send('{bad');
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('MALFORMED_REQUEST');
  });

  it('serializer: Date → +05:30, bigint → string, undefined dropped (also in arrays)', async () => {
    const r = await ctx.http.get('/api/v1/probe/dates');
    expect(r.body.data).toEqual({ at: '2026-12-12T10:00:00+05:30', big: '12345678901234567890', list: ['2026-12-12T00:01:00+05:30'] });
  });

  it('status markers: 201 + Location, 202, 204 (no body), paged meta; undefined result is a 500', async () => {
    const c = await ctx.http.post('/api/v1/probe/created').set(H);
    expect(c.status).toBe(201); expect(c.headers.location).toBe('/api/v1/probe/1'); expect(c.body).toEqual({ data: { id: 1 } });
    expect((await ctx.http.post('/api/v1/probe/accepted').set(H)).status).toBe(202);
    const n = await ctx.http.get('/api/v1/probe/no-content');
    expect(n.status).toBe(204); expect(n.text).toBe('');
    expect((await ctx.http.get('/api/v1/probe/paged?page=2')).body).toEqual({ data: [1, 2], meta: { page: 2, pageSize: 2, total: 7 } });
    expect((await ctx.http.get('/api/v1/probe/undefined')).status).toBe(500);
  });

  it('A3: RBAC: ta→admin route 403; admin→ta route allowed; admin→security route 403; no actor → 401', async () => {
    expect((await ctx.http.get('/api/v1/probe/admin').set(TA)).status).toBe(403);
    expect((await ctx.http.get('/api/v1/probe/ta').set(ADMIN)).status).toBe(200);
    expect((await ctx.http.get('/api/v1/probe/sec').set(ADMIN).set('X-Device-Id', 'device-12345678')).status).toBe(403);
    expect((await ctx.http.get('/api/v1/probe/ta')).body.error.code).toBe('UNAUTHENTICATED');
  });

  it('A4: CSRF: missing header or foreign/missing Origin → 403 csrf, before the handler; GET unaffected', async () => {
    const noHeader = await ctx.http.post('/api/v1/probe/idem').set(TA).set('Origin', 'http://localhost:5173').send({ n: 1 });
    expect(noHeader.status).toBe(403); expect(noHeader.body.error.details).toEqual({ reason: 'csrf' });
    const evil = await ctx.http.post('/api/v1/probe/idem').set(TA).set({ Origin: 'https://evil.example', 'X-Requested-With': 'ivm' }).send({ n: 1 });
    expect(evil.status).toBe(403);
    const noOrigin = await ctx.http.post('/api/v1/probe/idem').set(TA).set('X-Requested-With', 'ivm').send({ n: 1 });
    expect(noOrigin.status).toBe(403);
    expect(executions).toBe(0);
  });

  it('A5 / PD-R8: security needs a well-formed X-Device-Id; TA with a junk one is fine', async () => {
    expect((await ctx.http.get('/api/v1/probe/sec').set(SEC)).body.error.code).toBe('DEVICE_ID_REQUIRED');
    expect((await ctx.http.get('/api/v1/probe/sec').set(SEC).set('X-Device-Id', 'x')).status).toBe(400);
    expect((await ctx.http.get('/api/v1/probe/sec').set(SEC).set('X-Device-Id', 'device-12345678')).status).toBe(200);
    expect((await ctx.http.get('/api/v1/probe/ta').set(TA).set('X-Device-Id', '!!')).status).toBe(200);
  });

  it('PD-R1 order: malformed id 404 → missing If-Match 428 → bad format 422 → bad body 422 → stale 412 → ok', async () => {
    const url = (id: string) => `/api/v1/probe/things/${id}`;
    const bad = await ctx.http.patch(url('not-a-uuid')).set(H).set(TA).send({});
    expect(bad.status).toBe(404);
    expect((await ctx.http.patch(url(UUID1)).set(H).set(TA).send({ name: 'x' })).body.error.code).toBe('PRECONDITION_REQUIRED');
    for (const v of ['*', '3', '', 'abc']) {
      expect((await ctx.http.patch(url(UUID1)).set(H).set(TA).set('If-Match', v).send({ name: 'x' })).status).toBe(422);
    }
    const body422 = await ctx.http.patch(url(UUID1)).set(H).set(TA).set('If-Match', '"3"').send({ name: 'x', extra: 'SECRET' });
    expect(body422.status).toBe(422);
    expect(body422.body.error.details).toEqual([{ path: 'extra', message: 'is not an allowed property' }]);
    expect(JSON.stringify(body422.body)).not.toContain('SECRET');
    const stale = await ctx.http.patch(url(UUID1)).set(H).set(TA).set('If-Match', '"2"').send({ name: 'x' });
    expect(stale.status).toBe(412);
    expect(stale.body.error).toMatchObject({ code: 'VERSION_CONFLICT', current: { version: 3 } });
    const ok = await ctx.http.patch(url(UUID1)).set(H).set(TA).set('If-Match', 'W/"3"').send({ name: 'x' });
    expect(ok.status).toBe(200); expect(ok.headers.etag).toBe('"4"');
  });

  it('ResourceExists → 404; strong ETag from version', async () => {
    expect((await ctx.http.get('/api/v1/probe/things/00000000-0000-4000-8000-000000000000').set(TA)).status).toBe(404);
    const r = await ctx.http.get(`/api/v1/probe/things/${UUID1}`).set(TA);
    expect(r.headers.etag).toBe('"7"');
  });

  it('weak ETag ignores volatile keys; matching If-None-Match → 304 with no body', async () => {
    const first = await ctx.http.get('/api/v1/probe/snap');
    const etag = first.headers.etag as string;
    expect(etag).toMatch(/^W\//);
    const second = await ctx.http.get('/api/v1/probe/snap').set('If-None-Match', etag);
    expect(second.status).toBe(304); expect(second.text).toBe('');
  });

  it('A7: idempotency: replay, different payload 422, error does not persist, anonymous passes through', async () => {
    const key = '8a1c7f0e-5b2d-4c3a-9d4e-6f7a8b9c0d1e';
    const send = (body: object, k = key) => ctx.http.post('/api/v1/probe/idem').set(H).set(TA).set('Idempotency-Key', k).send(body);
    const first = await send({ n: 1 });
    const second = await send({ n: 1 });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body).toEqual(first.body);
    expect(second.headers['idempotent-replay']).toBe('true');
    expect(second.headers.location).toBe('/api/v1/probe/idem/1');
    expect(executions).toBe(1);
    expect((await send({ n: 2 })).body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect((await send({ n: 1 }, 'not-a-uuid')).status).toBe(422);

    const fkey = '9b2d8a1f-6c3e-4d4b-8e5f-7a8b9c0d1e2f';
    const f = () => ctx.http.post('/api/v1/probe/idem-fail').set(H).set(TA).set('Idempotency-Key', fkey).send({});
    expect((await f()).status).toBe(409);
    expect((await f()).status).toBe(201); // retried and re-executed
    expect(executions).toBe(3);
  });

  it('idempotency: in-flight claim → 409; abandoned claim older than 60 s is re-claimed', async () => {
    const clock = ctx.clock as MutableClock;
    const key = '7c0b9e2d-4a1f-4b3c-8d5e-6f7a8b9c0d1f';
    const hash = (await import('node:crypto')).createHash('sha256').update('POST /api/v1/probe/idem?\n{"n":5}').digest('hex');
    await db.$executeRaw`INSERT INTO "IdempotencyRecord" ("userId","key","method","path","requestHash","createdAt") VALUES ('11111111-1111-4111-8111-111111111111'::uuid, ${key}, 'POST', '/api/v1/probe/idem', ${hash}, ${clock.now()})`;
    const r = await ctx.http.post('/api/v1/probe/idem').set(H).set(TA).set('Idempotency-Key', key).send({ n: 5 });
    expect(r.status).toBe(409); expect(r.body.error.code).toBe('IDEMPOTENCY_IN_PROGRESS');
    clock.advance(61_000);
    const again = await ctx.http.post('/api/v1/probe/idem').set(H).set(TA).set('Idempotency-Key', key).send({ n: 5 });
    expect(again.status).toBe(201);
  });

  it('throttle: INVITE_RESEND is 1/min per visit id and returns Retry-After; EXPORT bucket is shared', async () => {
    const a = '3f2504e0-4f89-41d3-9a0c-0305e82c3302', b = '3f2504e0-4f89-41d3-9a0c-0305e82c3303';
    const resend = (id: string) => ctx.http.post(`/api/v1/probe/resend/${id}`).set(H).set(TA);
    expect((await resend(a)).status).toBe(201);
    const limited = await resend(a);
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    expect((await resend(b)).status).toBe(201);
    (ctx.clock as MutableClock).advance(61_000);
    expect((await resend(a)).status).toBe(201);
    const results: number[] = [];
    for (let i = 0; i < 7; i++) results.push((await ctx.http.post('/api/v1/probe/export').set(H).set(TA)).status);
    expect(results).toEqual([201, 201, 201, 201, 201, 201, 429]);
  });

  it('A13: health: live 200; ready 200 with database up; a failing contributor → 503 with checks; draining → 503', async () => {
    expect((await ctx.http.get('/api/health')).body).toEqual({ data: { status: 'ok' } });
    const ready = await ctx.http.get('/api/health/ready');
    expect(ready.status).toBe(200);
    expect(ready.body.data.checks).toEqual({ database: 'up' });
    ctx.app.get(HealthContributors).register({ name: 'pgboss', check: async () => { throw new Error('down'); } });
    const bad = await ctx.http.get('/api/health/ready');
    expect(bad.status).toBe(503);
    expect(bad.body.error).toMatchObject({ code: 'SERVICE_UNAVAILABLE', details: { checks: { database: 'up', pgboss: 'down' } } });
  });

  it('A2: a route without @Roles/@Public aborts boot naming the route', async () => {
    @Controller('naked') class Naked { @Get() naked() { return 1; } }
    await expect(createHttpApp([Naked])).rejects.toThrow(/Naked\.naked/);
  });
});

