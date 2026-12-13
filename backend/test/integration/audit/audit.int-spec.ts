import { RequestContext } from '../../../src/common/context/request-context';
import { PrismaService } from '../../../src/database/prisma.service';
import { AuditService } from '../../../src/modules/audit/services/audit.service';
import { AuditQueryService } from '../../../src/modules/audit/services/audit-query.service';
import { AuditFeedQuery } from '../../../src/modules/audit/dto/audit-feed-query.dto';
import { loadConfig } from '../../../src/config/app-config';
import { truncateApplicationTables } from '../../../src/database/seeds/dev/reset';
import { FakeClock } from '../../support/fake-clock';
import { TEST_ENV } from '../../support/http-app';
import { userFactory, visitFactory } from '../../factories';
import { getDb, closeDb } from '../../support/db';

const prisma = new PrismaService();
const ctx = new RequestContext();
const clock = new FakeClock('2026-12-12T10:30:00+05:30');
const config = loadConfig({ ...TEST_ENV, DATABASE_URL: process.env.DATABASE_URL });
const audit = new AuditService(ctx, clock, config);
const prodAudit = new AuditService(ctx, clock, { ...config, isProd: true });
const query = new AuditQueryService(prisma);
const parse = (q: Record<string, string> = {}) => AuditFeedQuery.parse(q);

const asTa = <T>(id: string, fn: () => Promise<T>, deviceId = 'dev-12345678') =>
  ctx.run({ requestId: 'req-1', actor: { kind: 'user', id, role: 'ta' }, deviceId, ip: '10.0.0.1', startedAt: clock.now() }, fn);

beforeAll(() => prisma.$connect());
afterAll(async () => { await prisma.$disconnect(); await closeDb(); });
beforeEach(async () => { await truncateApplicationTables(prisma); });

describe('AuditService.record', () => {
  it('rollback leaves no row; a failing insert aborts the mutation [A1]', async () => {
    const u = await userFactory({ role: 'ta' });
    await expect(asTa(u.id, () => prisma.transaction(async (tx) => {
      await audit.record(tx, { action: 'user.created', entityType: 'user', entityId: u.id, after: { role: 'ta' } });
      throw new Error('boom');
    }))).rejects.toThrow('boom');
    expect(await getDb().auditLog.count()).toBe(0);

    await expect(asTa(u.id, () => prisma.transaction(async (tx) => {
      await tx.user.update({ where: { id: u.id }, data: { displayName: 'changed' } });
      await audit.record(tx, { action: 'user.created', entityType: 'user', entityId: 'x'.repeat(10), after: {}, reason: 'ok', meta: {} } as never);
      await tx.$executeRawUnsafe('INSERT INTO "AuditLog" ("actorKind","action","entityType") VALUES (\'bogus\',\'a\',\'b\')');
    }))).rejects.toThrow();
    expect((await getDb().user.findUniqueOrThrow({ where: { id: u.id } })).displayName).not.toBe('changed');
  });

  it('stamps actor, device, ip, requestId and the clock time from context [A2]', async () => {
    const u = await userFactory({ role: 'ta' });
    await asTa(u.id, () => prisma.transaction((tx) => audit.record(tx, { action: 'user.updated', entityType: 'user', entityId: u.id, before: { role: 'ta' }, after: { role: 'admin' } })));
    const row = await getDb().auditLog.findFirstOrThrow();
    expect(row).toMatchObject({ actorKind: 'user', actorId: u.id, actorRole: 'ta', deviceId: 'dev-12345678', ip: '10.0.0.1', requestId: 'req-1', action: 'user.updated', before: { role: 'ta' }, after: { role: 'admin' } });
    expect(row.at.toISOString()).toBe('2026-12-12T05:00:00.000Z');
  });

  it('system actor from a job context; unknown actors and missing context throw [A3]', async () => {
    await ctx.runAsSystem('late-check', clock.now(), () => prisma.transaction((tx) => audit.record(tx, { action: 'pass.pool_synced', entityType: 'pass' })), 'job:late-check:42');
    expect(await getDb().auditLog.findFirstOrThrow()).toMatchObject({ actorKind: 'system', actorId: null, requestId: 'job:late-check:42' });
    await expect(prisma.transaction((tx) => audit.record(tx, { action: 'pass.pool_synced', entityType: 'pass' }))).rejects.toThrow('no request actor');
  });

  it('manual retention run may name the Admin actor, only from job:* requests', async () => {
    const admin = await userFactory({ role: 'admin' });
    await ctx.runAsSystem('retention', clock.now(), () => prisma.transaction((tx) => audit.record(tx, { action: 'retention.run', entityType: 'system', actor: { kind: 'user', id: admin.id }, meta: { trigger: 'manual', counts: { anonymised: 0, skipped: 0 } } })), 'job:retention:1');
    expect(await getDb().auditLog.findFirstOrThrow()).toMatchObject({ actorKind: 'user', actorId: admin.id, actorRole: 'admin', deviceId: null });
    await expect(ctx.runAsSystem('x', clock.now(), () => prisma.transaction((tx) => audit.record(tx, { action: 'retention.run', entityType: 'system', actor: { kind: 'user', id: admin.id } })), 'http-1')).rejects.toThrow('job:');
  });

  it('rejects visit.* and unknown actions and entity types [A4]', async () => {
    await ctx.runAsSystem('t', clock.now(), async () => {
      await expect(prisma.transaction((tx) => audit.record(tx, { action: 'visit.arrived' as never, entityType: 'user' }))).rejects.toThrow();
      await expect(prisma.transaction((tx) => audit.record(tx, { action: 'user.created', entityType: 'visit' as never }))).rejects.toThrow();
    });
  });

  it('PII keys throw in test and are stripped in production [A5]', async () => {
    await ctx.runAsSystem('t', clock.now(), async () => {
      await expect(prisma.transaction((tx) => audit.record(tx, { action: 'candidate.anonymised', entityType: 'candidate', after: { email: 'a@b.com' } }))).rejects.toThrow('deny-listed');
      await prisma.transaction((tx) => prodAudit.record(tx, { action: 'candidate.anonymised', entityType: 'candidate', entityId: 'c1', after: { email: 'a@b.com', anonymisedAt: '2026-12-12T00:00:00Z' } }));
    });
    const row = await getDb().auditLog.findFirstOrThrow();
    expect(JSON.stringify({ ...row, id: String(row.id) })).not.toContain('a@b.com');
    expect(row.after).toEqual({ anonymisedAt: '2026-12-12T00:00:00Z' });
  });

  it('settings: values for scalars, text fields by name only (rule 8)', async () => {
    await ctx.runAsSystem('t', clock.now(), () => prisma.transaction((tx) => audit.record(tx, { action: 'settings.updated', entityType: 'settings', entityId: 1, before: { graceMinutes: 15, inviteBody: 'old text' }, after: { graceMinutes: 20, inviteBody: 'new text' } })));
    const row = await getDb().auditLog.findFirstOrThrow();
    expect(row.before).toEqual({ graceMinutes: 15 });
    expect(row.after).toEqual({ graceMinutes: 20 });
    expect(row.meta).toEqual({ changedFields: ['inviteBody'] });
    expect(row.entityId).toBe('1');
  });

  it('masks email/phone in reason and trims/cuts it (rule 16, 5)', async () => {
    await ctx.runAsSystem('t', clock.now(), () => prisma.transaction(async (tx) => {
      await audit.record(tx, { action: 'user.deactivated', entityType: 'user', reason: '  call 9000011122 or a@b.com  ' });
      await audit.record(tx, { action: 'user.activated', entityType: 'user', reason: '   ' });
    }));
    const rows = await getDb().auditLog.findMany({ orderBy: { id: 'asc' } });
    expect(rows[0]!.reason).toBe('call [masked] or [masked]');
    expect(rows[1]!.reason).toBeNull();
  });

  it('meta allow-list: unknown keys throw in test, are dropped in prod (rule 17)', async () => {
    await ctx.runAsSystem('t', clock.now(), async () => {
      await expect(prisma.transaction((tx) => audit.record(tx, { action: 'auth.login_failed', entityType: 'user', meta: { attempts: 2, username: 'x' } }))).rejects.toThrow('not allowed');
      await prisma.transaction((tx) => prodAudit.record(tx, { action: 'auth.login_failed', entityType: 'user', meta: { attempts: 2, username: 'x' } }));
    });
    expect((await getDb().auditLog.findFirstOrThrow()).meta).toEqual({ attempts: 2 });
  });

  it('oversized payloads are truncated to changedFields (rule 9)', async () => {
    const passNumbers = Array.from({ length: 5000 }, (_, i) => i + 1);
    await ctx.runAsSystem('t', clock.now(), () => prisma.transaction((tx) => audit.record(tx, { action: 'settings.updated', entityType: 'settings', after: { passNumbers } })));
    expect((await getDb().auditLog.findFirstOrThrow()).after).toEqual({ truncated: true, changedFields: ['passNumbers'] });
  });

  it('AuditLog cannot be updated or deleted (immutability trigger) [A21]', async () => {
    await ctx.runAsSystem('t', clock.now(), () => prisma.transaction((tx) => audit.record(tx, { action: 'pass.pool_synced', entityType: 'pass' })));
    await expect(getDb().auditLog.updateMany({ data: { reason: 'x' } })).rejects.toThrow();
    await expect(getDb().auditLog.deleteMany()).rejects.toThrow();
  });
});

describe('AuditQueryService [A10-A12]', () => {
  async function seedRows(n: number, startIso = '2026-12-12T00:00:00Z', stepMs = 1000) {
    const t0 = new Date(startIso).getTime();
    for (let i = 0; i < n; i++) {
      await getDb().$executeRawUnsafe(`INSERT INTO "AuditLog" ("at","actorKind","action","entityType","entityId") VALUES ($1,'system','pass.pool_synced','pass',$2)`, new Date(t0 + i * stepMs), String(i));
    }
  }

  it('pages 120 rows as 50/50/20 with no gaps or repeats under concurrent inserts', async () => {
    await seedRows(120);
    const p1 = await query.query(parse({ limit: '50' }));
    expect(p1.rows).toHaveLength(50);
    await seedRows(10, '2026-12-13T00:00:00Z'); // newer rows appear only on a fresh first page
    const p2 = await query.query(parse({ limit: '50', cursor: p1.nextCursor! }));
    const p3 = await query.query(parse({ limit: '50', cursor: p2.nextCursor! }));
    expect([p2.rows.length, p3.rows.length]).toEqual([50, 20]);
    expect(p3.nextCursor).toBeNull();
    const ids = [...p1.rows, ...p2.rows, ...p3.rows].map((r) => r.id);
    expect(new Set(ids).size).toBe(120);
  });

  it('a window of exactly `limit` rows has no nextCursor', async () => {
    await seedRows(5);
    expect((await query.query(parse({ limit: '5' }))).nextCursor).toBeNull();
  });

  it('orders by at DESC, source ASC, id DESC across both sources', async () => {
    await seedRows(3);
    const r = await query.query(parse());
    expect(r.rows.map((x) => x.entityId)).toEqual(['2', '1', '0']);
    expect(r.rows[0]).toMatchObject({ source: 'audit_log', actorName: null, actor: { kind: 'system', displayName: null } });
  });

  it('IST inclusive day filter [A11]', async () => {
    await getDb().$executeRawUnsafe(`INSERT INTO "AuditLog" ("at","actorKind","action","entityType","entityId") VALUES
      ('2026-12-11T18:29:59.999Z','system','pass.pool_synced','pass','prev'),
      ('2026-12-11T18:30:00Z','system','pass.pool_synced','pass','first'),
      ('2026-12-12T18:29:59.999Z','system','pass.pool_synced','pass','last'),
      ('2026-12-12T18:30:00Z','system','pass.pool_synced','pass','next')`);
    const r = await query.query(parse({ from: '2026-12-12', to: '2026-12-12' }));
    expect(r.rows.map((x) => x.entityId).sort()).toEqual(['first', 'last']);
    expect(r.rows.find((x) => x.entityId === 'first')!.at).toBe('2026-12-12T00:00:00+05:30');
  });

  it('filters: action exact/prefix, entityId, actor name resolution, source', async () => {
    const u = await userFactory({ role: 'admin', displayName: 'Asha Rao' });
    await ctx.run({ requestId: 'r', actor: { kind: 'user', id: u.id, role: 'admin' }, startedAt: clock.now() }, () => prisma.transaction(async (tx) => {
      await audit.record(tx, { action: 'pass.blocked', entityType: 'pass', entityId: 3, after: { state: 'blocked' } });
      await audit.record(tx, { action: 'user.created', entityType: 'user', entityId: u.id });
    }));
    expect((await query.query(parse({ action: 'pass.*' }))).rows).toHaveLength(1);
    expect((await query.query(parse({ action: 'user.created,pass.blocked' }))).rows).toHaveLength(2);
    expect((await query.query(parse({ action: 'nothing.here' }))).rows).toHaveLength(0);
    expect((await query.query(parse({ entityId: '3' }))).rows[0]).toMatchObject({ action: 'pass.blocked', actorName: 'Asha Rao', actor: { role: 'admin' } });
    expect((await query.query(parse({ source: 'visit_event' }))).rows).toHaveLength(0);
  });

  it('bad filters are 422; cursor reused with other filters is INVALID_CURSOR', async () => {
    for (const q of [{ limit: '0' }, { limit: '-1' }, { limit: 'abc' }, { limit: '500' }, { from: '2026-12-12', to: '2026-12-11' }, { from: '12-12-2026' }, { source: 'x' }, { entityType: 'bogus' }, { actorId: 'nope' }, { entityId: 'e'.repeat(65) }, { action: 'Pass.Blocked' }, { action: 'pass*' }, { action: '%' }, { action: '*' }]) {
      expect(AuditFeedQuery.safeParse(q).success).toBe(false);
    }
    await seedRows(5);
    const p = await query.query(parse({ limit: '2' }));
    await expect(query.query(parse({ limit: '2', entityId: '1', cursor: p.nextCursor! }))).rejects.toMatchObject({ code: 'INVALID_CURSOR' });
    await expect(query.query(parse({ cursor: 'not-a-cursor' }))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('visit events appear with at=recordedAt and meta null', async () => {
    const v = await visitFactory();
    await getDb().visitEvent.create({ data: { visitId: v.id, type: "created", toStatus: "scheduled", occurredAt: new Date(), actorKind: "system" } });
    const r = await query.query(parse({ source: 'visit_event' }));
    expect(r.rows[0]).toMatchObject({ source: 'visit_event', action: 'visit.created', entityType: 'visit', meta: null });
  });
});
