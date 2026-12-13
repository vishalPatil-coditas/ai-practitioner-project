import { Injectable } from '@nestjs/common';
import { Prisma, PrismaService } from '../../../database';
import { isoToDbDate } from '../../../common';

export interface CounterRow {
  scheduled: number; arrived: number; waiting: number; waitingReady: number; inside: number; steppedOut: number; left: number;
  leftBeforeAdmit: number; noShow: number; late: number; lateTotal: number; cancelled: number; unscheduledPending: number;
}

const n = (v: unknown) => Number(v ?? 0);

/** Read-only SQL for the dashboard (reporting never writes). */
@Injectable()
export class ReportingRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** P-1/P-2: one statement over the date's visits plus one count on UnscheduledArrival. */
  async counters(date: string): Promise<CounterRow> {
    const d = isoToDbDate(date);
    const [v] = await this.prisma.$queryRaw<Record<string, bigint | number>[]>(Prisma.sql`
      SELECT count(*) FILTER (WHERE "status" NOT IN ('cancelled', 'rescheduled') AND "source" <> 'unscheduled') AS "scheduled",
             count(*) FILTER (WHERE "firstArrivedAt" IS NOT NULL) AS "arrived",
             count(*) FILTER (WHERE "status" = 'arrived_waiting') AS "waiting",
             count(*) FILTER (WHERE "status" = 'arrived_waiting' AND "ready") AS "waitingReady",
             count(*) FILTER (WHERE "status" = 'inside') AS "inside",
             count(*) FILTER (WHERE "status" = 'stepped_out') AS "steppedOut",
             count(*) FILTER (WHERE "status" = 'exited') AS "left",
             count(*) FILTER (WHERE "leftBeforeAdmit") AS "leftBeforeAdmit",
             count(*) FILTER (WHERE "status" = 'no_show') AS "noShow",
             count(*) FILTER (WHERE "status" = 'scheduled' AND "late") AS "late",
             count(*) FILTER (WHERE "late") AS "lateTotal",
             count(*) FILTER (WHERE "status" = 'cancelled') AS "cancelled"
        FROM "Visit" WHERE "visitDate" = ${d}::date`);
    const pending = await this.prisma.unscheduledArrival.count({ where: { visitDate: d, status: 'pending_ta' } });
    return {
      scheduled: n(v?.scheduled), arrived: n(v?.arrived), waiting: n(v?.waiting), waitingReady: n(v?.waitingReady), inside: n(v?.inside), steppedOut: n(v?.steppedOut),
      left: n(v?.left), leftBeforeAdmit: n(v?.leftBeforeAdmit), noShow: n(v?.noShow), late: n(v?.late), lateTotal: n(v?.lateTotal), cancelled: n(v?.cancelled), unscheduledPending: pending,
    };
  }
}
