import { Injectable } from '@nestjs/common';
import { AppError } from '../../../common';
import type { TxClient } from '../../../database';
import { isoToDbDate } from '../../../common';

export interface DuplicateQuery {
  email?: string | null;
  phone?: string | null;
  visitDate: string; // IST YYYY-MM-DD
  excludeVisitId?: string;
}

/** The one duplicate rule (R10, R13): same date, same e-mail or phone, status not cancelled/rescheduled. */
@Injectable()
export class DuplicateCheckService {
  async find(tx: TxClient, q: DuplicateQuery): Promise<{ visitId: string; status: string; slotStart: Date }[]> {
    const or = [
      ...(q.email ? [{ candidate: { email: q.email.toLowerCase() } }] : []),
      ...(q.phone ? [{ candidate: { phone: q.phone } }, { phoneE164: q.phone }] : []),
    ];
    if (or.length === 0) return [];
    const rows = await tx.visit.findMany({
      where: {
        visitDate: isoToDbDate(q.visitDate),
        status: { notIn: ['cancelled', 'rescheduled'] },
        ...(q.excludeVisitId ? { id: { not: q.excludeVisitId } } : {}),
        OR: or,
      },
      select: { id: true, status: true, slotStart: true },
      orderBy: { slotStart: 'asc' },
    });
    return rows.map((r) => ({ visitId: r.id, status: r.status, slotStart: r.slotStart }));
  }

  async assertNone(tx: TxClient, q: DuplicateQuery): Promise<void> {
    const dup = (await this.find(tx, q))[0];
    if (dup) throw new AppError('DUPLICATE_VISIT', { message: 'This candidate already has a visit on that date', details: { existingVisitId: dup.visitId } });
  }
}
