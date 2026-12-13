import { beforeEach, describe, expect, it } from 'vitest';
import { admit, arrive, counters, exitVisit, resetDemo, setReady, signIn, isLate } from './store';
import { slotMs } from './time';
import { istHM } from './time';

// state is module-level; read it through counters() after each action
import * as store from './store';

const snapshot = () => JSON.parse(localStorage.getItem('ivm-demo-state-v1') ?? '{}') as { visits: { id: string; name: string; status: string; ready: boolean; pass?: number }[]; passes: { number: number; state: string }[] };
const byName = (n: string) => snapshot().visits.find((v) => v.name === n)!;

describe('demo store mirrors the server rules', () => {
  beforeEach(() => resetDemo());

  it('admit needs Ready and a free pass; exit with not_returned blocks the pass', () => {
    const waiting = byName('V. Pillai'); // waiting, not ready
    expect(admit(waiting.id, 2)).toBe('Waiting for TA to mark Ready');
    expect(setReady(waiting.id, true)).toBeNull();
    expect(admit(waiting.id, 4)).toMatch(/not available/); // pass 4 is in use
    expect(admit(waiting.id, 2)).toBeNull();
    expect(byName('V. Pillai')).toMatchObject({ status: 'inside', pass: 2, ready: false });
    expect(exitVisit(waiting.id, 'not_returned')).toBeNull();
    expect(snapshot().passes.find((p) => p.number === 2)?.state).toBe('blocked');
  });

  it('a returned pass becomes free again', () => {
    const a = byName('A. Sharma');
    expect(exitVisit(a.id, 'returned')).toBeNull();
    expect(snapshot().passes.find((p) => p.number === 4)?.state).toBe('free');
  });

  it('arrive only from scheduled or stepped_out', () => {
    expect(arrive(byName('A. Sharma').id)).toMatch(/cannot/);
    expect(arrive(byName('P. Kulkarni').id)).toBeNull();
  });

  it('late = slot + grace passed; counters identity: arrived counts every visit with an arrival', () => {
    const v = { date: '2026-12-12', slot: '10:00', status: 'scheduled' } as never;
    expect(isLate(v, slotMs('2026-12-12', '10:14'), 15)).toBe(false);
    expect(isLate(v, slotMs('2026-12-12', '10:15'), 15)).toBe(true);
    const c = counters(JSON.parse(localStorage.getItem('ivm-demo-state-v1')!), Date.now());
    expect(c.pool.total).toBe(15);
    expect(c.arrived).toBeGreaterThan(0);
    expect(istHM(Date.parse('2026-12-12T04:30:00Z'))).toBe('10:00');
  });

  it('Security PIN sign-in', () => {
    expect(signIn('ramesh.k', '000000')).toMatchObject({ ok: false });
    expect(signIn('ramesh.k', store.DEMO_PIN)).toMatchObject({ ok: true });
  });
});
