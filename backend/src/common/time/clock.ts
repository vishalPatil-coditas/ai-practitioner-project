/** The only source of "now". Inject this; never call new Date()/Date.now() outside common/time. */
export abstract class Clock {
  abstract now(): Date;
}

export class SystemClock extends Clock {
  now(): Date {
    return new Date();
  }
}

/** Real wall-clock instant, for composing clocks (QaOffsetClock). Not for services: inject Clock. */
export const realNow = (): Date => new Date();
