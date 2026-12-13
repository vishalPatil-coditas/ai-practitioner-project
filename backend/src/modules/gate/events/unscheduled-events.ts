import { DomainEvent, EventNames } from '../../../common';

export class UnscheduledRecordedEvent extends DomainEvent {
  readonly eventName = EventNames.UnscheduledRecorded;
  constructor(readonly unscheduledId: string, readonly visitDate: string, readonly version: number) { super(); }
}
