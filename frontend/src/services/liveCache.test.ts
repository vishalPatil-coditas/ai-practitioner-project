import { QueryClient } from '@tanstack/react-query';
import type { DashboardSnapshot, GateSnapshot, GateVisitDTO, VisitDTO } from '@/types/api';
import { applyCounters, applyVisitUpsert, upsertById } from './liveCache';
import { qk } from './queryKeys';

const visit = (id: string, version: number, over: Partial<VisitDTO> = {}) => ({ id, version, visitDate: '2026-12-12', status: 'scheduled', ...over }) as VisitDTO;
const snapshot = (visits: VisitDTO[]) => ({ date: '2026-12-12', visits, counters: { computedAt: '2026-12-12T10:00:00+05:30', scheduled: 1 }, passes: { total: 15, inUse: 0, free: 15, blocked: 0 }, passList: [], alerts: [], unscheduledPending: [] }) as unknown as DashboardSnapshot;

describe('live cache rules (R-22)', () => {
  it('upsertById applies equal or newer versions and ignores older ones', () => {
    const list = [{ id: 'a', version: 3, n: 'x' }];
    expect(upsertById(list, { id: 'a', version: 3, n: 'y' })[0]!.n).toBe('y');
    expect(upsertById(list, { id: 'a', version: 2, n: 'old' })[0]!.n).toBe('x');
    expect(upsertById(list, { id: 'b', version: 1, n: 'new' })).toHaveLength(2);
  });

  it('staff visit upserts patch the snapshot of that date only', () => {
    const qc = new QueryClient();
    qc.setQueryData(qk.dashboard('2026-12-12'), snapshot([visit('a', 1)]));
    qc.setQueryData(qk.dashboard('2026-12-13'), { ...snapshot([]), date: '2026-12-13' });
    applyVisitUpsert(qc, visit('a', 2, { status: 'inside' }), 'staff');
    applyVisitUpsert(qc, visit('b', 1), 'staff');
    expect(qc.getQueryData<DashboardSnapshot>(qk.dashboard('2026-12-12'))!.visits.map((v) => [v.id, v.version, v.status])).toEqual([['a', 2, 'inside'], ['b', 1, 'scheduled']]);
    expect(qc.getQueryData<DashboardSnapshot>(qk.dashboard('2026-12-13'))!.visits).toEqual([]);
  });

  it('gate upserts drop cancelled/rescheduled visits from every tab', () => {
    const qc = new QueryClient();
    const g = (id: string, version: number, status: string) => ({ id, version, status, visitDate: '2026-12-12' }) as GateVisitDTO;
    qc.setQueryData(qk.gate, { date: '2026-12-12', visits: [g('a', 1, 'scheduled')], passes: {}, passList: [], unscheduledPending: [] } as unknown as GateSnapshot);
    applyVisitUpsert(qc, g('a', 2, 'cancelled'), 'gate');
    expect(qc.getQueryData<GateSnapshot>(qk.gate)!.visits).toEqual([]);
  });

  it('counters apply only when newer', () => {
    const qc = new QueryClient();
    qc.setQueryData(qk.dashboard('2026-12-12'), snapshot([]));
    const c = (t: string, scheduled: number) => ({ computedAt: t, scheduled }) as never;
    applyCounters(qc, '2026-12-12', c('2026-12-12T10:00:01+05:30', 5), null);
    applyCounters(qc, '2026-12-12', c('2026-12-12T09:59:00+05:30', 9), null);
    expect(qc.getQueryData<DashboardSnapshot>(qk.dashboard('2026-12-12'))!.counters.scheduled).toBe(5);
  });
});
