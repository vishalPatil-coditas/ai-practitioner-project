import { DomainEvent, EventNames } from '../../../common';

export class InviteStatusChangedEvent extends DomainEvent {
  readonly eventName = EventNames.InviteStatusChanged;
  constructor(readonly visitId: string, readonly emailMessageId: string, readonly inviteStatus: string) { super(); }
}
