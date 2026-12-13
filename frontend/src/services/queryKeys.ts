/** One place for every React Query key so live updates and mutations invalidate the same entries. */
export const qk = {
  session: ['session'] as const,
  dashboard: (date: string) => ['dashboard', 'snapshot', date] as const,
  dashboardAll: ['dashboard', 'snapshot'] as const,
  gate: ['gate', 'snapshot'] as const,
  day: (date: string) => ['schedule', 'day', date] as const,
  dayAll: ['schedule', 'day'] as const,
  requirements: ['requirements'] as const,
  history: (params: Record<string, string | number | undefined>) => ['reports', 'visits', params] as const,
  metrics: (params: Record<string, string | undefined>) => ['reports', 'metrics', params] as const,
  eod: (date: string) => ['reports', 'eod', date] as const,
  users: ['users'] as const,
  settings: ['admin', 'settings'] as const,
  audit: (params: Record<string, string | undefined>) => ['admin', 'audit', params] as const,
  alerts: ['alerts'] as const,
};
