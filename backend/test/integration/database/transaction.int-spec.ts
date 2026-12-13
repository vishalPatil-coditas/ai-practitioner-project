import { PrismaService } from '../../../src/database/prisma.service';
import { onCommit } from '../../../src/database/tx';
import { withPoolLock } from '../../../src/database/advisory-locks';
import { truncateApplicationTables } from '../../../src/database/seeds/dev/reset';

const db = new PrismaService();
beforeAll(() => db.$connect());
afterAll(() => db.$disconnect());
beforeEach(() => truncateApplicationTables(db));

describe('PrismaService.transaction [A6]', () => {
  it('runs onCommit callbacks in order after commit', async () => {
    const seen: string[] = [];
    const out = await db.transaction(async (tx) => {
      await tx.jobExecution.create({ data: { key: 'k1', jobName: 'j' } });
      onCommit(tx, () => void seen.push('a'));
      onCommit(tx, async () => void seen.push('b'));
      expect(seen).toEqual([]); // not before commit
      return 42;
    });
    expect(out).toBe(42);
    expect(seen).toEqual(['a', 'b']);
  });

  it('drops callbacks and rolls back on throw', async () => {
    const seen: string[] = [];
    await expect(
      db.transaction(async (tx) => {
        await tx.jobExecution.create({ data: { key: 'k2', jobName: 'j' } });
        onCommit(tx, () => void seen.push('x'));
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(seen).toEqual([]);
    expect(await db.jobExecution.count()).toBe(0);
  });

  it('a failing after-commit callback does not fail the transaction or stop later callbacks', async () => {
    const seen: string[] = [];
    await db.transaction(async (tx) => {
      onCommit(tx, () => { throw new Error('listener'); });
      onCommit(tx, () => void seen.push('after'));
    });
    expect(seen).toEqual(['after']);
  });

  it('withPoolLock serialises concurrent transactions on the pass-pool lock', async () => {
    const order: string[] = [];
    const slow = db.transaction((tx) => withPoolLock(tx, async () => {
      order.push('a-start');
      await new Promise((r) => setTimeout(r, 300));
      order.push('a-end');
    }));
    await new Promise((r) => setTimeout(r, 50));
    const fast = db.transaction((tx) => withPoolLock(tx, async () => void order.push('b')));
    await Promise.all([slow, fast]);
    expect(order).toEqual(['a-start', 'a-end', 'b']);
  });
});
