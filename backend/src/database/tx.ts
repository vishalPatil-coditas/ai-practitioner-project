import type { Prisma } from '@prisma/client';

/** A Prisma interactive-transaction client. Obtain one only via PrismaService.transaction(). */
export type TxClient = Prisma.TransactionClient;

type Callback = () => void | Promise<void>;

const registry = new WeakMap<object, Callback[]>();

/** Register a callback that runs after the transaction COMMITs, in registration order. Dropped on rollback. */
export function onCommit(tx: TxClient, cb: Callback): void {
  const list = registry.get(tx);
  if (list) {
    list.push(cb);
  } else {
    registry.set(tx, [cb]);
  }
}

/** Internal: take (and clear) the callbacks registered for a transaction. */
export function takeCommitCallbacks(tx: TxClient): Callback[] {
  const list = registry.get(tx) ?? [];
  registry.delete(tx);
  return list;
}

/** Internal: drop callbacks without running them (rollback or retry). */
export function discardCommitCallbacks(tx: TxClient): void {
  registry.delete(tx);
}
