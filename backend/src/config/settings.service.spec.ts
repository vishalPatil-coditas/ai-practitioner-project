import { SETTINGS_DEFAULTS, TEST_SETTINGS_OVERRIDES } from './settings.defaults';
import { SettingsMissingError, SettingsService } from './settings.service';
import type { PrismaService } from '../database/prisma.service';

const row = (over: Record<string, unknown> = {}) => ({
  id: 1, ...SETTINGS_DEFAULTS, passNumbers: [...SETTINGS_DEFAULTS.passNumbers], officeDays: [...SETTINGS_DEFAULTS.officeDays],
  updatedById: null, version: 3, updatedAt: new Date('2026-12-13T00:00:00Z'), ...over,
});

function make(initial: unknown) {
  let current = initial;
  const findUnique = jest.fn(async () => current);
  const svc = new SettingsService({ settings: { findUnique } } as unknown as PrismaService);
  return { svc, findUnique, set: (r: unknown) => (current = r) };
}

describe('SettingsService', () => {
  beforeEach(() => jest.useFakeTimers({ now: new Date('2026-12-13T10:00:00Z') }));
  afterEach(() => jest.useRealTimers());

  it('A9: empty table fails boot with the seed hint; seeded row gives N=15 grace 15', async () => {
    await expect(make(null).svc.onModuleInit()).rejects.toThrow(/db:seed/);
    const { svc } = make(row());
    await svc.onModuleInit();
    const s = await svc.get();
    expect(s.passTotal).toBe(15);
    expect(s.graceMinutes).toBe(15);
  });

  it('A7: invalidate (settings.updated) makes the next get() see the new version', async () => {
    const { svc, set, findUnique } = make(row({ version: 3 }));
    expect((await svc.get()).version).toBe(3);
    set(row({ version: 4 }));
    expect((await svc.get()).version).toBe(3); // cached
    svc.onSettingsUpdated();
    expect((await svc.get()).version).toBe(4);
    expect(findUnique).toHaveBeenCalledTimes(2);
  });

  it('A8: re-reads after 60 s without an event', async () => {
    const { svc, set } = make(row({ version: 3 }));
    await svc.get();
    set(row({ version: 5 }));
    jest.advanceTimersByTime(59_000);
    expect((await svc.get()).version).toBe(3);
    jest.advanceTimersByTime(2_000);
    expect((await svc.get()).version).toBe(5);
  });

  it('concurrent get() calls share one DB read', async () => {
    const { svc, findUnique } = make(row());
    await Promise.all([svc.get(), svc.get(), svc.get()]);
    expect(findUnique).toHaveBeenCalledTimes(1);
  });

  it('returns frozen snapshots', async () => {
    const { svc } = make(row());
    const s = await svc.get();
    expect(Object.isFrozen(s)).toBe(true);
    expect(Object.isFrozen(s.passNumbers)).toBe(true);
  });

  it('A13: getPublic has the documented keys and no idleLockMinutes', async () => {
    const { svc } = make(row());
    const p = await svc.getPublic();
    expect(Object.keys(p).sort()).toEqual(['endOfDayTime', 'graceMinutes', 'officeCloseTime', 'officeDays', 'officeName', 'officeOpenTime', 'passTotal']);
    expect(p).not.toHaveProperty('idleLockMinutes');
  });

  it.each([
    ['pass number 10000', { passNumbers: [10000] }],
    ['201 pass numbers', { passNumbers: Array.from({ length: 201 }, (_, i) => i + 1) }],
    ['duplicate pass numbers', { passNumbers: [1, 1] }],
    ['retentionMonths 121', { retentionMonths: 121 }],
    ['close after end of day', { officeCloseTime: '20:00', endOfDayTime: '19:30' }],
    ['passesFullAlertMinutes 0', { passesFullAlertMinutes: 0 }],
    ['passesFullAlertMinutes 241', { passesFullAlertMinutes: 241 }],
    ['empty privacyNotice', { privacyNotice: '   ' }],
  ])('A12/A14: row-parse rejects %s', async (_n, over) => {
    await expect(make(row(over)).svc.onModuleInit()).rejects.toThrow(SettingsMissingError);
  });

  it('A12: TEST_SETTINGS_OVERRIDES row passes the parse (grace 0, 7 days)', async () => {
    const { svc } = make(row({ ...TEST_SETTINGS_OVERRIDES, officeDays: [...TEST_SETTINGS_OVERRIDES.officeDays] }));
    await expect(svc.get()).resolves.toMatchObject({ graceMinutes: 0, officeDays: [1, 2, 3, 4, 5, 6, 7] });
  });

  it('A14: an EOD-time change is seen after 61 s of fake time', async () => {
    const { svc, set } = make(row({ endOfDayTime: '19:30' }));
    await svc.get();
    set(row({ endOfDayTime: '20:00', officeCloseTime: '19:00' }));
    jest.advanceTimersByTime(61_000);
    expect((await svc.get()).endOfDayTime).toBe('20:00');
  });
});
