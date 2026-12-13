import { Injectable } from '@nestjs/common';
import { Clock, EventNames, OnDomainEvent, dbDateToIso, todayIst } from '../../../common';
import { PrismaService } from '../../../database';
import { InvitesService } from '../services/invites.service';

interface VisitRefEvent { ref: { visitId: string; visitDate: string }; source?: string; newVisit?: { visitId: string }; notifyCandidate?: boolean; emailChanged?: boolean }

/** R1–R4. Idempotent through coalescing and the job singletonKey. */
@Injectable()
export class VisitEventsListener {
  constructor(private readonly invites: InvitesService, private readonly prisma: PrismaService, private readonly clock: Clock) {}

  @OnDomainEvent(EventNames.VisitCreated)
  async onCreated(e: VisitRefEvent) {
    if (e.source === 'unscheduled') return;
    await this.invites.queue(e.ref.visitId, 'invite');
  }

  @OnDomainEvent(EventNames.VisitUpdated)
  async onUpdated(e: VisitRefEvent) {
    if (!(e.notifyCandidate || e.emailChanged)) return;
    const v = await this.prisma.visit.findUnique({ where: { id: e.ref.visitId }, select: { status: true } });
    if (v?.status === 'scheduled') await this.invites.queue(e.ref.visitId, 'updated_invite');
  }

  @OnDomainEvent(EventNames.VisitPulledForward)
  async onPulledForward(e: VisitRefEvent) {
    if (e.notifyCandidate) await this.invites.queue(e.ref.visitId, 'updated_invite');
  }

  @OnDomainEvent(EventNames.VisitRescheduled)
  async onRescheduled(e: VisitRefEvent) {
    const id = e.newVisit?.visitId;
    if (!id) return;
    const v = await this.prisma.visit.findUnique({ where: { id }, select: { status: true } });
    if (v?.status === 'scheduled') await this.invites.queue(id, 'reschedule');
  }

  @OnDomainEvent(EventNames.VisitCancelled)
  async onCancelled(e: VisitRefEvent) {
    const v = await this.prisma.visit.findUnique({ where: { id: e.ref.visitId }, select: { visitDate: true } });
    if (v && dbDateToIso(v.visitDate) >= todayIst(this.clock)) await this.invites.queue(e.ref.visitId, 'cancellation');
  }
}
