import { useQuery } from '@tanstack/react-query';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { Icon, LiveIndicator } from '@/components/ui';
import { useLive, useLiveStatus } from '@/hooks/useLive';
import { useOnline } from '@/hooks/useOnline';
import { useLogout, useSession } from '@/hooks/useSession';
import { get } from '@/services/apiClient';
import { qk } from '@/services/queryKeys';

interface Summary { unacked: number; byType: Record<string, number> }

export function StaffLayout() {
  const { data: me } = useSession();
  const online = useOnline();
  const nav = useNavigate();
  const logout = useLogout();
  useLive('staff');
  const live = useLiveStatus();
  const { data: summary } = useQuery({ queryKey: qk.alerts, queryFn: () => get<Summary>('/alerts/summary'), refetchInterval: 30_000 });
  if (!me) return null;
  const isAdmin = me.user.role === 'admin';
  const unacked = summary?.unacked ?? 0;
  const critical = (summary?.byType.passes_full ?? 0) > 0;
  const nav_: readonly (readonly [string, string, string])[] = [
    ['/dashboard', 'dashboard', 'Dashboard'], ['/schedule', 'calendar', 'Schedule'], ['/reports', 'file', 'Reports'], ...(isAdmin ? [['/admin', 'sliders', 'Admin'] as const] : []),
  ];
  const initials = me.user.displayName.split(' ').map((p) => p[0]).join('').slice(0, 2);
  return (
    <div className="app-shell">
      <header className="appbar">
        <div className="brand"><span className="logo">IVM</span><span>Interview &amp; Visitor Mgmt</span></div>
        <nav className="nav" aria-label="Main">
          {nav_.map(([to, icon, label]) => (
            <NavLink key={to} to={to} className={({ isActive }) => (isActive ? 'active' : '')} data-k={label.toLowerCase()}>
              <Icon name={icon} />{label}
            </NavLink>
          ))}
        </nav>
        <div className="right">
          <LiveIndicator state={live.state} />
          <button className={`bell${critical ? ' crit' : ''}`} aria-label={`Alerts, ${unacked} unacknowledged`} onClick={() => nav('/dashboard?panel=alerts')}>
            <Icon name="bell" className="" />
            {unacked > 0 && <span className="badge">{unacked}</span>}
          </button>
          <button className="usermenu" onClick={() => logout.mutate(undefined, { onSettled: () => nav('/login') })} title="Sign out">
            <span className="avatar">{initials}</span>
            <span>{me.user.displayName} <small>{isAdmin ? 'Admin' : 'TA'}</small></span>
            <Icon name="log-out" />
          </button>
        </div>
      </header>
      {!online && <div className="banner" role="alert" style={{ margin: '8px 16px' }}><Icon name="info" />You are offline. What you see may be out of date and actions will not be saved. Use the paper log and enter it later.</div>}
      <Outlet />
    </div>
  );
}
