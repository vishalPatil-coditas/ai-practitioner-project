import type { QueryClient } from '@tanstack/react-query';
import { io, type Socket } from 'socket.io-client';
import type { AlertDTO, Counters, GateVisitDTO, PassDTO, PassSummary, UnscheduledDTO, VisitDTO } from '@/types/api';
import { deviceId } from './deviceId';
import { applyAlert, applyCounters, applyPasses, applyUnscheduled, applyVisitUpsert } from './liveCache';
import { qk } from './queryKeys';

export type LiveState = 'live' | 'reconnecting' | 'offline';
export interface LiveStatus { state: LiveState; locked: boolean; revoked: boolean }

let status: LiveStatus = { state: 'offline', locked: false, revoked: false };
const listeners = new Set<() => void>();
const set = (patch: Partial<LiveStatus>) => { status = { ...status, ...patch }; listeners.forEach((l) => l()); };
export const subscribeLive = (l: () => void): (() => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const getLiveStatus = (): LiveStatus => status;
export const setLocked = (locked: boolean): void => set({ locked });

/** R-26: socket for push, REST snapshots as the source of truth; every (re)connect refetches. */
export function startLive(qc: QueryClient, role: 'staff' | 'gate'): () => void {
  const socket: Socket = io('/live', { path: '/socket.io', transports: ['websocket', 'polling'], withCredentials: true, auth: { deviceId: deviceId() }, reconnectionDelayMax: 3000 });
  set({ state: 'reconnecting', revoked: false });

  const refetch = () => {
    void qc.invalidateQueries({ queryKey: role === 'staff' ? qk.dashboardAll : qk.gate });
    void qc.invalidateQueries({ queryKey: qk.alerts });
  };
  socket.on('connect', () => set({ state: 'live' }));
  socket.on('disconnect', () => set({ state: 'reconnecting' }));
  socket.on('connect_error', (e) => set({ state: e.message === 'UNAUTHENTICATED' ? 'offline' : 'reconnecting' }));
  socket.on('server.hello', (h: { locked: boolean }) => { set({ state: 'live', locked: h.locked }); refetch(); });
  socket.on('visit.upsert', (e: { visit: VisitDTO | GateVisitDTO }) => applyVisitUpsert(qc, e.visit, role));
  socket.on('counters.updated', (e: { date: string; counters: Counters; passes: PassSummary | null }) => applyCounters(qc, e.date, e.counters, e.passes));
  socket.on('passes.updated', (e: { passes: PassSummary; changed: PassDTO[] }) => applyPasses(qc, e.passes, e.changed));
  socket.on('alert.created', (e: { alert: AlertDTO }) => applyAlert(qc, e.alert));
  socket.on('alert.updated', (e: { alert: AlertDTO }) => applyAlert(qc, e.alert));
  socket.on('unscheduled.upsert', (e: { unscheduled: UnscheduledDTO }) => applyUnscheduled(qc, e.unscheduled, role));
  socket.on('settings.updated', () => { void qc.invalidateQueries({ queryKey: qk.settings }); refetch(); });
  socket.on('session.locked', () => set({ locked: true }));
  socket.on('session.revoked', () => { set({ revoked: true, state: 'offline' }); qc.setQueryData(qk.session, null); });
  socket.on('server.day_changed', () => refetch());

  return () => { socket.removeAllListeners(); socket.close(); set({ state: 'offline', locked: false }); };
}
