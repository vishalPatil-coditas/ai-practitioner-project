import { Prisma, PrismaClient } from '@prisma/client';
import { classifyPrismaError } from '../../../src/database/prisma-errors';
import { versionedWhere, bumpVersion } from '../../../src/database/versioning';
import { truncateApplicationTables } from '../../../src/database/seeds/dev/reset';

const db = new PrismaClient();
afterAll(() => db.$disconnect());
beforeEach(() => truncateApplicationTables(db));

const q = <T>(s: Prisma.Sql) => db.$queryRaw<T[]>(s);
let n = 0;
const uniq = () => `${Date.now()}${n++}`;

async function mkRequirement() {
  return db.jobRequirement.create({ data: { code: `R${uniq()}`.slice(0, 20), title: 't' } });
}
async function mkCandidate() {
  return db.candidate.create({ data: { name: 'C', email: `c${uniq()}@example.test` } });
}
async function mkVisit(over: Partial<Prisma.VisitUncheckedCreateInput> = {}) {
  const [r, c] = await Promise.all([mkRequirement(), mkCandidate()]);
  return db.visit.create({
    data: { candidateId: c.id, requirementId: r.id, visitDate: new Date('2026-12-14'), slotStart: new Date('2026-12-14T04:30:00Z'), ...over },
  });
}

describe('catalogue [A1, A13]', () => {
  it('has 16 tables and 16 enums', async () => {
    const t = await q<{ c: bigint }>(Prisma.sql`SELECT count(*) c FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name <> '_prisma_migrations'`);
    expect(Number(t[0]!.c)).toBe(16);
    const e = await q<{ c: bigint }>(Prisma.sql`SELECT count(*) c FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typtype='e'`);
    expect(Number(e[0]!.c)).toBe(16);
  });

  it('has every hand-written object of root §3.3', async () => {
    const idx = (await q<{ indexname: string }>(Prisma.sql`SELECT indexname FROM pg_indexes WHERE schemaname='public'`)).map((r) => r.indexname);
    for (const name of ['uq_visit_candidate_date', 'uq_visit_date_phone', 'idx_visit_ready_queue', 'idx_visit_late_scan', 'idx_visit_invite_problem', 'idx_candidate_name_trgm', 'idx_candidate_phone_trgm', 'idx_alert_open', 'VisitEvent_recordedAt_idx']) {
      expect(idx).toContain(name);
    }
    const chk = (await q<{ conname: string }>(Prisma.sql`SELECT conname FROM pg_constraint WHERE contype='c'`)).map((r) => r.conname);
    for (const name of ['chk_visit_inside', 'chk_visit_waiting', 'chk_visit_exited', 'chk_visit_ready', 'chk_visit_lba', 'chk_pass_state', 'chk_settings']) expect(chk).toContain(name);
    const trg = (await q<{ tgname: string }>(Prisma.sql`SELECT tgname FROM pg_trigger WHERE NOT tgisinternal`)).map((r) => r.tgname);
    expect(trg).toEqual(expect.arrayContaining(['trg_auditlog_immutable', 'trg_visitevent_immutable']));
    const ext = (await q<{ extname: string }>(Prisma.sql`SELECT extname FROM pg_extension`)).map((r) => r.extname);
    expect(ext).toEqual(expect.arrayContaining(['pg_trgm', 'pgcrypto']));
  });

  it('every uuid PK column defaults to gen_random_uuid() and raw inserts omit id', async () => {
    const rows = await q<{ table_name: string; column_default: string | null }>(Prisma.sql`
      SELECT c.table_name, c.column_default FROM information_schema.columns c
      WHERE c.table_schema='public' AND c.column_name='id' AND c.data_type='uuid'`);
    expect(rows.length).toBe(11);
    for (const r of rows) expect(r.column_default).toContain('gen_random_uuid()');
    await db.$executeRaw(Prisma.sql`INSERT INTO "IdempotencyRecord" ("userId","key","method","path","requestHash") VALUES (gen_random_uuid(),'k','POST','/x','h')`);
    expect(await db.idempotencyRecord.count()).toBe(1);
  });
});

describe('CHECK constraints [A2, A4, A5]', () => {
  const fails = async (p: Promise<unknown>, constraint: string) => {
    const err = await p.then(() => null, (e: unknown) => e);
    expect(err).not.toBeNull();
    expect(classifyPrismaError(err)).toMatchObject({ kind: 'check', constraint });
  };

  it('rejects inside without a pass number', async () => {
    await fails(mkVisit({ status: 'inside', admittedAt: new Date() }), 'chk_visit_inside');
  });
  it('rejects arrived_waiting without arrivedAt, exited without exitedAt', async () => {
    await fails(mkVisit({ status: 'arrived_waiting' }), 'chk_visit_waiting');
    await fails(mkVisit({ status: 'exited' }), 'chk_visit_exited');
  });
  it('rejects ready without readyAt and leftBeforeAdmit unless exited', async () => {
    await fails(mkVisit({ ready: true }), 'chk_visit_ready');
    await fails(mkVisit({ leftBeforeAdmit: true }), 'chk_visit_lba');
  });
  it('rejects in_use pass without holder and blocked without reason', async () => {
    await fails(db.pass.create({ data: { number: 1, state: 'in_use' } }), 'chk_pass_state');
    await fails(db.pass.create({ data: { number: 2, state: 'blocked' } }), 'chk_pass_state');
  });
  it('chk_settings rejects id=2, empty pool, passesFullAlertMinutes out of 1–240', async () => {
    const base = { officeName: 'o', officeAddress: 'a', reportingInstructions: 'r', privacyNotice: 'p', inviteSubject: 's', inviteBody: 'b', cancellationSubject: 's', cancellationBody: 'b' };
    await fails(db.settings.create({ data: { ...base, id: 2, passNumbers: [1] } }), 'chk_settings');
    await fails(db.settings.create({ data: { ...base, id: 1, passNumbers: [] } }), 'chk_settings');
    await fails(db.settings.create({ data: { ...base, id: 1, passNumbers: [1], passesFullAlertMinutes: 241 } }), 'chk_settings');
    await fails(db.settings.create({ data: { ...base, id: 1, passNumbers: [1], passesFullAlertMinutes: 0 } }), 'chk_settings');
  });
});

describe('uniqueness [A3, A15]', () => {
  const sameDay = (candidateId: string, requirementId: string, over: Partial<Prisma.VisitUncheckedCreateInput> = {}) =>
    db.visit.create({ data: { candidateId, requirementId, visitDate: new Date('2026-12-14'), slotStart: new Date('2026-12-14T04:30:00Z'), ...over } });

  it('second active visit for one candidate/day fails; allowed after the first is cancelled', async () => {
    const [r, c] = await Promise.all([mkRequirement(), mkCandidate()]);
    const first = await sameDay(c.id, r.id);
    const err = await sameDay(c.id, r.id).then(() => null, (e: unknown) => e);
    expect(classifyPrismaError(err)).toMatchObject({ kind: 'unique' });
    expect(classifyPrismaError(err)).toEqual({ kind: 'unique', constraint: 'uq_visit_candidate_date' });
    await db.visit.update({ where: { id: first.id }, data: { status: 'cancelled' } });
    await expect(sameDay(c.id, r.id)).resolves.toBeDefined();
  });

  it('same date + phoneE164 fails for different candidates; ok when first cancelled or phone NULL', async () => {
    const r = await mkRequirement();
    const [c1, c2, c3] = await Promise.all([mkCandidate(), mkCandidate(), mkCandidate()]);
    const first = await sameDay(c1.id, r.id, { phoneE164: '+919000000001' });
    const err = await sameDay(c2.id, r.id, { phoneE164: '+919000000001' }).then(() => null, (e: unknown) => e);
    expect(classifyPrismaError(err)).toEqual({ kind: 'unique', constraint: 'uq_visit_date_phone' });
    await db.visit.update({ where: { id: first.id }, data: { status: 'rescheduled' } });
    await expect(sameDay(c2.id, r.id, { phoneE164: '+919000000001' })).resolves.toBeDefined();
    await expect(sameDay(c3.id, r.id, { phoneE164: null })).resolves.toBeDefined();
  });

  it('parallel same-phone creates: exactly one wins', async () => {
    const r = await mkRequirement();
    const cs = await Promise.all(Array.from({ length: 6 }, mkCandidate));
    const results = await Promise.allSettled(cs.map((c) => sameDay(c.id, r.id, { phoneE164: '+919000000042' })));
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
  });

  it('Pass.currentVisitId is unique', async () => {
    const v = await mkVisit({ status: 'inside', admittedAt: new Date(), passNumber: 1 });
    await db.pass.create({ data: { number: 1, state: 'in_use', currentVisitId: v.id } });
    const err = await db.pass.create({ data: { number: 2, state: 'in_use', currentVisitId: v.id } }).then(() => null, (e: unknown) => e);
    expect(classifyPrismaError(err).kind).toBe('unique');
  });
});

describe('audit immutability [A16]', () => {
  it('AuditLog rejects UPDATE and DELETE', async () => {
    await db.auditLog.create({ data: { actorKind: 'system', action: 'x.y', entityType: 'system' } });
    const u = await db.$executeRaw`UPDATE "AuditLog" SET "action"='z'`.then(() => null, (e: unknown) => e);
    expect(String((u as Error).message)).toContain('audit_immutable');
    const d = await db.$executeRaw`DELETE FROM "AuditLog"`.then(() => null, (e: unknown) => e);
    expect(String((d as Error).message)).toContain('audit_immutable');
  });

  it('VisitEvent: DELETE and non-scrub UPDATE rejected, reason/data scrub allowed, TRUNCATE works', async () => {
    const v = await mkVisit();
    const ev = await db.visitEvent.create({ data: { visitId: v.id, type: 'created', occurredAt: new Date(), actorKind: 'system', reason: 'x', data: { a: 1 } } });
    const del = await db.$executeRaw`DELETE FROM "VisitEvent"`.then(() => null, (e: unknown) => e);
    expect(String((del as Error).message)).toContain('audit_immutable');
    const bad = await db.$executeRaw`UPDATE "VisitEvent" SET "type"='updated' WHERE id=${ev.id}`.then(() => null, (e: unknown) => e);
    expect(String((bad as Error).message)).toContain('audit_immutable');
    await expect(db.$executeRaw`UPDATE "VisitEvent" SET "reason"=NULL, "data"=NULL WHERE id=${ev.id}`).resolves.toBe(1);
    await expect(truncateApplicationTables(db)).resolves.toBeUndefined();
  });
});

describe('audit_feed view [C8, A10]', () => {
  it('exposes the columns in order and unions both sources with at = recordedAt', async () => {
    const cols = await q<{ column_name: string }>(Prisma.sql`SELECT column_name FROM information_schema.columns WHERE table_name='audit_feed' ORDER BY ordinal_position`);
    expect(cols.map((c) => c.column_name)).toEqual(['source', 'id', 'at', 'actorKind', 'actorId', 'actorRole', 'deviceId', 'action', 'entityType', 'entityId', 'before', 'after', 'reason', 'meta']);
    const v = await mkVisit();
    await db.auditLog.create({ data: { actorKind: 'system', action: 'user.created', entityType: 'user' } });
    const ev = await db.visitEvent.create({ data: { visitId: v.id, type: 'created', occurredAt: new Date('2020-01-01T00:00:00Z'), actorKind: 'system' } });
    const rows = await q<{ source: string; action: string; at: Date }>(Prisma.sql`SELECT source, action, at FROM audit_feed ORDER BY source`);
    expect(rows.map((r) => [r.source, r.action])).toEqual([['audit_log', 'user.created'], ['visit_event', 'visit.created']]);
    expect(rows[1]!.at.getTime()).toBe(ev.recordedAt.getTime());
  });
});

describe('versioning [A8]', () => {
  it('stale version updates 0 rows and leaves the row unchanged', async () => {
    const r = await mkRequirement();
    const stale = await db.jobRequirement.updateMany({ where: versionedWhere(r.id, 99), data: { title: 'x', ...bumpVersion } });
    expect(stale.count).toBe(0);
    const ok = await db.jobRequirement.updateMany({ where: versionedWhere(r.id, 1), data: { title: 'x', ...bumpVersion } });
    expect(ok.count).toBe(1);
    expect((await db.jobRequirement.findUniqueOrThrow({ where: { id: r.id } })).version).toBe(2);
  });
});
