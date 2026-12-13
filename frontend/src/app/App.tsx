import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { IconSprite } from '@/components/IconSprite';
import { homeFor, useDemoUser } from '@/demo/store';
import type { Role } from '@/demo/types';
import { StaffLayout } from './StaffLayout';

const LoginPage = lazy(() => import('@/features/auth/LoginPage'));
const DashboardPage = lazy(() => import('@/features/dashboard/DashboardPage'));
const SchedulePage = lazy(() => import('@/features/scheduling/SchedulePage'));
const GatePage = lazy(() => import('@/features/gate/GatePage'));

function RequireRole({ roles, children }: { roles: Role[]; children: React.ReactNode }) {
  const user = useDemoUser();
  if (!user) return <Navigate to="/login" replace />;
  if (!roles.includes(user.role)) return <Navigate to={homeFor(user.role)} replace />;
  return <>{children}</>;
}

function Home() {
  const user = useDemoUser();
  return <Navigate to={user ? homeFor(user.role) : '/login'} replace />;
}

export function App() {
  return (
    <BrowserRouter>
      <IconSprite />
      <Suspense fallback={<p style={{ padding: 24 }}>Loading…</p>}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route element={<RequireRole roles={['ta', 'admin']}><StaffLayout /></RequireRole>}>
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/schedule" element={<SchedulePage />} />
          </Route>
          <Route path="/gate" element={<RequireRole roles={['security']}><GatePage /></RequireRole>} />
          <Route path="*" element={<Home />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
