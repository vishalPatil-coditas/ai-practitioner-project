import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { Clock, decodeCursor, escapeLike, isoToDbDate, parseSort, sliceCursorPage, todayIst, AppError } from '../../../common';
import { PrismaService } from '../../../database';
import { VISIT_INCLUDE, toVisitDto, toVisitEventDto, type VisitDTO, type VisitEventDTO } from '../dto/visit.dto';
import type { ListVisitsFilters } from '../dto/scheduling.schemas';
import { DuplicateCheckService } from './duplicate-check.service';

export type QrResolution =
  | { kind: 'unknown' }
  | { kind: 'valid'; visitId: string }
  | { kind: 'wrong_date' | 'cancelled' | 'invalidated'; reason?: 'rescheduled'; visitId: string; candidateName: string; visitDate: string; slotStart: Date; phoneLast4: string };

const last4 = (p: string | null): string => (p ? p.replace(/\D/g, '').slice(-4) : '');

@Injectable()
export class VisitsQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly duplicates: DuplicateCheckService,
  ) {}

  private dto = (v: Parameters<typeof toVisitDto>[0]): VisitDTO => toVisitDto(v, this.clock.now());

  async get(id: string): Promise<VisitDTO> {
    const v = await this.prisma.visit.findUnique({ where: { id }, include: VISIT_INCLUDE });
    if (!v) throw new AppError('NOT_FOUND', { message: 'Visit not found' });
    return this.dto(v);
  }

  async list(f: ListVisitsFilters): Promise<{ items: VisitDTO[]; total: number }> {
    const today = todayIst(this.clock);
    const from = f.date ?? f.dateFrom;
    const to = f.date ?? f.dateTo;
    if (f.dateFrom && f.dateTo && (isoToDbDate(f.dateTo).getTime() - isoToDbDate(f.dateFrom).getTime()) / 86_400_000 > 366) {
      throw new AppError('VALIDATION_ERROR', { message: 'Date range too long', details: [{ path: 'dateTo', message: 'the range must not exceed 366 days' }] });
    }
    const where: Prisma.VisitWhereInput = {
      visitDate: from || to ? { ...(from ? { gte: isoToDbDate(from) } : {}), ...(to ? { lte: isoToDbDate(to) } : {}) } : isoToDbDate(today),
      ...(f.requirementId ? { requirementId: f.requirementId } : {}),
      ...(f.status ? { status: f.status } : {}),
      ...(f.late !== undefined ? { late: f.late } : {}),
      ...(f.ready !== undefined ? { ready: f.ready } : {}),
      ...(f.inviteStatus ? { inviteStatus: f.inviteStatus } : {}),
      ...(f.q
        ? { candidate: { OR: [{ name: { contains: escapeLike(f.q), mode: 'insensitive' } }, { phone: { contains: escapeLike(f.q) } }, { email: { contains: escapeLike(f.q), mode: 'insensitive' } }] } }
        : {}),
    };
    const terms = parseSort(f.sort, ['slotStart', 'candidateName', 'status', 'createdAt'], [{ field: 'slotStart', dir: 'asc' }]);
    const orderBy = terms.map((t) => (t.field === 'candidateName' ? { candidate: { name: t.dir } } : { [t.field]: t.dir }));
    const [rows, total] = await Promise.all([
      this.prisma.visit.findMany({ where, orderBy, include: VISIT_INCLUDE, skip: (f.page - 1) * f.pageSize, take: f.pageSize }),
      this.prisma.visit.count({ where }),
    ]);
    return { items: rows.map((r) => this.dto(r)), total };
  }

  /** R30–R32: all statuses of one date, grouped by requirement; fixed number of queries. */
  async dayView(date: string) {
    const rows = await this.prisma.visit.findMany({ where: { visitDate: isoToDbDate(date) }, include: VISIT_INCLUDE });
    const dtos = rows.map((r) => this.dto(r));
    const groups = new Map<string, { requirement: VisitDTO['requirement']; visits: VisitDTO[] }>();
    for (const d of dtos) {
      const g = groups.get(d.requirement.id) ?? { requirement: d.requirement, visits: [] };
      g.visits.push(d);
      groups.set(d.requirement.id, g);
    }
    const ordered = [...groups.values()].map((g) => ({
      ...g,
      visits: g.visits.sort((a, b) => a.slotStart.getTime() - b.slotStart.getTime() || a.candidate.name.localeCompare(b.candidate.name)),
    }));
    ordered.sort((a, b) => a.visits[0]!.slotStart.getTime() - b.visits[0]!.slotStart.getTime() || a.requirement.title.localeCompare(b.requirement.title));
    return { date, groups: ordered };
  }

  async getEvents(visitId: string, cursor: string | undefined, limit: number): Promise<{ items: VisitEventDTO[]; nextCursor: string | null }> {
    const exists = await this.prisma.visit.count({ where: { id: visitId } });
    if (!exists) throw new AppError('NOT_FOUND', { message: 'Visit not found' });
    const after = cursor ? BigInt(decodeCursor<{ id: string }>(cursor, { visitId }).id) : undefined;
    const rows = await this.prisma.visitEvent.findMany({ where: { visitId, ...(after !== undefined ? { id: { gt: after } } : {}) }, orderBy: { id: 'asc' }, take: limit + 1 });
    const page = sliceCursorPage(rows, limit, (r) => ({ id: r.id.toString() }), { visitId });
    return { items: page.items.map(toVisitEventDto), nextCursor: page.nextCursor };
  }

  /** R63. Takes the bare token (gate strips the IVM1. prefix). */
  async resolveQr(token: string, today: string): Promise<QrResolution> {
    const v = await this.prisma.visit.findUnique({ where: { qrToken: token }, include: { candidate: true } });
    if (!v) return { kind: 'unknown' };
    const info = { visitId: v.id, candidateName: v.candidate.name, visitDate: v.visitDate.toISOString().slice(0, 10), slotStart: v.slotStart, phoneLast4: last4(v.candidate.phone) };
    if (v.qrInvalidatedAt) return v.status === 'cancelled' ? { kind: 'cancelled', ...info } : { kind: 'invalidated', reason: 'rescheduled', ...info };
    if (info.visitDate !== today) return { kind: 'wrong_date', ...info };
    return { kind: 'valid', visitId: v.id };
  }

  /** Gate/TA lookup by name or phone for a date. */
  async searchByNameOrPhone(q: string, date: string, limit = 20): Promise<VisitDTO[]> {
    const term = q.trim();
    if (term.length < 2) return [];
    const rows = await this.prisma.visit.findMany({
      where: { visitDate: isoToDbDate(date), status: { notIn: ['cancelled', 'rescheduled'] }, candidate: { OR: [{ name: { contains: term, mode: 'insensitive' } }, { phone: { contains: term.replace(/[\s-]/g, '') } }] } },
      include: VISIT_INCLUDE,
      orderBy: { slotStart: 'asc' },
      take: limit,
    });
    return rows.map((r) => this.dto(r));
  }

  /** Candidates for an unscheduled arrival: same phone or e-mail, any date, still open (scheduled/no_show). */
  async matchForUnscheduled(q: { phone?: string | null; email?: string | null; name?: string | null }): Promise<VisitDTO[]> {
    const or: Prisma.CandidateWhereInput[] = [];
    if (q.phone) or.push({ phone: q.phone });
    if (q.email) or.push({ email: q.email.toLowerCase() });
    if (q.name && q.name.trim().length >= 3) or.push({ name: { equals: q.name.trim(), mode: 'insensitive' } });
    if (or.length === 0) return [];
    const rows = await this.prisma.visit.findMany({ where: { status: { in: ['scheduled', 'no_show'] }, candidate: { OR: or } }, include: VISIT_INCLUDE, orderBy: { slotStart: 'desc' }, take: 10 });
    return rows.map((r) => this.dto(r));
  }

  findDuplicates(q: { email?: string; phone?: string; visitDate: string; excludeVisitId?: string }) {
    return this.prisma.$transaction((tx) => this.duplicates.find(tx, q));
  }
}
