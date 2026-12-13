import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Clock, CommonModule, EventBus, RequestContext } from '../../../src/common';
import { loadConfig } from '../../../src/config/app-config';
import { SettingsService } from '../../../src/config/settings.service';
import { DatabaseModule, PrismaService } from '../../../src/database';
import { GateModule, GateService, PassQueryService, PassService, takePoolLock } from '../../../src/modules/gate';
import { SchedulingModule } from '../../../src/modules/scheduling';
import { candidateFactory, requirementFactory, userFactory } from '../../factories';
import { assertPoolInvariants } from '../../support/assert-db';
import { closeDb, getDb, resetDb } from '../../support/db';
import { FakeClock } from '../../support/fake-clock';
import { TEST_ENV } from '../../support/http-app';

let gate: GateService;
let passes: PassService;
let pq: PassQueryService;
let prisma: PrismaService;
let ctx: RequestContext;
let bus: EventBus;
let clock: FakeClock;
let closeApp: () => Promise<void>;
let guard: { id: string };
let req: { id: string };
let phone = 0;

/** Everything a guard would do runs inside a request context with an actor. */
const asGuard = <T>(fn: () => Promise<T>) => ctx.run({ requestId: 'req-gate-1', actor: { kind: 'user', id: guard.id, role: 'security' }, deviceId: 'device-12345678', startedAt: clock.now() }, fn);
const admit = (id: string, passNumber: number, o: object = {}) => asGuard(() => gate.admit(id, { passNumber, ...o }));
const exit = (id: string, passOutcome: 'returned' | 'not_returned' | 'lost', o: object = {}) => asGuard(() => gate.exit(id, { passOutcome, ...o }));

/** An arrived, ready visit for today (Sat 2026-12-12, 10:00 IST). */
async function waiting(over: Record<string, unknown> = {}) {
  const c = await candidateFactory({ phone: `+91900${String(1000000 + ++phone)}` });
  const arrived = new Date('2026-12-12T04:20:00Z');
  const v = await getDb().visit.create({
    data: {
      candidateId: c.id, requirementId: req.id, visitDate: new Date('2026-12-12'), slotStart: new Date('2026-12-12T04:00:00Z'), phoneE164: c.phone,
      status: 'arrived_waiting', arrivedAt: arrived, firstArrivedAt: arrived, ready: true, readyAt: arrived, qrToken: `qr-${phone}-${Math.random().toString(36).slice(2)}`,
      ...over,
    },
  });
  await getDb().visitEvent.create({ data: { visitId: v.id, type: 'arrived', fromStatus: 'scheduled', toStatus: 'arrived_waiting', occurredAt: arrived, actorKind: 'system' } });
  return v;
}

beforeAll(async () => {
  await resetDb();
  const config = loadConfig({ ...TEST_ENV, DATABASE_URL: process.env.DATABASE_URL });
  clock = new FakeClock('2026-12-12T10:00:00+05:30');
  @Global()
  @Module({ providers: [{ provide: 'APP_CONFIG', useValue: config }, SettingsService], exports: ['APP_CONFIG', SettingsService] })
  class TestConfig {}
  @Module({ imports: [TestConfig, DatabaseModule, CommonModule, SchedulingModule, GateModule] })
  class Root {}
  const mod = await Test.createTestingModule({ imports: [Root] }).overrideProvider(Clock).useValue(clock).compile();
  const app = mod.createNestApplication();
  await app.init();
  gate = app.get(GateService); passes = app.get(PassService); pq = app.get(PassQueryService); prisma = app.get(PrismaService); ctx = app.get(RequestContext); bus = app.get(EventBus);
  closeApp = () => app.close();
});
afterAll(async () => { await closeApp(); await closeDb(); });
async function fresh() {
  await resetDb();
  await getDb().user.deleteMany();
  clock.set('2026-12-12T10:00:00+05:30');
  guard = await userFactory({ role: 'security' });
  req = await requirementFactory();
}
beforeEach(fresh);

describe('admit', () => {
  it('admits on a free pass: inside, pass in_use at the frozen time, ready cleared, one admitted event, one pass.assigned audit row [AC7, AC28]', async () => {
    const v = await waiting();
    const dto = await admit(v.id, 4);
    expect(dto).toMatchObject({ status: 'inside', passNumber: 4, currentPassNumber: 4, ready: false, version: v.version + 1 });
    const pass = await getDb().pass.findUniqueOrThrow({ where: { number: 4 } });
    expect(pass).toMatchObject({ state: 'in_use', currentVisitId: v.id, version: 2 });
    expect(pass.assignedAt).toEqual(new Date('2026-12-12T04:30:00Z'));
    expect(pass.stateChangedAt).toEqual(new Date('2026-12-12T04:30:00Z'));
    expect(await getDb().visitEvent.count({ where: { visitId: v.id, type: 'admitted' } })).toBe(1);
    expect(await getDb().auditLog.count({ where: { action: 'pass.assigned', entityId: '4' } })).toBe(1);
    expect((await getDb().visit.findUniqueOrThrow({ where: { id: v.id } })).totalWaitSec).toBe(600);
    await bus.idle();
    expect(await pq.summary()).toEqual({ total: 15, inUse: 1, free: 14, blocked: 0 });
    await assertPoolInvariants();
  });

  it('a failure at the pass step leaves the visit untouched: no event, no audit row, same version [AC12]', async () => {
    const v = await waiting();
    await expect(admit(v.id, 99)).rejects.toMatchObject({ code: 'PASS_INVALID' });
    const row = await getDb().visit.findUniqueOrThrow({ where: { id: v.id } });
    expect(row).toMatchObject({ status: 'arrived_waiting', version: v.version, ready: true, passNumber: null });
    expect(await getDb().visitEvent.count({ where: { visitId: v.id, type: 'admitted' } })).toBe(0);
    expect(await getDb().auditLog.count({ where: { action: 'pass.assigned' } })).toBe(0);
  });

  it('classifies pass errors: invalid, blocked, in use; visit-side errors take precedence', async () => {
    await getDb().pass.update({ where: { number: 2 }, data: { state: 'blocked', blockedReason: 'lost' } });
    await getDb().pass.update({ where: { number: 3 }, data: { active: false } });
    const a = await waiting();
    await expect(admit(a.id, 2)).rejects.toMatchObject({ code: 'PASS_BLOCKED' });
    await expect(admit(a.id, 3)).rejects.toMatchObject({ code: 'PASS_INVALID' });
    await admit(a.id, 5);
    const b = await waiting();
    await expect(admit(b.id, 5)).rejects.toMatchObject({ code: 'PASS_IN_USE' });
    const notReady = await waiting({ ready: false });
    await expect(admit(notReady.id, 6)).rejects.toMatchObject({ code: 'NOT_READY_TO_ADMIT' });
    await expect(admit(a.id, 6)).rejects.toMatchObject({ code: 'INVALID_TRANSITION', details: { status: 'inside' } });
    const tomorrow = await waiting({ visitDate: new Date('2026-12-13') });
    await expect(admit(tomorrow.id, 6)).rejects.toMatchObject({ code: 'VISIT_NOT_TODAY' });
    await expect(admit(b.id, 6, { expectedVersion: 99 })).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
  });

  it('lowering N below occupancy: admits get POOL_FULL until in_use < N [E8, AC8]', async () => {
    const inside = [];
    for (let n = 1; n <= 5; n++) inside.push(await waiting());
    for (let n = 1; n <= 5; n++) await admit(inside[n - 1]!.id, n);
    await getDb().$executeRaw`UPDATE "Settings" SET "passNumbers" = ARRAY[1,2,3] WHERE "id" = 1`;
    await asGuard(() => prisma.transaction(async (tx) => { await takePoolLock(tx); await passes.syncPassNumbers(tx, [1, 2, 3], clock.now()); }));
    expect(await getDb().pass.findMany({ where: { active: false }, select: { number: true }, orderBy: { number: 'asc' } })).toHaveLength(12); // 4..15
    const w = await waiting();
    await expect(admit(w.id, 6)).rejects.toMatchObject({ code: 'PASS_INVALID' }); // 6 removed
    await getDb().pass.update({ where: { number: 6 }, data: { active: true } });
    await expect(admit(w.id, 6)).rejects.toMatchObject({ code: 'POOL_FULL', details: { total: 3 } });
    await exit(inside[0]!.id, 'returned');
    await exit(inside[1]!.id, 'returned');
    await expect(admit(w.id, 6)).rejects.toMatchObject({ code: 'POOL_FULL' }); // 3 still in use (3,4,5)
    await exit(inside[2]!.id, 'returned');
    await expect(admit(w.id, 6)).resolves.toMatchObject({ status: 'inside' }); // 2 in use < 3
  });
});

describe('atomic allocation under contention [N3]', () => {
  const outcomes = async (calls: Promise<unknown>[]) => (await Promise.allSettled(calls)).map((r) => (r.status === 'fulfilled' ? 'ok' : (r.reason as { code?: string }).code ?? 'ERR'));

  it('C1: 30 ready visits, 30 parallel admits with distinct numbers 1–30 (only 1–15 exist): exactly 15 succeed', async () => {
    for (let round = 0; round < 3; round++) {
      await fresh();
      const vs = [];
      for (let i = 0; i < 30; i++) vs.push(await waiting());
      const res = await outcomes(vs.map((v, i) => admit(v.id, i + 1)));
      expect(res.filter((r) => r === 'ok')).toHaveLength(15);
      expect(res.filter((r) => r !== 'ok').every((r) => r === 'PASS_INVALID' || r === 'POOL_FULL')).toBe(true);
      await assertPoolInvariants();
      expect(await getDb().pass.count({ where: { state: 'in_use' } })).toBe(15);
    }
  }, 60_000);

  it('C2: 20 visits all admitted with the same pass: exactly one succeeds, the rest PASS_IN_USE', async () => {
    const vs = [];
    for (let i = 0; i < 20; i++) vs.push(await waiting());
    const res = await outcomes(vs.map((v) => admit(v.id, 7)));
    expect(res.filter((r) => r === 'ok')).toHaveLength(1);
    expect(res.filter((r) => r === 'PASS_IN_USE')).toHaveLength(19);
    await assertPoolInvariants();
  });

  it('C3: one visit admitted twice in parallel: one success, one INVALID_TRANSITION, one admitted event', async () => {
    const v = await waiting();
    const res = await outcomes([admit(v.id, 1), admit(v.id, 2)]);
    expect([...res].sort()).toEqual(['INVALID_TRANSITION', 'ok']);
    expect(await getDb().visitEvent.count({ where: { visitId: v.id, type: 'admitted' } })).toBe(1);
    expect(await getDb().pass.count({ where: { state: 'in_use' } })).toBe(1);
    await assertPoolInvariants();
  });

  it('C5/C6: admit racing exit of the same pass, and syncPassNumbers racing admits, never double-assign or use a deactivated pass', async () => {
    const holder = await waiting();
    await admit(holder.id, 1);
    const next = await waiting();
    const r1 = await outcomes([exit(holder.id, 'returned'), admit(next.id, 1)]);
    expect(r1[0]).toBe('ok');
    expect(['ok', 'PASS_IN_USE']).toContain(r1[1]);
    await assertPoolInvariants();

    await fresh();
    const vs = [];
    for (let i = 0; i < 6; i++) vs.push(await waiting());
    const sync = asGuard(() => prisma.transaction(async (tx) => { await takePoolLock(tx); await passes.syncPassNumbers(tx, [1, 2, 3], clock.now()); }));
    await getDb().$executeRaw`UPDATE "Settings" SET "passNumbers" = ARRAY[1,2,3] WHERE "id" = 1`;
    await outcomes([sync, ...vs.map((v, i) => admit(v.id, i + 1))]);
    await assertPoolInvariants();
    expect(await getDb().pass.count({ where: { state: 'in_use', active: false } })).toBe(0);
  });
});

describe('release', () => {
  it('returned frees (pass.released); not_returned and lost block with ONE pass.blocked row and no released; missing outcome is 422 [AC15]', async () => {
    const a = await waiting(); const b = await waiting(); const c = await waiting();
    await admit(a.id, 1); await admit(b.id, 2); await admit(c.id, 3);
    await expect(asGuard(() => gate.exit(a.id, {} as never))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    clock.advance(30 * 60_000);
    await exit(a.id, 'returned');
    await exit(b.id, 'not_returned');
    await exit(c.id, 'lost');
    expect(await getDb().pass.findUniqueOrThrow({ where: { number: 1 } })).toMatchObject({ state: 'free', currentVisitId: null, blockedReason: null });
    expect(await getDb().pass.findUniqueOrThrow({ where: { number: 2 } })).toMatchObject({ state: 'blocked', blockedReason: 'not_returned', blockedById: guard.id });
    expect(await getDb().pass.findUniqueOrThrow({ where: { number: 3 } })).toMatchObject({ state: 'blocked', blockedReason: 'lost' });
    expect((await getDb().pass.findUniqueOrThrow({ where: { number: 1 } })).stateChangedAt).toEqual(new Date('2026-12-12T05:00:00Z'));
    expect(await getDb().auditLog.count({ where: { action: 'pass.released' } })).toBe(1);
    const blocked = await getDb().auditLog.findMany({ where: { action: 'pass.blocked' }, orderBy: { id: 'asc' } });
    expect(blocked).toHaveLength(2);
    expect(blocked[0]!.after).toMatchObject({ state: 'blocked', blockedReason: 'not_returned' });
    const row = await getDb().visit.findUniqueOrThrow({ where: { id: b.id } });
    expect(row).toMatchObject({ status: 'exited', passOutcome: 'not_returned', passNumber: 2, totalInsideSec: 1800 });
    await assertPoolInvariants();
  });

  it('step-out releases the pass, clears ready, and re-entry then needs a new ready mark before admit', async () => {
    const v = await waiting();
    await admit(v.id, 4);
    const s = await asGuard(() => gate.stepOut(v.id, { passOutcome: 'returned' }));
    expect(s).toMatchObject({ status: 'stepped_out', ready: false, passOutcome: 'returned' });
    expect(await getDb().pass.findUniqueOrThrow({ where: { number: 4 } })).toMatchObject({ state: 'free' });
    expect(await getDb().visitEvent.count({ where: { visitId: v.id, type: 'stepped_out' } })).toBe(1);
  });
});

describe('PassService manual operations and sync', () => {
  const inTx = <T>(fn: (tx: Parameters<Parameters<PrismaService['transaction']>[0]>[0]) => Promise<T>) => asGuard(() => prisma.transaction(fn));

  it('block only free passes (note masked, no alert path); unblock only blocked ones', async () => {
    await inTx((tx) => passes.block(tx, { number: 9, reason: 'lost', note: ' call 9000011122 ', at: clock.now() }));
    expect(await getDb().pass.findUniqueOrThrow({ where: { number: 9 } })).toMatchObject({ state: 'blocked', blockedReason: 'lost', blockedNote: 'call [masked]', blockedById: guard.id });
    await expect(inTx((tx) => passes.block(tx, { number: 9, reason: 'lost', at: clock.now() }))).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
    await expect(inTx((tx) => passes.block(tx, { number: 999, reason: 'lost', at: clock.now() }))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await inTx((tx) => passes.unblock(tx, { number: 9, at: clock.now() }));
    expect(await getDb().pass.findUniqueOrThrow({ where: { number: 9 } })).toMatchObject({ state: 'free', blockedReason: null, blockedNote: null });
    await expect(inTx((tx) => passes.unblock(tx, { number: 9, at: clock.now() }))).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
    expect(await getDb().auditLog.count({ where: { action: 'pass.blocked' } })).toBe(1);
    expect(await getDb().auditLog.count({ where: { action: 'pass.unblocked' } })).toBe(1);
  });

  it('syncPassNumbers: removing a held pass keeps it in_use but inactive; re-adding reactivates the same row and keeps its holder [ADMIN-Q13]', async () => {
    const v = await waiting();
    await admit(v.id, 5);
    const sync = (n: number[]) => inTx(async (tx) => { await takePoolLock(tx); return passes.syncPassNumbers(tx, n, clock.now()); });
    const r1 = await sync([1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
    expect(r1).toEqual({ created: [16], deactivated: [5], reactivated: [] });
    expect(await getDb().pass.findUniqueOrThrow({ where: { number: 5 } })).toMatchObject({ active: false, state: 'in_use', currentVisitId: v.id });
    const r2 = await sync([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    expect(r2).toEqual({ created: [], deactivated: [16], reactivated: [5] });
    expect(await getDb().pass.findUniqueOrThrow({ where: { number: 5 } })).toMatchObject({ active: true, state: 'in_use', currentVisitId: v.id });
    expect(await getDb().pass.count()).toBe(16);
    expect(await getDb().auditLog.count({ where: { action: 'pass.pool_synced' } })).toBe(3); // seed + two syncs
    await expect(inTx((tx) => passes.syncPassNumbers(tx, [1], clock.now()))).rejects.toThrow('pool lock');
  });

  it('summary: free = max(0, min(free∧active, N − in_use))', async () => {
    const v = await waiting();
    await admit(v.id, 1);
    await getDb().pass.update({ where: { number: 2 }, data: { state: 'blocked', blockedReason: 'lost' } });
    expect(await pq.summary()).toEqual({ total: 15, inUse: 1, free: 13, blocked: 1 });
    const list = await pq.list();
    expect(list[0]).toMatchObject({ number: 1, state: 'in_use', holder: { visitId: v.id } });
    expect(await pq.holderOf(v.id)).toBe(1);
    expect((await pq.lastStateChangeAt())!.getTime()).toBeGreaterThan(0);
  });
});

describe('back-entry (S12, G-14)', () => {
  it('within 60 s of now is treated as now; beyond is back-entered; bad values give BACKDATE_INVALID with a reason', async () => {
    const v = await waiting();
    const near = await admit(v.id, 1, { occurredAt: new Date('2026-12-12T04:29:30Z') });
    expect(near).toMatchObject({ backEntered: false, admittedAt: new Date('2026-12-12T04:30:00Z') });

    const w = await waiting();
    const early = await admit(w.id, 2, { occurredAt: new Date('2026-12-12T04:25:00Z') });
    expect(early).toMatchObject({ backEntered: true, admittedAt: new Date('2026-12-12T04:25:00Z') });
    expect((await getDb().pass.findUniqueOrThrow({ where: { number: 2 } })).assignedAt).toEqual(new Date('2026-12-12T04:25:00Z'));

    const x = await waiting();
    const reason = async (at: string) => { try { await admit(x.id, 3, { occurredAt: new Date(at) }); return 'ok'; } catch (e) { return (e as { details: { reason: string } }).details.reason; } };
    expect(await reason('2026-12-12T05:30:00Z')).toBe('future');
    expect(await reason('2026-12-11T10:00:00Z')).toBe('before_visit_date');
    expect(await reason('2026-12-12T04:10:00Z')).toBe('before_previous_event'); // before the arrival event
  });
});
