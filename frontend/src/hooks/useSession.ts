import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, get, post } from '@/services/apiClient';
import { qk } from '@/services/queryKeys';
import type { Me } from '@/types/api';

/** `null` = signed out; `undefined` = still loading. */
export function useSession() {
  return useQuery<Me | null>({
    queryKey: qk.session,
    queryFn: async () => {
      try {
        return await get<Me>('/auth/me');
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 60_000,
    retry: false,
  });
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { username: string; secret: string }) => post<Me>('/auth/login', v),
    onSuccess: (me) => { qc.clear(); qc.setQueryData(qk.session, me); },
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => post('/auth/logout'),
    onSettled: () => { qc.clear(); qc.setQueryData(qk.session, null); },
  });
}

export const homeFor = (role: Me['user']['role']): string => (role === 'security' ? '/gate' : '/dashboard');
