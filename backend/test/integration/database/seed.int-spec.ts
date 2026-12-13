import { PrismaClient } from '@prisma/client';
import { runBaselineSeed, BaselineSeedError } from '../../../src/database/seeds/baseline';
import { truncateApplicationTables } from '../../../src/database/seeds/dev/reset';
import { SETTINGS_DEFAULTS } from '../../../src/config/settings.defaults';

const db = new PrismaClient();
afterAll(() => db.$disconnect());
beforeEach(() => truncateApplicationTables(db));

const AT = new Date('2026-12-13T04:00:00Z');
const admin = { username: 'boot.admin', credentialHash: 'hash-not-real' };
const counts = async () => ({
  settings: await db.settings.count(), passes: await db.pass.count(), users: await db.user.count(), audit: await db.auditLog.count(),
});

describe('baseline seed', () => {
  it('creates D34 defaults, 15 free passes at the seed instant, one admin, three audit rows [A1]', async () => {
    const r = await runBaselineSeed(db, { at: AT, admin });
    expect(r).toMatchObject({ settingsCreated: true, adminCreated: true });
    const s = await db.settings.findUniqueOrThrow({ where: { id: 1 } });
    expect(s).toMatchObject({ passNumbers: SETTINGS_DEFAULTS.passNumbers, graceMinutes: 15, retentionMonths: 6, officeDays: [1, 2, 3, 4, 5, 6], officeOpenTime: '09:00', officeCloseTime: '19:00', endOfDayTime: '19:30', passesFullAlertMinutes: 15, version: 1 });
    expect(s.inviteBody).toContain('{{privacyNotice}}');
    expect(s.cancellationBody).not.toContain('{{qrImage}}');
    const passes = await db.pass.findMany();
    expect(passes).toHaveLength(15);
    expect(passes.every((p) => p.state === 'free' && p.stateChangedAt.getTime() === AT.getTime())).toBe(true);
    const u = await db.user.findMany();
    expect(u).toHaveLength(1);
    expect(u[0]).toMatchObject({ role: 'admin', mustChangeCredential: true, username: 'boot.admin' });
    const audit = await db.auditLog.findMany({ orderBy: { id: 'asc' } });
    expect(audit.map((a) => a.action)).toEqual(['settings.updated', 'pass.pool_synced', 'user.created']);
    expect(audit.every((a) => a.actorKind === 'system' && (a.meta as { seed: boolean }).seed)).toBe(true);
  });

  it('running twice changes nothing [A2]', async () => {
    await runBaselineSeed(db, { at: AT, admin });
    const before = await counts();
    const r = await runBaselineSeed(db, { at: new Date('2026-12-14T00:00:00Z') });
    expect(r).toEqual({ settingsCreated: false, passesCreated: [], adminCreated: false });
    expect(await counts()).toEqual(before);
  });

  it('admin edits survive a re-seed [A3]', async () => {
    await runBaselineSeed(db, { at: AT, admin });
    await db.settings.update({ where: { id: 1 }, data: { graceMinutes: 20, version: 2 } });
    await runBaselineSeed(db, { at: AT });
    expect(await db.settings.findUniqueOrThrow({ where: { id: 1 } })).toMatchObject({ graceMinutes: 20, version: 2 });
  });

  it('creates passes for a customised pool and never touches existing passes', async () => {
    await runBaselineSeed(db, { at: AT, admin });
    await db.settings.update({ where: { id: 1 }, data: { passNumbers: [1, 2, 3, 99] } });
    await db.pass.update({ where: { number: 2 }, data: { state: 'blocked', blockedReason: 'lost' } });
    const r = await runBaselineSeed(db, { at: AT });
    expect(r.passesCreated).toEqual([99]);
    expect((await db.pass.findUniqueOrThrow({ where: { number: 2 } })).state).toBe('blocked');
  });

  it('missing admin credentials with no active admin fails; an existing active admin makes them irrelevant', async () => {
    await expect(runBaselineSeed(db, { at: AT })).rejects.toThrow(BaselineSeedError);
    await runBaselineSeed(db, { at: AT, admin });
    await expect(runBaselineSeed(db, { at: AT })).resolves.toBeDefined();
  });

  it('a deactivated admin gets a replacement; username collision fails', async () => {
    await runBaselineSeed(db, { at: AT, admin });
    await db.user.updateMany({ data: { active: false } });
    await expect(runBaselineSeed(db, { at: AT, admin })).rejects.toThrow(/already exists/);
    await expect(runBaselineSeed(db, { at: AT, admin: { ...admin, username: 'second.admin' } })).resolves.toMatchObject({ adminCreated: true });
  });

  it('test harness overrides apply grace 0 and 7 office days [A11]', async () => {
    await runBaselineSeed(db, { at: AT, admin, applyTestOverrides: true });
    expect(await db.settings.findUniqueOrThrow({ where: { id: 1 } })).toMatchObject({ graceMinutes: 0, officeDays: [1, 2, 3, 4, 5, 6, 7] });
  });

  it('concurrent seeds converge to one result', async () => {
    await Promise.all([runBaselineSeed(db, { at: AT, admin }), runBaselineSeed(db, { at: AT, admin: { ...admin, username: 'other.admin' } })].map((p) => p.catch(() => null)));
    expect(await db.settings.count()).toBe(1);
    expect(await db.pass.count()).toBe(15);
  });
});
