import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { AppError, Clock, escapeLike, isoToDbDate, parseSort, todayIst } from '../../../common';
import { PrismaService } from '../../../database';
import { VISIT_INCLUDE, toVisitDto, type VisitDTO, type VisitRow } from '../../scheduling';
import type { HistoryFilters } from '../dto/report.schemas';
import { DashboardQueryService } from './dashboard-query.service';

const SORTABLE = ['visitDate', 'slotStart', 'candidateName', 'status', 'arrivedAt', 'waitSeconds', 'insideSeconds'] as const;
const NULLABLE = new Set(['arrivedAt']);

@Injectable()
export class HistoryService {
  constructor(private readonly prisma: PrismaService, private readonly clock: Clock, private readonly dashboard: DashboardQueryService) {}

  /** P-7: ordered, in range, span ≤ 366 inclusive days. Defaults to today (one bound given ⇒ the other equals it). */
  resolveRange(f: { dateFrom?: string; dateTo?: string }): { from: string; to: string } {
    const today = todayIst(this.clock);
    const from = f.dateFrom ?? f.dateTo ?? today;
    const to = f.dateTo ?? f.dateFrom ?? today;
    this.dashboard.assertDate(from);
    this.dashboard.assertDate(to);
    if ((isoToDbDate(to).getTime() - isoToDbDate(from).getTime()) / 86_400_000 + 1 > 366) {
      throw new AppError('VALIDATION_ERROR', { message: 'The range is too long', details: [{ path: 'dateTo', message: 'must not span more than 366 days' }] });
    }
    return { from, to };
  }

  where(f: Pick<HistoryFilters, 'requirementId' | 'status' | 'late' | 'q'>, from: string, to: string): Prisma.VisitWhereInput {
    const q = f.q && f.q.length >= 2 ? f.q : undefined;
    const digits = q?.replace(/\D/g, '') ?? '';
    return {
      visitDate: { gte: isoToDbDate(from), lte: isoToDbDate(to) },
      ...(f.requirementId ? { requirementId: f.requirementId } : {}),
      ...(f.status ? { status: { in: f.status } } : {}),
      ...(f.late !== undefined ? { late: f.late } : {}),
      ...(q ? { candidate: { OR: [{ name: { contains: escapeLike(q), mode: 'insensitive' } }, { email: { contains: escapeLike(q), mode: 'insensitive' } }, ...(digits.length >= 2 ? [{ phone: { contains: digits } }] : [])] } } : {}),
    };
  }

  private orderBy(sort: string | undefined): Prisma.VisitOrderByWithRelationInput[] {
    const terms = parseSort(sort, SORTABLE, [{ field: 'visitDate', dir: 'desc' }, { field: 'slotStart', dir: 'asc' }]);
    return terms.map((t) => {
      if (t.field === 'candidateName') return { candidate: { name: t.dir } };
      const col = t.field === 'waitSeconds' ? 'totalWaitSec' : t.field === 'insideSeconds' ? 'totalInsideSec' : t.field;
      if (t.field === 'id') return { id: t.dir };
      return NULLABLE.has(col) ? { [col]: { sort: t.dir, nulls: 'last' as const } } : { [col]: t.dir };
    });
  }

  async page(f: HistoryFilters): Promise<{ items: VisitDTO[]; total: number }> {
    const { from, to } = this.resolveRange(f);
    const where = this.where(f, from, to);
    const [rows, total] = await Promise.all([
      this.prisma.visit.findMany({ where, include: VISIT_INCLUDE, orderBy: this.orderBy(f.sort), skip: (f.page - 1) * f.pageSize, take: f.pageSize }),
      this.prisma.visit.count({ where }),
    ]);
    const asOf = this.clock.now();
    return { items: rows.map((r) => toVisitDto(r, asOf)), total };
  }

  /** P-19: keyset pages of 1000 by (visitDate, slotStart, id) for the CSV stream. */
  async *stream(f: HistoryFilters, from: string, to: string): AsyncGenerator<VisitRow[]> {
    const where = this.where(f, from, to);
    let cursor: { id: string } | undefined;
    for (;;) {
      const rows = await this.prisma.visit.findMany({
        where, include: VISIT_INCLUDE, orderBy: [{ visitDate: 'asc' }, { slotStart: 'asc' }, { id: 'asc' }], take: 1000,
        ...(cursor ? { cursor, skip: 1 } : {}),
      });
      if (rows.length === 0) return;
      yield rows;
      if (rows.length < 1000) return;
      cursor = { id: rows[rows.length - 1]!.id };
    }
  }

  count(f: HistoryFilters, from: string, to: string): Promise<number> {
    return this.prisma.visit.count({ where: this.where(f, from, to) });
  }
}
