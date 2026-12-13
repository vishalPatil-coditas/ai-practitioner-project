import { Clock } from '../../src/common/time/clock';
import { parseInstant } from '../../src/common/time/ist';

/** Deterministic Clock. Offset-less strings are IST (the product rule). */
export class FakeClock extends Clock {
  private t: Date;
  private frozen = false;
  constructor(start = '2026-12-12T10:30:00+05:30') {
    super();
    this.t = parseInstant(start);
  }
  now(): Date {
    return new Date(this.t);
  }
  set(iso: string): this {
    this.t = parseInstant(iso);
    return this;
  }
  /** Shorthand: `clock.at('2026-12-12 10:30')` (IST). */
  at(istLocal: string): this {
    return this.set(istLocal.replace(' ', 'T') + (/[+-]\d\d:\d\d$|Z$/.test(istLocal) ? '' : '+05:30'));
  }
  advance(ms: number): this {
    if (!this.frozen) this.t = new Date(this.t.getTime() + ms);
    return this;
  }
  advanceMinutes(min: number): this {
    return this.advance(min * 60_000);
  }
  freeze(): this {
    this.frozen = true;
    return this;
  }
  unfreeze(): this {
    this.frozen = false;
    return this;
  }
}
