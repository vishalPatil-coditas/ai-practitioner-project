import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { del, get, patch, post, put } from '@/services/apiClient';
import { qk } from '@/services/queryKeys';
import type { AlertDTO, AuditRow, DashboardSnapshot, DayView, GateSnapshot, MetricsRow, PassOutcome, RequirementDTO, SettingsDTO, UserDTO, VisitDTO } from '@/types/api';

// ───────── reads ─────────
export const useDashboard = (date: string) => useQuery({ queryKey: qk.dashboard(date), queryFn: () => get<DashboardSnapshot>('/dashboard/snapshot', { query: { date } }), refetchInterval: 60_000 });
export const useGateSnapshot = () => useQuery({ queryKey: qk.gate, queryFn: () => get<GateSnapshot>('/gate/snapshot'), refetchInterval: 60_000 });
export const useDayView = (date: string) => useQuery({ queryKey: qk.day(date), queryFn: () => get<DayView>('/schedule/day', { query: { date } }), placeholderData: keepPreviousData });
export const useRequirements = () => useQuery({ queryKey: qk.requirements, queryFn: () => get<RequirementDTO[]>('/requirements', { query: { pageSize: 100 } }) });
export const useUsers = () => useQuery({ queryKey: qk.users, queryFn: () => get<UserDTO[]>('/users', { query: { pageSize: 100 } }) });
export const useSettings = () => useQuery({ queryKey: qk.settings, queryFn: () => get<SettingsDTO>('/admin/settings') });

export function useHistory(params: Record<string, string | number | undefined>) {
  return useQuery({ queryKey: qk.history(params), queryFn: () => get<VisitDTO[]>('/reports/visits', { query: params }), placeholderData: keepPreviousData });
}
export function useMetrics(params: Record<string, string | undefined>) {
  return useQuery({ queryKey: qk.metrics(params), queryFn: () => get<{ totals: MetricsRow; byDay: (MetricsRow & { date: string })[] }>('/reports/metrics', { query: params }) });
}
export function useAudit(params: Record<string, string | undefined>) {
  return useQuery({ queryKey: qk.audit(params), queryFn: () => get<AuditRow[]>('/admin/audit', { query: { ...params, limit: 50 } }) });
}

// ───────── mutations (the socket updates caches too; we invalidate so a missed event never leaves stale data) ─────────
function useInvalidating<V, R>(fn: (v: V) => Promise<R>, keys: readonly (readonly unknown[])[]) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => { keys.forEach((k) => void qc.invalidateQueries({ queryKey: k })); } });
}
const STAFF = [qk.dashboardAll, qk.dayAll, qk.alerts] as const;
const GATE = [['gate']] as const; // prefix: also refreshes gate search results

export const useSetReady = () => useInvalidating((v: { id: string; ready: boolean; version?: number }) => (v.ready ? post<VisitDTO>(`/visits/${v.id}/ready`, {}) : del<VisitDTO>(`/visits/${v.id}/ready`)), STAFF);
export const useNoShow = () => useInvalidating((v: { id: string; note?: string }) => post<VisitDTO>(`/visits/${v.id}/no-show`, v.note ? { note: v.note } : {}), STAFF);
export const useUndoNoShow = () => useInvalidating((v: { id: string; reason: string }) => post<VisitDTO>(`/visits/${v.id}/no-show/undo`, { reason: v.reason }), STAFF);
export const useAckAlert = () => useInvalidating((id: string) => post<AlertDTO>(`/alerts/${id}/ack`, {}), STAFF);
export const useAckAll = () => useInvalidating(() => post<{ acknowledged: number }>('/alerts/ack', { all: true }), STAFF);
export const useCancelVisit = () => useInvalidating((v: { id: string; version: number; reason?: string }) => post<VisitDTO>(`/visits/${v.id}/cancel`, v.reason ? { reason: v.reason } : {}, { ifMatch: v.version }), STAFF);
export const useResendInvite = () => useInvalidating((id: string) => post(`/visits/${id}/invites/resend`, {}), STAFF);
export const useCreateVisit = () => useInvalidating((b: object) => post<VisitDTO>('/visits', b, { idempotent: true }), STAFF);
export const useCreateRequirement = () => useInvalidating((b: { code: string; title: string }) => post<RequirementDTO>('/requirements', b), [qk.requirements]);

export const useArrive = () => useInvalidating((id: string) => post(`/gate/visits/${id}/arrive`, {}), GATE);
export const useAdmit = () => useInvalidating((v: { id: string; passNumber: number }) => post(`/gate/visits/${v.id}/admit`, { passNumber: v.passNumber }), GATE);
export const useExit = () => useInvalidating((v: { id: string; passOutcome: PassOutcome; kind: 'exit' | 'step-out' }) => post(`/gate/visits/${v.id}/${v.kind}`, { passOutcome: v.passOutcome }), GATE);
export const useLeftBeforeAdmit = () => useInvalidating((id: string) => post(`/gate/visits/${id}/left-before-admit`, {}), GATE);
export const useRecordUnscheduled = () => useInvalidating((b: { name: string; phone: string; note?: string }) => post('/unscheduled-arrivals', b, { idempotent: true }), GATE);
export const useBlockPass = () => useInvalidating((v: { number: number; reason: 'lost' | 'not_returned' }) => post(`/gate/passes/${v.number}/block`, { reason: v.reason }), GATE);

export const useSaveSettings = () => useInvalidating((v: { body: object; version: number }) => put<SettingsDTO>('/admin/settings', v.body, { ifMatch: v.version }), [qk.settings]);
export const useCreateUser = () => useInvalidating((b: { username: string; displayName: string; role: string }) => post<{ user: UserDTO; initialCredential: string }>('/users', b), [qk.users]);
export const useUserAction = () => useInvalidating((v: { id: string; action: 'deactivate' | 'activate' | 'unlock' | 'reset-credential' }) => post<UserDTO | { initialCredential: string }>(`/users/${v.id}/${v.action}`, {}), [qk.users]);
export const useRenameUser = () => useInvalidating((v: { id: string; version: number; displayName: string }) => patch<UserDTO>(`/users/${v.id}`, { displayName: v.displayName }, { ifMatch: v.version }), [qk.users]);

export interface PullSuggestion { visit: VisitDTO; lastContactOutcome: string | null }
export const usePullSuggestions = (visitId: string | null) => useQuery({
  queryKey: ['visits', visitId, 'pull-forward-suggestions'] as const,
  queryFn: () => get<PullSuggestion[]>(`/visits/${visitId}/pull-forward-suggestions`, { query: { limit: 5 } }),
  enabled: visitId !== null,
});
/** Moves `candidate` into the no-show's slot. `noShow` is replaced (it stays No-show; the candidate takes the slot). */
export const usePullForward = () => useInvalidating(
  (v: { candidate: VisitDTO; slotStart: string; replacesVisitId: string; notify: boolean }) => post<VisitDTO>(`/visits/${v.candidate.id}/pull-forward`,
    { slotStart: v.slotStart, replacesVisitId: v.replacesVisitId, notifyCandidate: v.notify }, { ifMatch: v.candidate.version, idempotent: true }),
  [...STAFF, qk.gate],
);
