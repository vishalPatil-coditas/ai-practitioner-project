import type { TxClient } from '../../database/tx';

/** Multi-provider token, defined here (L0). Any module contributes a purge task; `jobs` consumes and runs them. */
export const HOUSEKEEPING_TASKS = Symbol('HOUSEKEEPING_TASKS');

export interface HousekeepingTask {
  name: string;
  run(ctx: { at: Date; tx?: TxClient }): Promise<{ affected: number }>;
}
