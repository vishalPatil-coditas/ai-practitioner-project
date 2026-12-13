import type { TxClient } from './tx';
import { discardCommitCallbacks, onCommit, takeCommitCallbacks } from './tx';

const fakeTx = () => ({}) as unknown as TxClient;

describe('onCommit registry [A6]', () => {
  it('returns callbacks in registration order and clears them', async () => {
    const tx = fakeTx();
    const order: number[] = [];
    onCommit(tx, () => void order.push(1));
    onCommit(tx, () => void order.push(2));
    for (const cb of takeCommitCallbacks(tx)) await cb();
    expect(order).toEqual([1, 2]);
    expect(takeCommitCallbacks(tx)).toEqual([]);
  });
  it('discard drops callbacks (rollback)', () => {
    const tx = fakeTx();
    onCommit(tx, () => undefined);
    discardCommitCallbacks(tx);
    expect(takeCommitCallbacks(tx)).toEqual([]);
  });
  it('keeps registries of different transactions apart', () => {
    const a = fakeTx(), b = fakeTx();
    onCommit(a, () => undefined);
    expect(takeCommitCallbacks(b)).toEqual([]);
    expect(takeCommitCallbacks(a)).toHaveLength(1);
  });
});
