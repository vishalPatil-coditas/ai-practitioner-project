import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Icon } from '@/components/ui';
import { homeFor, useSession } from '@/hooks/useSession';
import { messageOf, post } from '@/services/apiClient';
import { qk } from '@/services/queryKeys';

export default function ChangeCredentialPage() {
  const { data: me, isPending } = useSession();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const change = useMutation({ mutationFn: () => post('/auth/change-credential', { currentSecret: current, newSecret: next }) });
  if (isPending) return null;
  if (!me) return <Navigate to="/login" replace />;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    change.mutate(undefined, { onSuccess: async () => { await qc.invalidateQueries({ queryKey: qk.session }); nav(homeFor(me.user.role), { replace: true }); } });
  };
  const tooShort = next.length > 0 && next.length < 10;
  return (
    <div className="app-shell">
      <div className="auth-bg">
        <div className="card auth-card">
          <div className="brand"><span className="logo">IVM</span><span>Choose a new password</span></div>
          <p className="hint">You must set your own password before continuing. Use at least 10 characters.</p>
          {change.error && <div className="alert critical" role="alert"><Icon name="alert" /><div><b>{messageOf(change.error)}</b></div></div>}
          <form className="field" style={{ gap: 16 }} onSubmit={submit}>
            <div className="field"><label htmlFor="c">Current password</label><input id="c" className="input" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" /></div>
            <div className="field"><label htmlFor="n">New password</label><input id="n" className="input" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" aria-invalid={tooShort} />{tooShort && <span className="err">At least 10 characters</span>}</div>
            <button className="btn btn-primary" data-primary style={{ width: '100%' }} disabled={change.isPending || !current || next.length < 10}>Save and continue</button>
          </form>
        </div>
      </div>
    </div>
  );
}
