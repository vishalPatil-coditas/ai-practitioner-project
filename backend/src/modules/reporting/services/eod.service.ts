import { Injectable } from '@nestjs/common';
import { AppError, Clock, RequestContext, istDateOf, isoToDbDate, todayIst } from '../../../common';
import { PrismaService } from '../../../database';
import { PassQueryService, toGateVisitDto } from '../../gate';
import { VISIT_INCLUDE, toVisitDto } from '../../scheduling';
import { DashboardQueryService } from './dashboard-query.service';

type PassDto = Awaited<ReturnType<PassQueryService['list']>>[number];

@Injectable()
export class EodService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly passes: PassQueryService,
    private readonly dashboard: DashboardQueryService,
    private readonly ctx: RequestContext,
  ) {}

  resolveDate(raw: string | undefined): string {
    const today = todayIst(this.clock);
    const date = !raw || raw === 'today' ? today : raw;
    this.dashboard.assertDate(date);
    return date;
  }

  /** P-21/P-22: T/A get the full report; Security gets today only, gate DTOs, and empty scheduledNoArrival/carriedOver. */
  async report(date: string) {
    const today = todayIst(this.clock);
    const security = this.ctx.current()?.actor?.role === 'security';
    if (security && date !== today) throw new AppError('FORBIDDEN', { message: 'Forbidden' });
    const asOf = this.clock.now();
    const free = (await this.passes.summary()).free;
    const d = isoToDbDate(date);
    const map = (r: Parameters<typeof toVisitDto>[0]) => (security ? toGateVisitDto(r, asOf, today, free) : toVisitDto(r, asOf));

    const [inside, steppedOut, notReturned, noArrival, olderVisits] = await Promise.all([
      this.prisma.visit.findMany({ where: { visitDate: d, status: 'inside' }, include: VISIT_INCLUDE, orderBy: [{ admittedAt: 'asc' }, { id: 'asc' }] }),
      this.prisma.visit.findMany({ where: { visitDate: d, status: 'stepped_out' }, include: VISIT_INCLUDE, orderBy: [{ steppedOutAt: 'asc' }, { id: 'asc' }] }),
      this.prisma.visit.findMany({ where: { visitDate: d, passOutcome: 'not_returned' }, include: VISIT_INCLUDE, orderBy: [{ slotStart: 'asc' }, { id: 'asc' }] }),
      security ? Promise.resolve([]) : this.prisma.visit.findMany({ where: { visitDate: d, status: 'scheduled' }, include: VISIT_INCLUDE, orderBy: [{ slotStart: 'asc' }, { id: 'asc' }] }),
      security || date > today ? Promise.resolve([]) : this.prisma.visit.findMany({ where: { visitDate: { lt: d }, status: { in: ['inside', 'stepped_out'] } }, include: VISIT_INCLUDE, orderBy: [{ visitDate: 'asc' }, { slotStart: 'asc' }, { id: 'asc' }] }),
    ]);
    const blocked: PassDto[] = date === today ? (await this.passes.list()).filter((p) => p.state === 'blocked') : [];
    const carriedPasses = security || date !== today ? [] : blocked.filter((p) => istDateOf(p.stateChangedAt) < date);
    return {
      asOf, date,
      inside: inside.map(map), steppedOut: steppedOut.map(map), passesBlocked: blocked, passNotReturned: notReturned.map(map),
      scheduledNoArrival: noArrival.map(map),
      carriedOver: [
        ...olderVisits.map((v) => ({ kind: 'visit' as const, visit: map(v) })),
        ...carriedPasses.map((p) => ({ kind: 'pass' as const, pass: p })),
      ],
    };
  }

  /** Counts used by the two jobs (P-23, P-24). */
  async counts(date: string) {
    const d = isoToDbDate(date);
    const [inside, steppedOut, scheduledNoArrival, olderOpen] = await Promise.all([
      this.prisma.visit.count({ where: { visitDate: d, status: 'inside' } }),
      this.prisma.visit.count({ where: { visitDate: d, status: 'stepped_out' } }),
      this.prisma.visit.count({ where: { visitDate: d, status: 'scheduled' } }),
      this.prisma.visit.count({ where: { visitDate: { lt: d }, status: { in: ['inside', 'stepped_out'] } } }),
    ]);
    const blockedAll = await this.prisma.pass.findMany({ where: { state: 'blocked' }, select: { stateChangedAt: true } });
    const blockedToday = blockedAll.filter((p) => istDateOf(p.stateChangedAt) === date).length;
    const blockedEarlier = blockedAll.filter((p) => istDateOf(p.stateChangedAt) < date).length;
    return { inside, steppedOut, scheduledNoArrival, blockedToday, olderOpen, blockedEarlier };
  }
}
