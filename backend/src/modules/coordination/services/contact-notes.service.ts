import { Injectable } from '@nestjs/common';
import { AppError, Clock, EventBus, RequestContext, dbDateToIso } from '../../../common';
import { PrismaService } from '../../../database';
import { VisitsService } from '../../scheduling';
import type { ContactNoteInput } from '../dto/coordination.schemas';
import { VisitContactNotedEvent } from '../events/coordination-events';

@Injectable()
export class ContactNotesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visits: VisitsService,
    private readonly bus: EventBus,
    private readonly clock: Clock,
    private readonly ctx: RequestContext,
  ) {}

  private async authors(ids: string[]) {
    const users = ids.length ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true } }) : [];
    return new Map(users.map((u) => [u.id, u.displayName]));
  }

  private dto(n: { id: string; outcome: string; etaMinutes: number | null; note: string | null; authorId: string; createdAt: Date }, names: Map<string, string>, removed: boolean) {
    return { id: n.id, outcome: n.outcome, etaMinutes: n.etaMinutes, note: removed && n.note ? '[removed]' : n.note, author: { id: n.authorId, displayName: names.get(n.authorId) ?? '' }, createdAt: n.createdAt };
  }

  /** R70/R16: note text is the only PII on ContactNote. Called by admin's AnonymisationService only. */
  async anonymiseContactNotes(tx: import('../../../database').TxClient, visitIds: string[]): Promise<void> {
    if (visitIds.length === 0) return;
    await tx.contactNote.updateMany({ where: { visitId: { in: visitIds } }, data: { note: null } });
  }

  async list(visitId: string) {
    const v = await this.prisma.visit.findUnique({ where: { id: visitId }, include: { candidate: { select: { anonymisedAt: true } } } });
    if (!v) throw new AppError('NOT_FOUND', { message: 'Visit not found' });
    const rows = await this.prisma.contactNote.findMany({ where: { visitId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
    const names = await this.authors([...new Set(rows.map((r) => r.authorId))]);
    return rows.map((r) => this.dto(r, names, v.candidate.anonymisedAt !== null));
  }

  /** C-18/C-19: note text never reaches VisitEvent.data; the version is bumped so realtime refreshes dashboards. */
  async create(visitId: string, b: ContactNoteInput) {
    const actor = this.ctx.current()?.actor;
    return this.prisma.transaction(async (tx) => {
      const v = await tx.visit.findUnique({ where: { id: visitId }, include: { candidate: { select: { anonymisedAt: true } } } });
      if (!v) throw new AppError('NOT_FOUND', { message: 'Visit not found' });
      if (v.candidate.anonymisedAt) throw new AppError('INVALID_TRANSITION', { message: 'The candidate was anonymised', details: { reason: 'ANONYMISED' } });
      const n = await tx.contactNote.create({ data: { visitId, authorId: actor?.id as string, outcome: b.outcome, etaMinutes: b.etaMinutes ?? null, note: b.note ?? null, createdAt: this.clock.now() } });
      await this.visits.appendEvent(tx, visitId, 'contact_noted', { outcome: b.outcome, ...(b.etaMinutes ? { etaMinutes: b.etaMinutes } : {}) }, { bumpVersion: true, fromStatus: v.status, toStatus: v.status });
      const after = await tx.visit.findUniqueOrThrow({ where: { id: visitId }, select: { version: true } });
      this.bus.publishAfterCommit(tx, new VisitContactNotedEvent({ visitId, visitDate: dbDateToIso(v.visitDate), version: after.version }));
      return this.dto(n, await this.authors([n.authorId]), false);
    });
  }
}
