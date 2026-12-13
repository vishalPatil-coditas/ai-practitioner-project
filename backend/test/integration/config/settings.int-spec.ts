import { PrismaService } from '../../../src/database/prisma.service';
import { SettingsService, SettingsMissingError } from '../../../src/config/settings.service';
import { runBaselineSeed } from '../../../src/database/seeds/baseline';
import { truncateApplicationTables } from '../../../src/database/seeds/dev/reset';

const db = new PrismaService();
beforeAll(() => db.$connect());
afterAll(() => db.$disconnect());
beforeEach(() => truncateApplicationTables(db));

describe('SettingsService on a real database', () => {
  it('A9: empty Settings table fails boot with the seed hint', async () => {
    await expect(new SettingsService(db).onModuleInit()).rejects.toThrow(SettingsMissingError);
  });

  it('A9: seeded DB gives passTotal 15 and grace 15; invalidate sees a version bump', async () => {
    await runBaselineSeed(db, { at: new Date('2026-12-13T04:00:00Z'), admin: { username: 'boot.admin', credentialHash: 'x' } });
    const svc = new SettingsService(db);
    await svc.onModuleInit();
    expect(await svc.get()).toMatchObject({ passTotal: 15, graceMinutes: 15, version: 1 });
    await db.settings.update({ where: { id: 1 }, data: { graceMinutes: 20, version: 2 } });
    svc.onSettingsUpdated();
    expect(await svc.get()).toMatchObject({ graceMinutes: 20, version: 2 });
  });
});
