import { AppError } from '../../common';
import { AdvisoryLock, lockXact, type TxClient } from '../../database';

const held = new WeakSet<object>();

/** Pool lock FIRST in the transaction (lock order: pool → Visit row → Pass row). 3 s lock timeout ⇒ 503. */
export async function takePoolLock(tx: TxClient): Promise<void> {
  try {
    await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '3s'`);
    await lockXact(tx, AdvisoryLock.PASS_POOL);
  } catch (e) {
    if (/lock timeout|55P03/i.test(String((e as Error).message))) throw new AppError('SERVICE_UNAVAILABLE', { message: 'The pass pool is busy, try again' });
    throw e;
  }
  held.add(tx);
}

export const poolLockHeld = (tx: TxClient): boolean => held.has(tx);
export function assertPoolLocked(tx: TxClient): void {
  if (!poolLockHeld(tx)) throw new Error('PassService: pool lock must be taken first');
}
