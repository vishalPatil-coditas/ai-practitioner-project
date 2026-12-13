import { FakeClock } from '../../support/fake-clock';
import { FakeEmailProvider } from '../../support/fake-email-provider';
import { closeDb, getDb, resetDb, waitFor } from '../../support/db';
import { assertPoolInvariants, auditCount } from '../../support/assert-db';
import { candidateFactory, requirementFactory, settingsFactory, userFactory } from '../../factories';

afterAll(closeDb);

describe('test harness (A12 determinism)', () => {
  it('resetDb twice gives identical baseline state', async () => {
    await resetDb();
    await userFactory(); await candidateFactory();
    const snap = async () => ({
      settings: await getDb().settings.count(),
      passes: await getDb().pass.count(),
      admins: await getDb().user.count({ where: { role: 'admin' } }),
      users: await getDb().user.count(),
      candidates: await getDb().candidate.count(),
      audit: await auditCount(),
    });
    await resetDb();
    const a = await snap();
    await userFactory(); await candidateFactory();
    await resetDb();
    expect(await snap()).toEqual(a);
    expect(a).toMatchObject({ settings: 1, passes: 15, admins: 1, users: 1, candidates: 0 });
    await assertPoolInvariants();
  });

  it('applies test settings overrides (grace 0, all office days) and settingsFactory edits', async () => {
    await resetDb();
    expect(await getDb().settings.findUnique({ where: { id: 1 } })).toMatchObject({ graceMinutes: 0, officeDays: [1, 2, 3, 4, 5, 6, 7] });
    await settingsFactory({ graceMinutes: 15 });
    expect((await getDb().settings.findUniqueOrThrow({ where: { id: 1 } })).graceMinutes).toBe(15);
    await requirementFactory();
  });

  it('FakeClock is IST-aware and freezes', () => {
    const c = new FakeClock().at('2026-12-12 00:30');
    expect(c.now().toISOString()).toBe('2026-12-11T19:00:00.000Z');
    c.advanceMinutes(30);
    expect(c.now().toISOString()).toBe('2026-12-11T19:30:00.000Z');
    c.freeze().advance(60_000);
    expect(c.now().toISOString()).toBe('2026-12-11T19:30:00.000Z');
  });

  it('FakeEmailProvider scripts failures then succeeds', async () => {
    const p = new FakeEmailProvider().failNext(2, 'temporary');
    const msg = { to: 'a@example.test', subject: 's', html: '<p>x</p>' };
    await expect(p.send(msg)).rejects.toThrow();
    await expect(p.send(msg)).rejects.toThrow();
    await expect(p.send(msg)).resolves.toEqual({ providerMessageId: 'fake-1' });
    expect(p.sent).toHaveLength(1);
  });

  it('waitFor resolves when the predicate turns true and times out otherwise', async () => {
    let n = 0;
    await expect(waitFor(() => ++n > 3, 1000)).resolves.toBe(true);
    await expect(waitFor(() => false, 100)).rejects.toThrow('timed out');
  });
});
