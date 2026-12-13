import { Injectable } from '@nestjs/common';
import type { TxClient } from '../../database/tx';

export interface HousekeepingTask {
  name: string;
  run(ctx: { at: Date; tx?: TxClient }): Promise<{ affected: number }>;
}

/**
 * Defined here (L0). Registry standing in for the spec's HOUSEKEEPING_TASKS multi-provider token:
 * each table owner registers a purge task; `jobs` only consumes list() and runs them.
 */
@Injectable()
export class HousekeepingTasks {
  private readonly items = new Map<string, HousekeepingTask>();
  register(t: HousekeepingTask): void {
    this.items.set(t.name, t);
  }
  list(): HousekeepingTask[] {
    return [...this.items.values()];
  }
}
