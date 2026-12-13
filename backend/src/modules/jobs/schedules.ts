import { JobNames, type JobName, type JobOptions } from './jobs.constants';

export interface ScheduleEntry {
  name: JobName;
  cron: string;
  tz: 'Asia/Kolkata';
  queue: JobOptions;
}

const short = (expireInSeconds: number): JobOptions => ({ policy: 'short', expireInSeconds, retryLimit: 0 });

/** The single review point for every cron job (jobs spec 4.2). */
export const SCHEDULES: readonly ScheduleEntry[] = [
  { name: JobNames.LateCheck, cron: '* * * * *', tz: 'Asia/Kolkata', queue: short(50) },
  { name: JobNames.PassesFullCheck, cron: '* * * * *', tz: 'Asia/Kolkata', queue: short(50) },
  { name: JobNames.AlertsReconcile, cron: '* * * * *', tz: 'Asia/Kolkata', queue: short(50) },
  { name: JobNames.DailyTick, cron: '* * * * *', tz: 'Asia/Kolkata', queue: short(50) },
  { name: JobNames.InvitesReconcile, cron: '*/5 * * * *', tz: 'Asia/Kolkata', queue: short(240) },
  { name: JobNames.RetentionPurge, cron: '0 2 * * *', tz: 'Asia/Kolkata', queue: { policy: 'singleton', expireInSeconds: 1800, retryLimit: 2 } },
  { name: JobNames.Housekeeping, cron: '0 3 * * *', tz: 'Asia/Kolkata', queue: { policy: 'singleton', expireInSeconds: 600, retryLimit: 1 } },
];
