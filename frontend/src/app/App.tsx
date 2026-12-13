import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { IconSprite } from '@/components/IconSprite';
import { homeFor, useSession } from '@/hooks/useSession';
import { setUnauthenticatedHandler } from '@/services/apiClient';
import { qk } from '@/services/queryKeys';
import type { Role } from '@/types/api';
import { StaffLayout } from './StaffLayout';

const LoginPage = lazy(() => import('@/features/auth/LoginPage'));
const ChangeCredentialPage = lazy(() => import('@/features/auth/ChangeCredentialPage'));
const DashboardPage = lazy(() => import('@/features/dashboard/DashboardPage'));
const SchedulePage = lazy(() => import('@/features/scheduling/SchedulePage'));
const GatePage = lazy(() => import('@/features/gate/GatePage'));
const ReportsPage = lazy(() => import('@/features/reports/ReportsPage'));
const AdminPage = lazy(() => import('@/features/admin/AdminPage'));

const Loading = () => <p style={{ padding: 24 }}>Loading…</p>;

function RequireRole({ roles, children }: { roles: Role[]; children: React.ReactNode }) {
  const { data: me, isPending } = useSession();
  if (isPending) return <Loading />;
  if (!me) return <Navigate to="/login" replace />;
  if (me.user.mustChangeCredential && me.user.role !== 'security') return <Navigate to="/change-credential" replace />;
  if (!roles.includes(me.user.role)) return <Navigate to={homeFor(me.user.role)} replace />;
  return <>{children}</>;
}

function Home() {
  const { data: me, isPending } = useSession();
  if (isPending) return <Loading />;
  return <Navigate to={me ? homeFor(me.user.role) : '/login'} replace />;
}

export function App() {
  const qc = useQueryClient();
  useEffect(() => {
    setUnauthenticatedHandler(() => qc.setQueryData(qk.session, null));
    return () => setUnauthenticatedHandler(undefined);
  }, [qc]);
  return (
    <BrowserRouter>
      <IconSprite />
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/change-credential" element={<ChangeCredentialPage />} />
          <Route element={<RequireRole roles={['ta', 'admin']}><StaffLayout /></RequireRole>}>
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/schedule" element={<SchedulePage />} />
            <Route path="/reports" element={<ReportsPage />} />
          </Route>
          <Route path="/admin" element={<RequireRole roles={['admin']}><StaffLayout /></RequireRole>}>
            <Route index element={<AdminPage />} />
          </Route>
          <Route path="/gate" element={<RequireRole roles={['security']}><GatePage /></RequireRole>} />
          <Route path="*" element={<Home />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
