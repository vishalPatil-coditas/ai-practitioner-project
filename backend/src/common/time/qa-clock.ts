import { Clock } from './clock';

export interface QaClockIo {
  /** Returns the file contents, or undefined when the file does not exist. */
  read(path: string): string | undefined;
}

/**
 * Staging QA clock (PD-R11f): real now + a forward-only offset read from a file, cached up to 1 s.
 * Wired only when AppConfig.qa.enabled (refused in production by config).
 */
export class QaOffsetClock extends Clock {
  private cached = { offsetMs: 0, at: Number.NEGATIVE_INFINITY };

  constructor(
    private readonly file: string,
    private readonly io: QaClockIo,
    private readonly realNow: () => Date,
  ) {
    super();
  }

  now(): Date {
    const real = this.realNow();
    if (real.getTime() - this.cached.at >= 1000) {
      this.cached = { offsetMs: this.readOffset(), at: real.getTime() };
    }
    return new Date(real.getTime() + this.cached.offsetMs);
  }

  private readOffset(): number {
    const raw = this.io.read(this.file);
    if (!raw) return 0;
    try {
      const v = (JSON.parse(raw) as { offsetMs?: unknown }).offsetMs;
      return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0; // forward only
    } catch {
      return 0;
    }
  }
}
