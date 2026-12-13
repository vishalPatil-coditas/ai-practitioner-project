import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Clock, CommonModule, HealthContributors } from '../../../src/common';
import { loadConfig } from '../../../src/config/app-config';
import { SettingsService } from '../../../src/config/settings.service';
import { DatabaseModule } from '../../../src/database';
import { JobNames, JobsModule, JobsService, JobExecutionService, SCHEDULES } from '../../../src/modules/jobs';
import { closeDb, getDb, resetDb, waitFor } from '../../support/db';
import { settingsFactory } from '../../factories';
import { FakeClock } from '../../support/fake-clock';
import { TEST_ENV } from '../../support/http-app';

const config = (env: Record<string, string> = {}) => loadConfig({ ...TEST_ENV, DATABASE_URL: process.env.DATABASE_URL, PGBOSS_SCHEMA: 'pgboss_test', ...env });

async function boot(opts: { register?: (jobs: JobsService) => void; clock?: FakeClock; nodeEnv?: string; skipSchedules?: boolean } = {}) {
  const clock = opts.clock ?? new FakeClock('2026-12-12T10:30:00+05:30');
  const cfg = config(opts.nodeEnv ? { NODE_ENV: opts.nodeEnv } : {});
  @Global()
  @Module({ providers: [{ provide: 'APP_CONFIG', useValue: cfg }, SettingsService], exports: ['APP_CONFIG', SettingsService] })
  class TestConfig {}
  @Module({ imports: [TestConfig, DatabaseModule, CommonModule, JobsModule] })
  class Root {}
  const mod = await Test.createTestingModule({ imports: [Root] }).overrideProvider(Clock).useValue(clock).compile();
  const app = mod.createNestApplication();
  const jobs = app.get(JobsService);
  // Owners register stubs for every scheduled job (they do not exist yet at B8).
  if (!opts.skipSchedules) for (const s of SCHEDULES) if (!jobs.has(s.name)) jobs.register(s.name, {}, async () => undefined);
  opts.register?.(jobs);
  try {
    await app.init();
  } catch (e) {
    await app.close();
    throw e;
  }
  return { app, jobs, clock };
}

afterAll(closeDb);
beforeEach(async () => {
  await resetDb();
  await getDb().$executeRawUnsafe('DROP SCHEMA IF EXISTS pgboss_test CASCADE');
});

describe('JobsService boot [A1,A2]', () => {
  it('creates queues, registers no cron in test, reports healthy and contributes the pgboss check', async () => {
    const { app, jobs } = await boot();
    try {
      expect(await jobs.isHealthy()).toBe(true);
      expect(app.get(HealthContributors).list().map((c) => c.name)).toContain('pgboss');
      const rows = await getDb().$queryRawUnsafe<{ name: string }[]>('SELECT name FROM pgboss_test.queue');
      expect(rows.map((r) => r.name)).toEqual(expect.arrayContaining(['dead-letter', 'daily-tick', 'late-check', 'retention-purge']));
      expect(await getDb().$queryRawUnsafe('SELECT 1 FROM pgboss_test.schedule')).toEqual([]);
    } finally { await app.close(); }
  });

  it('a scheduled job without a handler fails boot', async () => {
    await expect(boot({ skipSchedules: true })).rejects.toThrow(/no registered handler/);
  });

  it('runJob works in test and throws in production-like env', async () => {
    let ran = 0;
    const { app, jobs } = await boot({ register: (j) => j.register('probe-job', {}, async () => { ran++; }) });
    try {
      await jobs.runJob('probe-job');
      expect(ran).toBe(1);
      await expect(jobs.runJob('nope')).rejects.toThrow('No handler');
    } finally { await app.close(); }
  });

  it('runJob throws when NODE_ENV is not test, and cron schedules are registered then [A26]', async () => {
    const { app, jobs } = await boot({ nodeEnv: 'development' });
    try {
      await expect(jobs.runJob('late-check')).rejects.toThrow('NODE_ENV=test');
      const rows = await getDb().$queryRawUnsafe<{ name: string; cron: string; timezone: string }[]>('SELECT name, cron, timezone FROM pgboss_test.schedule ORDER BY name');
      expect(rows.map((r) => r.name)).toEqual([...SCHEDULES.map((x) => x.name)].sort());
      expect(rows.every((r) => r.timezone === 'Asia/Kolkata')).toBe(true);
    } finally { await app.close(); }
  });

  it('cron table is in IST with the expected expressions', () => {
    const byName = Object.fromEntries(SCHEDULES.map((s) => [s.name, s]));
    expect(SCHEDULES.every((s) => s.tz === 'Asia/Kolkata')).toBe(true);
    expect(byName['late-check']!.cron).toBe('* * * * *');
    expect(byName['invites-reconcile']!.cron).toBe('*/5 * * * *');
    expect(byName['retention-purge']!.cron).toBe('0 2 * * *');
    expect(byName['housekeeping']!.cron).toBe('0 3 * * *');
  });
});

describe('JobExecutionService.runOnce [A12]', () => {
  it('writes a marker once; a throw leaves no marker so a retry runs again', async () => {
    const { app } = await boot();
    try {
      const exec = app.get(JobExecutionService);
      await expect(exec.runOnce('eod:2026-12-12', 'eod-report', async () => { throw new Error('boom'); })).rejects.toThrow('boom');
      expect(await exec.has('eod:2026-12-12')).toBe(false);
      expect(await exec.runOnce('eod:2026-12-12', 'eod-report', async () => 7)).toEqual({ skipped: false, result: 7 });
      expect(await exec.runOnce('eod:2026-12-12', 'eod-report', async () => 8)).toEqual({ skipped: true });
      const both = await Promise.all([1, 2].map(() => exec.runOnce('race', 'x', async () => 'ran')));
      expect(both.filter((r) => !r.skipped)).toHaveLength(1);
    } finally { await app.close(); }
  });
});

describe('daily-tick [A9,A15]', () => {
  const enqueued: { name: string; data: unknown }[] = [];
  async function tickAt(istLocal: string, officeDays?: number[]) {
    enqueued.length = 0;
    const clock = new FakeClock().at(istLocal);
    const { app, jobs } = await boot({ clock });
    try {
      if (officeDays) { await settingsFactory({ officeDays }); await app.get(SettingsService).onModuleInit(); }
      jest.spyOn(jobs, 'enqueue').mockImplementation(async (name, data) => { enqueued.push({ name, data }); return { jobId: 'x', coalesced: false }; });
      await jobs.runJob(JobNames.DailyTick);
      return app.get(JobExecutionService);
    } finally { await app.close(); }
  }

  it('enqueues eod-report at 19:30 IST, not at 19:29; carry-over from office open', async () => {
    await tickAt('2026-12-14 19:29'); // Monday
    expect(enqueued.map((e) => e.name)).toEqual(['morning-carryover']);
    await tickAt('2026-12-14 19:30');
    expect(enqueued.map((e) => e.name).sort()).toEqual(['eod-report', 'morning-carryover']);
    expect(enqueued.find((e) => e.name === 'eod-report')!.data).toEqual({ date: '2026-12-14' });
  });

  it('carry-over is dispatched at 09:00, not 08:59', async () => {
    await tickAt('2026-12-14 08:59');
    expect(enqueued).toEqual([]);
    await tickAt('2026-12-14 09:00');
    expect(enqueued.map((e) => e.name)).toEqual(['morning-carryover']);
  });

  it('dispatches nothing on a non-office day (Sunday) and nothing once the markers exist', async () => {
    await tickAt('2026-12-13 19:45', [1, 2, 3, 4, 5, 6]);
    expect(enqueued).toEqual([]);
    await getDb().jobExecution.createMany({ data: [{ key: 'eod:2026-12-14', jobName: 'eod-report' }, { key: 'carryover:2026-12-14', jobName: 'morning-carryover' }] });
    await tickAt('2026-12-14 20:00');
    expect(enqueued).toEqual([]);
  });
});

describe('real pg-boss processing', () => {
  it('runs an enqueued job with the system context; an always-failing job is dead-lettered once [A21]', async () => {
    const seen: string[] = [];
    const { app, jobs } = await boot({
      register: (j) => {
        j.register('echo', {}, async (data: { n: number }) => { seen.push(`echo:${data.n}`); });
        j.register('always-fail', { retryLimit: 1, retryDelay: 1, retryBackoff: false }, async () => { throw new Error('nope'); });
      },
    });
    try {
      await jobs.enqueue('echo', { n: 5 });
      await waitFor(() => seen.includes('echo:5'), 15000, 100);
      await jobs.enqueue('always-fail', {});
      await waitFor(async () => (await jobs.stats()).deadLetterCount === 1, 25000, 250);
      expect((await jobs.stats()).deadLetterCount).toBe(1);
    } finally { await app.close(); }
  }, 60_000);
});
