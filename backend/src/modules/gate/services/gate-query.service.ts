import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { AppError, Clock, isoToDbDate, parseQrPayload, todayIst } from '../../../common';
import { PrismaService } from '../../../database';
import { VISIT_INCLUDE, VisitsQueryService, type VisitRow } from '../../scheduling';
import { toGateVisitDto, type GateTab, type GateVisitDTO } from '../dto/gate.dto';
import { PassQueryService } from './pass-query.service';
import { UnscheduledService } from './unscheduled.service';

const last4 = (p: string | null) => (p ? p.replace(/\D/g, '').slice(-4) || null : null);
const OPEN = { notIn: ['cancelled', 'rescheduled'] as ('cancelled' | 'rescheduled')[] };

@Injectable()
export class GateQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly passes: PassQueryService,
    private readonly visits: VisitsQueryService,
    private readonly unscheduled: UnscheduledService,
  ) {}

  today = (): string => todayIst(this.clock);

  private async map(rows: VisitRow[]): Promise<GateVisitDTO[]> {
    const free = (await this.passes.summary()).free;
    const asOf = this.clock.now();
    const today = this.today();
    return rows.map((r) => toGateVisitDto(r, asOf, today, free));
  }

  async one(id: string): Promise<GateVisitDTO> {
    const v = await this.prisma.visit.findUnique({ where: { id }, include: VISIT_INCLUDE });
    if (!v) throw new AppError('NOT_FOUND', { message: 'Visit not found' });
    return (await this.map([v]))[0]!;
  }

  /** G-1/G-2: read-only; errors carry the details the gate needs to prefill the unscheduled form. */
  async scan(raw: string): Promise<GateVisitDTO> {
    const token = parseQrPayload(raw);
    const unknown = () => new AppError('QR_UNKNOWN', { message: 'QR code not recognised', details: { canRecordUnscheduled: true } });
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw unknown();
    const r = await this.visits.resolveQr(token, this.today());
    if (r.kind === 'unknown') throw unknown();
    if (r.kind === 'valid') return this.one(r.visitId);
    const details = { visitId: r.visitId, candidateName: r.candidateName, visitDate: r.visitDate, slotStart: r.slotStart, phoneLast4: r.phoneLast4, canRecordUnscheduled: true };
    if (r.kind === 'cancelled') throw new AppError('QR_CANCELLED', { message: 'This visit was cancelled', details });
    if (r.kind === 'invalidated') throw new AppError('QR_INVALIDATED', { message: 'This QR code was replaced by a reschedule', details: { ...details, reason: 'rescheduled' } });
    throw new AppError('QR_WRONG_DATE', { message: 'This QR code is for another date', details });
  }

  /** G-3: today's visits, all statuses; name prefix first, then slot. Anonymised candidates never match. */
  async search(q: string): Promise<GateVisitDTO[]> {
    const term = q.trim();
    const digits = term.replace(/\D/g, '');
    const or: Prisma.CandidateWhereInput[] = [{ name: { contains: term, mode: 'insensitive' } }];
    if (digits.length >= 2 && /^[\d\s+()-]+$/.test(term)) or.push({ phone: { contains: digits } });
    const rows = await this.prisma.visit.findMany({
      where: { visitDate: isoToDbDate(this.today()), candidate: { anonymisedAt: null, OR: or } },
      include: VISIT_INCLUDE, orderBy: [{ slotStart: 'asc' }, { id: 'asc' }], take: 100,
    });
    const lower = term.toLowerCase();
    rows.sort((a, b) => Number(b.candidate.name.toLowerCase().startsWith(lower)) - Number(a.candidate.name.toLowerCase().startsWith(lower)));
    return this.map(rows.slice(0, 20));
  }

  /** G-5 (D25): today and ±30 days, for the unscheduled flow. No e-mail, notes or full phone. */
  async match(q: string) {
    const term = q.trim();
    const digits = term.replace(/\D/g, '');
    const today = this.today();
    const from = new Date(isoToDbDate(today).getTime() - 30 * 86_400_000);
    const to = new Date(isoToDbDate(today).getTime() + 30 * 86_400_000);
    const or: Prisma.CandidateWhereInput[] = [{ name: { contains: term, mode: 'insensitive' } }];
    if (digits.length >= 2 && /^[\d\s+()-]+$/.test(term)) or.push({ phone: { contains: digits } });
    const rows = await this.prisma.visit.findMany({
      where: { visitDate: { gte: from, lte: to }, candidate: { anonymisedAt: null, OR: or } },
      include: { candidate: true, requirement: true }, take: 200,
    });
    const todayMs = isoToDbDate(today).getTime();
    const eligible = rows.filter((v) => {
      const isToday = v.visitDate.getTime() === todayMs;
      return isToday ? ['scheduled', 'no_show', 'arrived_waiting', 'stepped_out', 'inside'].includes(v.status) : ['scheduled', 'no_show'].includes(v.status);
    });
    eligible.sort((a, b) => Math.abs(a.visitDate.getTime() - todayMs) - Math.abs(b.visitDate.getTime() - todayMs) || a.slotStart.getTime() - b.slotStart.getTime());
    return eligible.slice(0, 10).map((v) => ({ visitId: v.id, candidateName: v.candidate.name, phoneLast4: last4(v.candidate.phone), visitDate: v.visitDate.toISOString().slice(0, 10), requirementTitle: v.requirement.title, status: v.status }));
  }

  /** G-8: tab filters computed server-side (parity with the client). */
  async tab(tab: GateTab, date: string, q?: string): Promise<GateVisitDTO[]> {
    const rows = await this.prisma.visit.findMany({ where: { visitDate: isoToDbDate(date), status: OPEN }, include: VISIT_INCLUDE });
    const now = this.clock.now().getTime();
    const t = (d: Date | null) => d?.getTime() ?? 0;
    let list = rows;
    switch (tab) {
      case 'ready_queue': list = rows.filter((v) => v.status === 'arrived_waiting' && v.ready).sort((a, b) => t(a.readyAt) - t(b.readyAt) || t(a.slotStart) - t(b.slotStart) || a.id.localeCompare(b.id)); break;
      case 'waiting': list = rows.filter((v) => v.status === 'arrived_waiting').sort((a, b) => t(a.arrivedAt) - t(b.arrivedAt)); break;
      case 'inside': list = rows.filter((v) => v.status === 'inside').sort((a, b) => t(a.admittedAt) - t(b.admittedAt)); break;
      case 'stepped_out': list = rows.filter((v) => v.status === 'stepped_out').sort((a, b) => t(a.steppedOutAt) - t(b.steppedOutAt)); break;
      case 'expected_next_hour': list = rows.filter((v) => v.status === 'scheduled' && t(v.slotStart) <= now + 3_600_000).sort((a, b) => t(a.slotStart) - t(b.slotStart)); break;
      default: list = [...rows].sort((a, b) => t(a.slotStart) - t(b.slotStart));
    }
    if (q) {
      const needle = q.toLowerCase();
      list = list.filter((v) => v.candidate.name.toLowerCase().includes(needle) || (v.candidate.phone ?? '').includes(q.replace(/\D/g, '') || '\u0000'));
    }
    return this.map(list);
  }

  async snapshot(date: string) {
    const [visits, summary, passList, pending, settings] = await Promise.all([
      this.tab('all', date),
      this.passes.summary(),
      this.passes.list(),
      this.unscheduled.listPending(date),
      this.prisma.settings.findUniqueOrThrow({ where: { id: 1 }, select: { graceMinutes: true, passNumbers: true } }),
    ]);
    return { serverTime: this.clock.now(), date, passes: summary, passList, visits, unscheduledPending: pending, settings: { graceMinutes: settings.graceMinutes, passTotal: settings.passNumbers.length } };
  }
}
