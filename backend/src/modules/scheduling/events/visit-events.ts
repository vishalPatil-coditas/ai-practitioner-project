import { DomainEvent, EventNames } from '../../../common';

interface VisitRef { visitId: string; visitDate: string; version: number }

export class VisitCreatedEvent extends DomainEvent {
  readonly eventName = EventNames.VisitCreated;
  constructor(readonly ref: VisitRef, readonly source: string) { super(); }
}
export class VisitUpdatedEvent extends DomainEvent {
  readonly eventName = EventNames.VisitUpdated;
  constructor(readonly ref: VisitRef, readonly changedFields: string[], readonly slotChanged: boolean, readonly emailChanged: boolean, readonly notifyCandidate: boolean) { super(); }
}
export class VisitRescheduledEvent extends DomainEvent {
  readonly eventName = EventNames.VisitRescheduled;
  constructor(readonly ref: VisitRef, readonly newVisit: VisitRef) { super(); }
}
export class VisitCancelledEvent extends DomainEvent {
  readonly eventName = EventNames.VisitCancelled;
  constructor(readonly ref: VisitRef) { super(); }
}
