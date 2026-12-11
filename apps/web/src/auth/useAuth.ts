import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { AuthStatus, MeUser } from '@kaloria/shared';
import { api } from '../lib/api';

export const meKey = ['auth', 'me'] as const;

export function useMe() {
  return useQuery({
    queryKey: meKey,
    queryFn: () => api<{ user: MeUser | null }>('/auth/me').then((r) => r.user),
    staleTime: 5 * 60_000,
    retry: (n, e) => n < 2 && (e as { status?: number }).status !== 401,
  });
}

export function useAuthStatus() {
  return useQuery({ queryKey: ['auth', 'status'], queryFn: () => api<AuthStatus>('/auth/status') });
}

export function useSetMe() {
  const qc = useQueryClient();
  return (u: MeUser | null) => {
    qc.setQueryData(meKey, u);
    if (!u) qc.clear();
  };
}
