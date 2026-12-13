import type { Actor } from '../context/request-context';

export interface EventActor {
  kind: 'user' | 'system';
  id?: string;
  role?: Actor['role'];
  deviceId?: string;
}

/** Base filled by the bus; concrete events live in each module's events/ folder. */
export abstract class DomainEvent {
  abstract readonly eventName: string;
  eventId!: string;
  occurredAt!: Date;
  actor!: EventActor;
  requestId?: string;
}
