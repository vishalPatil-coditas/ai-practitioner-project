import { DomainEvent, EventNames } from '../../../common';

export class SessionLockedEvent extends DomainEvent {
  readonly eventName = EventNames.SessionLocked;
  constructor(readonly userId: string, readonly sessionId: string, readonly reason: 'idle' | 'manual') { super(); }
}

export class SessionRevokedEvent extends DomainEvent {
  readonly eventName = EventNames.SessionRevoked;
  constructor(readonly userId: string, readonly sessionId: string, readonly reason: string) { super(); }
}
