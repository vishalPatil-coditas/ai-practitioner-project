import type { QueryClient } from '@tanstack/react-query';
import type { AlertDTO, Counters, DashboardSnapshot, GateSnapshot, GateVisitDTO, PassDTO, PassSummary, UnscheduledDTO, VisitDTO } from '@/types/api';
import { qk } from './queryKeys';

/** R-22: apply an upsert only if its version is not older than the cached one. */
export function upsertById<T extends { id: string; version: number }>(list: T[], incoming: T): T[] {
  const i = list.findIndex((x) => x.id === incoming.id);
  if (i < 0) return [...list, incoming];
  if (incoming.version < (list[i] as T).version) return list;
  const next = list.slice();
  next[i] = incoming;
  return next;
}

type Setter<T> = (old: T | undefined) => T | undefined;
const update = <T,>(qc: QueryClient, key: readonly unknown[], fn: Setter<T>) => qc.setQueryData<T>(key, fn as never);

export function applyVisitUpsert(qc: QueryClient, visit: VisitDTO | GateVisitDTO, role: 'staff' | 'gate'): void {
  if (role === 'staff') {
    qc.setQueriesData<DashboardSnapshot>({ queryKey: qk.dashboardAll }, (old) => {
      if (!old || old.date !== (visit as VisitDTO).visitDate) return old;
      return { ...old, visits: upsertById(old.visits, visit as VisitDTO) };
    });
    qc.invalidateQueries({ queryKey: qk.dayAll });
  } else {
    update<GateSnapshot>(qc, qk.gate, (old) => {
      if (!old || old.date !== visit.visitDate) return old;
      if (visit.status === 'cancelled' || visit.status === 'rescheduled') return { ...old, visits: old.visits.filter((v) => v.id !== visit.id) };
      return { ...old, visits: upsertById(old.visits, visit as GateVisitDTO) };
    });
  }
}

export function applyCounters(qc: QueryClient, date: string, counters: Counters, passes: PassSummary | null): void {
  update<DashboardSnapshot>(qc, qk.dashboard(date), (old) => {
    if (!old || new Date(counters.computedAt) < new Date(old.counters.computedAt)) return old;
    return { ...old, counters, passes: passes ?? old.passes };
  });
}

export function applyPasses(qc: QueryClient, passes: PassSummary, changed: PassDTO[]): void {
  const merge = (list: PassDTO[]) => changed.reduce((acc, p) => {
    const i = acc.findIndex((x) => x.number === p.number);
    if (i < 0) return [...acc, p].sort((a, b) => a.number - b.number);
    if (p.version < (acc[i] as PassDTO).version) return acc;
    const next = acc.slice();
    next[i] = p;
    return next;
  }, list);
  qc.setQueriesData<DashboardSnapshot>({ queryKey: qk.dashboardAll }, (old) => (old && old.passes ? { ...old, passes, passList: merge(old.passList) } : old));
  update<GateSnapshot>(qc, qk.gate, (old) => (old ? { ...old, passes, passList: merge(old.passList) } : old));
}

export function applyAlert(qc: QueryClient, alert: AlertDTO): void {
  qc.setQueriesData<DashboardSnapshot>({ queryKey: qk.dashboardAll }, (old) => (old && old.passes !== null ? { ...old, alerts: upsertById(old.alerts, alert) } : old));
  qc.invalidateQueries({ queryKey: qk.alerts });
}

export function applyUnscheduled(qc: QueryClient, u: UnscheduledDTO, scope: 'staff' | 'gate'): void {
  const next = (list: UnscheduledDTO[]) => (u.status === 'pending_ta' ? upsertById(list, u) : list.filter((x) => x.id !== u.id));
  if (scope === 'staff') qc.setQueriesData<DashboardSnapshot>({ queryKey: qk.dashboardAll }, (old) => (old && old.date === u.visitDate ? { ...old, unscheduledPending: next(old.unscheduledPending) } : old));
  else update<GateSnapshot>(qc, qk.gate, (old) => (old && old.date === u.visitDate ? { ...old, unscheduledPending: next(old.unscheduledPending) } : old));
}
