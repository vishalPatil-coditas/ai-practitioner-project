import { Injectable } from '@nestjs/common';
import { AppError, Clock, addDays, isoToDbDate, todayIst } from '../../../common';
import { PrismaService } from '../../../database';
import { PassQueryService, UnscheduledService } from '../../gate';
import { VISIT_INCLUDE, toVisitDto } from '../../scheduling';
import { ReportingRepository, type CounterRow } from '../repositories/reporting.repository';

export type Counters = CounterRow & { computedAt: Date };

@Injectable()
export class DashboardQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly repo: ReportingRepository,
    private readonly passes: PassQueryService,
    private readonly unscheduled: UnscheduledService,
  ) {}

  async counters(date: string): Promise<Counters> {
    return { ...(await this.repo.counters(date)), computedAt: this.clock.now() };
  }

  /** P-29: 2000-01-01 … today + 366 days. */
  assertDate(date: string): void {
    const today = todayIst(this.clock);
    if (date < '2000-01-01' || date > addDays(today, 366)) {
      throw new AppError('VALIDATION_ERROR', { message: 'date is out of range', details: [{ path: 'date', message: 'must be between 2000-01-01 and one year ahead' }] });
    }
  }

  async snapshot(date: string, alerts: () => Promise<unknown[]> = async () => []) {
    this.assertDate(date);
    const today = todayIst(this.clock);
    const isToday = date === today;
    const asOf = this.clock.now();
    const [rows, counters, pending, settings, passes, passList, alertList] = await Promise.all([
      this.prisma.visit.findMany({ where: { visitDate: isoToDbDate(date) }, include: VISIT_INCLUDE, orderBy: [{ slotStart: 'asc' }, { id: 'asc' }] }),
      this.counters(date),
      this.unscheduled.listPending(date),
      this.prisma.settings.findUniqueOrThrow({ where: { id: 1 }, select: { graceMinutes: true } }),
      isToday ? this.passes.summary() : Promise.resolve(null),
      isToday ? this.passes.list() : Promise.resolve([]),
      isToday ? alerts() : Promise.resolve([]),
    ]);
    return {
      serverTime: asOf, asOf, date, counters, passes, passList,
      visits: rows.map((r) => toVisitDto(r, asOf)),
      alerts: alertList, unscheduledPending: pending, settings: { graceMinutes: settings.graceMinutes },
    };
  }
}
