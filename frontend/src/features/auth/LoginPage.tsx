import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Icon } from '@/components/ui';
import { homeFor, useLogin, useSession } from '@/hooks/useSession';
import { ApiError, messageOf } from '@/services/apiClient';

function loginMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === 'INVALID_CREDENTIALS') {
      const left = (e.details as { attemptsRemaining?: number } | undefined)?.attemptsRemaining;
      return `Wrong username or password.${left !== undefined ? ` ${left} attempt${left === 1 ? '' : 's'} left before the account is locked.` : ''}`;
    }
    if (e.code === 'ACCOUNT_LOCKED') {
      const s = (e.details as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds ?? 900;
      return `This account is locked. Try again in ${Math.ceil(s / 60)} minute${s > 60 ? 's' : ''}, or ask an Admin to unlock it.`;
    }
    if (e.code === 'ACCOUNT_DEACTIVATED') return 'This account is deactivated. Ask an Admin.';
    if (e.code === 'RATE_LIMITED') return 'Too many attempts. Wait a minute and try again.';
  }
  return messageOf(e);
}

export default function LoginPage() {
  const { data: me } = useSession();
  const login = useLogin();
  const nav = useNavigate();
  const [username, setUsername] = useState('');
  const [secret, setSecret] = useState('');
  if (me) return <Navigate to={homeFor(me.user.role)} replace />;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    login.mutate({ username: username.trim(), secret }, { onSuccess: (m) => nav(homeFor(m.user.role), { replace: true }) });
  };

  return (
    <div className="app-shell">
      <div className="auth-bg">
        <div className="card auth-card">
          <div className="brand"><span className="logo">IVM</span><span>Interview &amp; Visitor Management</span></div>
          {login.error && <div className="alert critical" role="alert"><Icon name="alert" /><div><b>{loginMessage(login.error)}</b></div></div>}
          <form className="field" style={{ gap: 16 }} onSubmit={submit}>
            <div className="field"><label htmlFor="u">Username</label><input id="u" className="input" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoFocus /></div>
            <div className="field">
              <label htmlFor="p">Password or PIN</label>
              <input id="p" className="input" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="current-password" />
              <span className="hint">Security staff: your 6-digit PIN.</span>
            </div>
            <button className="btn btn-primary" data-primary style={{ width: '100%' }} disabled={login.isPending || !username || !secret}>{login.isPending ? 'Signing in…' : 'Sign in'}</button>
          </form>
        </div>
      </div>
    </div>
  );
}
