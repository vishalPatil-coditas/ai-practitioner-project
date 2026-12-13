import { Prisma } from '@prisma/client';
import type { TxClient } from './tx';

export const AdvisoryLock = {
  /** Serialises every pass-pool change (admit, release, sync). Lock order: pool lock → Visit row → Pass row. */
  PASS_POOL: 7301,
} as const;

/** Take a transaction-scoped advisory lock; released automatically at COMMIT/ROLLBACK. */
export async function lockXact(tx: TxClient, key: number): Promise<void> {
  await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(${key})`);
}

/** Run fn while holding the pass-pool lock. Must be the first lock taken in the transaction. */
export async function withPoolLock<T>(tx: TxClient, fn: () => Promise<T>): Promise<T> {
  await lockXact(tx, AdvisoryLock.PASS_POOL);
  return fn();
}
