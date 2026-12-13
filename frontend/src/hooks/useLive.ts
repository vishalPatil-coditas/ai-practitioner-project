import { useEffect, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getLiveStatus, startLive, subscribeLive } from '@/services/live';

/** Opens the live socket for a signed-in role and closes it on unmount. */
export function useLive(role: 'staff' | 'gate' | null): void {
  const qc = useQueryClient();
  useEffect(() => {
    if (!role) return undefined;
    return startLive(qc, role);
  }, [qc, role]);
}

export const useLiveStatus = () => useSyncExternalStore(subscribeLive, getLiveStatus, getLiveStatus);
