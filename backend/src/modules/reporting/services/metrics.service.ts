import { Injectable } from '@nestjs/common';
import { isoToDbDate } from '../../../common';
import { Prisma, PrismaService } from '../../../database';

export interface MetricsRow {
  scheduled: number; arrived: number; noShow: number; noShowRate: number | null; late: number; lateRate: number | null;
  avgWaitSec: number | null; maxWaitSec: number | null; avgInsideSec: number | null; leftBeforeAdmit: number; peakPassesInUse: number;
}

const n = (v: unknown): number => Number(v ?? 0);
const rate = (a: number, b: number): number | null => (b === 0 ? null : Math.round((a / b) * 10_000) / 10_000);
const nullable = (v: unknown): number | null => (v === null || v === undefined ? null : Math.round(Number(v)));

/** F-R2 / P-2..P-13: every aggregate is a SQL statement. */
@Injectable()
export class MetricsService {
  constructor(private readonly prisma: PrismaService) {}

  private bounds(from: string, to: string, requirementId?: string) {
    const req = requirementId ? Prisma.sql`AND "requirementId" = ${requirementId}::uuid` : Prisma.empty;
    return { f: isoToDbDate(from), t: isoToDbDate(to), req };
  }

  /** Per-day aggregates (one row per visitDate with ≥1 visit) plus the range totals. */
  async metrics(from: string, to: string, requirementId?: string) {
    const { f, t, req } = this.bounds(from, to, requirementId);
    const base = Prisma.sql`"visitDate" BETWEEN ${f}::date AND ${t}::date ${req}`;
    const rows = await this.prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT "visitDate"::text AS "date",
             count(*) FILTER (WHERE "status" NOT IN ('cancelled','rescheduled') AND "source" <> 'unscheduled') AS "scheduled",
             count(*) FILTER (WHERE "firstArrivedAt" IS NOT NULL) AS "arrived",
             count(*) FILTER (WHERE "status" = 'no_show' AND "source" <> 'unscheduled') AS "noShow",
             count(*) FILTER (WHERE "late" AND "status" NOT IN ('cancelled','rescheduled') AND "source" <> 'unscheduled') AS "late",
             avg("totalWaitSec") FILTER (WHERE "firstArrivedAt" IS NOT NULL AND ("firstAdmittedAt" IS NOT NULL OR "leftBeforeAdmit")) AS "avgWaitSec",
             max("totalWaitSec") FILTER (WHERE "firstArrivedAt" IS NOT NULL AND ("firstAdmittedAt" IS NOT NULL OR "leftBeforeAdmit")) AS "maxWaitSec",
             avg("totalInsideSec") FILTER (WHERE "firstAdmittedAt" IS NOT NULL AND "status" <> 'inside') AS "avgInsideSec",
             count(*) FILTER (WHERE "leftBeforeAdmit") AS "leftBeforeAdmit"
        FROM "Visit" WHERE ${base} GROUP BY "visitDate" ORDER BY "visitDate" ASC`);
    const totalsRow = (await this.prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT count(*) FILTER (WHERE "status" NOT IN ('cancelled','rescheduled') AND "source" <> 'unscheduled') AS "scheduled",
             count(*) FILTER (WHERE "firstArrivedAt" IS NOT NULL) AS "arrived",
             count(*) FILTER (WHERE "status" = 'no_show' AND "source" <> 'unscheduled') AS "noShow",
             count(*) FILTER (WHERE "late" AND "status" NOT IN ('cancelled','rescheduled') AND "source" <> 'unscheduled') AS "late",
             avg("totalWaitSec") FILTER (WHERE "firstArrivedAt" IS NOT NULL AND ("firstAdmittedAt" IS NOT NULL OR "leftBeforeAdmit")) AS "avgWaitSec",
             max("totalWaitSec") FILTER (WHERE "firstArrivedAt" IS NOT NULL AND ("firstAdmittedAt" IS NOT NULL OR "leftBeforeAdmit")) AS "maxWaitSec",
             avg("totalInsideSec") FILTER (WHERE "firstAdmittedAt" IS NOT NULL AND "status" <> 'inside') AS "avgInsideSec",
             count(*) FILTER (WHERE "leftBeforeAdmit") AS "leftBeforeAdmit"
        FROM "Visit" WHERE ${base}`))[0]!;
    const peaks = await this.peaks(f, t, requirementId);
    const shape = (r: Record<string, unknown>, peak: number): MetricsRow => {
      const scheduled = n(r.scheduled);
      const noShow = n(r.noShow);
      const late = n(r.late);
      return {
        scheduled, arrived: n(r.arrived), noShow, noShowRate: rate(noShow, scheduled), late, lateRate: rate(late, scheduled),
        avgWaitSec: nullable(r.avgWaitSec), maxWaitSec: nullable(r.maxWaitSec), avgInsideSec: nullable(r.avgInsideSec), leftBeforeAdmit: n(r.leftBeforeAdmit), peakPassesInUse: peak,
      };
    };
    const byDay = rows.map((r) => ({ date: String(r.date), ...shape(r, peaks.get(String(r.date)) ?? 0) }));
    const totals = shape(totalsRow, Math.max(0, ...peaks.values()));
    return { totals, byDay };
  }

  /** P-10: running sum of +1 admits and −1 releases per day; −1 sorts before +1 at the same instant; unclosed intervals run to end of day. */
  private async peaks(f: Date, t: Date, requirementId?: string): Promise<Map<string, number>> {
    const req = requirementId ? Prisma.sql`AND v."requirementId" = ${requirementId}::uuid` : Prisma.empty;
    const rows = await this.prisma.$queryRaw<{ d: string; peak: number }[]>(Prisma.sql`
      WITH ev AS (
        SELECT v."visitDate" AS d, e."occurredAt" AS ts, CASE WHEN e."type" = 'admitted' THEN 1 ELSE -1 END AS delta
          FROM "VisitEvent" e JOIN "Visit" v ON v."id" = e."visitId"
         WHERE v."visitDate" BETWEEN ${f}::date AND ${t}::date ${req}
           AND (e."type" = 'admitted' OR (e."fromStatus" = 'inside' AND e."toStatus" IN ('stepped_out', 'exited')))
      ), run AS (
        SELECT d, GREATEST(0, sum(delta) OVER (PARTITION BY d ORDER BY ts, delta ASC ROWS UNBOUNDED PRECEDING)) AS c FROM ev
      )
      SELECT d::text AS d, max(c)::int AS peak FROM run GROUP BY d`);
    return new Map(rows.map((r) => [r.d, Number(r.peak)]));
  }
}
