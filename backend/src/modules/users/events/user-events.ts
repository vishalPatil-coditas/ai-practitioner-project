import { DomainEvent, EventNames } from '../../../common';

export class UserDeactivatedEvent extends DomainEvent {
  readonly eventName = EventNames.UserDeactivated;
  constructor(readonly userId: string) { super(); }
}

export class UserCredentialResetEvent extends DomainEvent {
  readonly eventName = EventNames.UserCredentialReset;
  constructor(readonly userId: string) { super(); }
}

export class UserRoleChangedEvent extends DomainEvent {
  readonly eventName = EventNames.UserRoleChanged;
  constructor(readonly userId: string, readonly from: string, readonly to: string) { super(); }
}
