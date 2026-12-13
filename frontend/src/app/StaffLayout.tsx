import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { Icon, LiveIndicator } from '@/components/ui';
import { signOut, useDemo, useDemoUser, resetDemo } from '@/demo/store';

const NAV = [
  ['/dashboard', 'dashboard', 'Dashboard'],
  ['/schedule', 'calendar', 'Schedule'],
] as const;

export function StaffLayout() {
  const user = useDemoUser();
  const { alerts } = useDemo();
  const nav = useNavigate();
  const open = alerts.filter((a) => a.requiresAck && !a.ackAt);
  const critical = open.some((a) => a.severity === 'critical');
  if (!user) return null;
  return (
    <div className="app-shell">
      <div className="demo-banner">Demo mode: data is fake and lives in your browser. Open the Gate in another tab to see changes appear. <button className="link-btn" onClick={resetDemo}>Reset demo data</button></div>
      <header className="appbar">
        <div className="brand"><span className="logo">IVM</span><span>Interview &amp; Visitor Mgmt</span></div>
        <nav className="nav" aria-label="Main">
          {NAV.map(([to, icon, label]) => (
            <NavLink key={to} to={to} aria-current={undefined} className={({ isActive }) => (isActive ? 'active' : '')} data-k={label.toLowerCase()}>
              <Icon name={icon} />{label}
            </NavLink>
          ))}
        </nav>
        <div className="right">
          <LiveIndicator />
          <button className={`bell${critical ? ' crit' : ''}`} aria-label={`Alerts, ${open.length} unacknowledged`} onClick={() => nav('/dashboard?panel=alerts')}>
            <Icon name="bell" className="" />
            {open.length > 0 && <span className="badge">{open.length}</span>}
          </button>
          <button className="usermenu" onClick={() => { signOut(); nav('/login'); }} title="Sign out">
            <span className="avatar">{user.name.split(' ').map((p) => p[0]).join('')}</span>
            <span>{user.name} <small>{user.role === 'ta' ? 'TA' : 'Admin'}</small></span>
            <Icon name="log-out" />
          </button>
        </div>
      </header>
      <Outlet />
    </div>
  );
}
