import { DomainEvent, EventNames } from '../../../common';

export interface VisitRef { visitId: string; visitDate: string; version: number }

export class VisitReadyChangedEvent extends DomainEvent {
  readonly eventName = EventNames.VisitReadyChanged;
  constructor(readonly ref: VisitRef, readonly ready: boolean) { super(); }
}
export class VisitLateFlaggedEvent extends DomainEvent {
  readonly eventName = EventNames.VisitLateFlagged;
  constructor(readonly ref: VisitRef) { super(); }
}
export class VisitNoShowConfirmedEvent extends DomainEvent {
  readonly eventName = EventNames.VisitNoShowConfirmed;
  constructor(readonly ref: VisitRef) { super(); }
}
export class VisitNoShowUndoneEvent extends DomainEvent {
  readonly eventName = EventNames.VisitNoShowUndone;
  constructor(readonly ref: VisitRef) { super(); }
}
export class VisitPulledForwardEvent extends DomainEvent {
  readonly eventName = EventNames.VisitPulledForward;
  constructor(readonly ref: VisitRef, readonly notifyCandidate: boolean, readonly oldSlotStart: string, readonly newSlotStart: string) { super(); }
}
export class VisitContactNotedEvent extends DomainEvent {
  readonly eventName = EventNames.VisitContactNoted;
  constructor(readonly ref: VisitRef) { super(); }
}

export class AlertCreatedEvent extends DomainEvent {
  readonly eventName = EventNames.AlertCreated;
  constructor(readonly alert: unknown) { super(); }
}
export class AlertUpdatedEvent extends DomainEvent {
  readonly eventName = EventNames.AlertUpdated;
  constructor(readonly alert: unknown) { super(); }
}
export class UnscheduledResolvedEvent extends DomainEvent {
  readonly eventName = EventNames.UnscheduledResolved;
  constructor(readonly unscheduledId: string, readonly status: string, readonly visitId?: string) { super(); }
}
