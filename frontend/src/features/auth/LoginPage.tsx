import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Icon } from '@/components/ui';
import { DEMO_PIN, homeFor, signIn, useDemoUser } from '@/demo/store';

export default function LoginPage() {
  const user = useDemoUser();
  const nav = useNavigate();
  const [username, setUsername] = useState('');
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<string | null>(null);
  if (user) return <Navigate to={homeFor(user.role)} replace />;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const r = signIn(username, secret);
    if (r.ok) nav(homeFor(r.user.role), { replace: true });
    else setError(r.message);
  };
  const quick = (u: string, p: string) => { const r = signIn(u, p); if (r.ok) nav(homeFor(r.user.role), { replace: true }); };

  return (
    <div className="app-shell">
      <div className="auth-bg">
        <div className="card auth-card">
          <div className="brand"><span className="logo">IVM</span><span>Interview &amp; Visitor Management</span></div>
          {error && <div className="alert critical" role="alert"><Icon name="alert" /><div><b>{error}</b></div></div>}
          <form className="field" style={{ gap: 16 }} onSubmit={submit}>
            <div className="field"><label htmlFor="u">Username</label><input id="u" className="input" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" /></div>
            <div className="field">
              <label htmlFor="p">Password or PIN</label>
              <input id="p" className="input" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="current-password" />
              <span className="hint">Security staff: your 6-digit PIN.</span>
            </div>
            <button className="btn btn-primary" data-primary style={{ width: '100%' }}>Sign in</button>
          </form>
          <hr className="sep" />
          <p className="hint" style={{ textAlign: 'center' }}>Demo accounts (any password for staff, PIN {DEMO_PIN} for Security)</p>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
            <button className="btn btn-outline" onClick={() => quick('priya.nair', 'demo')}>Sign in as TA</button>
            <button className="btn btn-outline" onClick={() => quick('asha.rao', 'demo')}>Sign in as Admin</button>
            <button className="btn btn-outline" onClick={() => quick('ramesh.k', DEMO_PIN)}>Sign in as Security (Gate)</button>
          </div>
        </div>
      </div>
    </div>
  );
}
