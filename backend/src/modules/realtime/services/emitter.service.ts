import { Injectable } from '@nestjs/common';
import type { Namespace } from 'socket.io';
import { Clock, toIstIso } from '../../../common';
import type { LiveEventName } from '../dto/live-events';

/** Typed emit that adds `ts` and skips empty rooms (R-30). The gateway hands over its namespace at init. */
@Injectable()
export class LiveEmitter {
  private ns?: Namespace;

  constructor(private readonly clock: Clock) {}

  attach(ns: Namespace): void {
    this.ns = ns;
  }

  get namespace(): Namespace {
    if (!this.ns) throw new Error('LiveEmitter not attached');
    return this.ns;
  }

  ts(): string {
    return toIstIso(this.clock.now());
  }

  hasMembers(room: string): boolean {
    return (this.ns?.adapter.rooms.get(room)?.size ?? 0) > 0;
  }

  emitTo(room: string, event: LiveEventName, data: object): boolean {
    if (!this.ns || !this.hasMembers(room)) return false;
    this.ns.to(room).emit(event, { ts: this.ts(), ...data });
    return true;
  }

  emitAll(event: LiveEventName, data: object): void {
    this.ns?.emit(event, { ts: this.ts(), ...data });
  }
}
