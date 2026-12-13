import { DomainEvent, EventNames } from '../../../common';

interface VisitRef { visitId: string; visitDate: string; version: number }

export class PassStateChangedEvent extends DomainEvent {
  readonly eventName = EventNames.PassStateChanged;
  constructor(readonly number: number, readonly from: string | null, readonly to: string, readonly reason?: string, readonly visitId?: string) { super(); }
}
export class PassPoolChangedEvent extends DomainEvent {
  readonly eventName = EventNames.PassPoolChanged;
  constructor(readonly summary: { total: number; inUse: number; free: number; blocked: number }) { super(); }
}
export class VisitArrivedEvent extends DomainEvent {
  readonly eventName = EventNames.VisitArrived;
  constructor(readonly ref: VisitRef, readonly reEntry: boolean, readonly backEntered: boolean, readonly source: string) { super(); }
}
export class VisitAdmittedEvent extends DomainEvent {
  readonly eventName = EventNames.VisitAdmitted;
  constructor(readonly ref: VisitRef, readonly passNumber: number, readonly backEntered: boolean) { super(); }
}
export class VisitSteppedOutEvent extends DomainEvent {
  readonly eventName = EventNames.VisitSteppedOut;
  constructor(readonly ref: VisitRef, readonly passOutcome: string | null) { super(); }
}
export class VisitExitedEvent extends DomainEvent {
  readonly eventName = EventNames.VisitExited;
  constructor(readonly ref: VisitRef, readonly passOutcome: string | null, readonly closeOpen: boolean) { super(); }
}
export class VisitLeftBeforeAdmitEvent extends DomainEvent {
  readonly eventName = EventNames.VisitLeftBeforeAdmit;
  constructor(readonly ref: VisitRef) { super(); }
}
