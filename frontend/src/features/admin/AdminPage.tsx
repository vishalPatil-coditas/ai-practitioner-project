import { useState } from 'react';
import { Icon, Sheet } from '@/components/ui';
import { useAudit, useCreateUser, useSaveSettings, useSettings, useUserAction, useUsers } from '@/hooks/useData';
import { ApiError, messageOf } from '@/services/apiClient';
import { istHM } from '@/utils/time';
import type { SettingsDTO } from '@/types/api';

type Tab = 'settings' | 'users' | 'audit';

function SettingsTab() {
  const { data, error } = useSettings();
  const save = useSaveSettings();
  const [draft, setDraft] = useState<Partial<SettingsDTO>>({});
  const [msg, setMsg] = useState<string | null>(null);
  if (error) return <div className="alert critical" role="alert"><Icon name="alert" /><div><b>{messageOf(error)}</b></div></div>;
  if (!data) return <p>Loading…</p>;
  const v = { ...data, ...draft };
  const num = (k: 'graceMinutes' | 'retentionMonths' | 'passesFullAlertMinutes') => (e: { target: { value: string } }) => setDraft({ ...draft, [k]: Number(e.target.value) });
  const txt = (k: 'officeOpenTime' | 'officeCloseTime' | 'endOfDayTime' | 'officeName' | 'officeAddress' | 'privacyNotice') => (e: { target: { value: string } }) => setDraft({ ...draft, [k]: e.target.value });
  const submit = () => {
    const { version, ...body } = { ...data, ...draft } as SettingsDTO & Record<string, unknown>;
    delete (body as Record<string, unknown>).updatedAt; delete (body as Record<string, unknown>).updatedById; delete (body as Record<string, unknown>).id;
    save.mutate({ body, version }, {
      onSuccess: () => { setDraft({}); setMsg('Settings saved.'); },
      onError: (e) => setMsg(e instanceof ApiError && e.code === 'VERSION_CONFLICT' ? 'Someone else changed the settings. Reloaded; try again.' : messageOf(e)),
    });
  };
  return (
    <div className="card" style={{ maxWidth: 720 }}>
      <div className="card-h"><h3>Office settings</h3></div>
      <div className="card-b field" style={{ gap: 14 }}>
        {msg && <div className="alert warning" role="status"><Icon name="info" /><div><b>{msg}</b></div></div>}
        <div className="row" style={{ gap: 12 }}>
          <div className="field" style={{ flex: 1 }}><label htmlFor="s1">Late grace (minutes)</label><input id="s1" className="input" type="number" min={0} max={240} value={v.graceMinutes} onChange={num('graceMinutes')} /></div>
          <div className="field" style={{ flex: 1 }}><label htmlFor="s2">Retention (months)</label><input id="s2" className="input" type="number" min={1} max={120} value={v.retentionMonths} onChange={num('retentionMonths')} /></div>
          <div className="field" style={{ flex: 1 }}><label htmlFor="s3">Passes-full alert (minutes)</label><input id="s3" className="input" type="number" min={1} max={240} value={v.passesFullAlertMinutes} onChange={num('passesFullAlertMinutes')} /></div>
        </div>
        <div className="row" style={{ gap: 12 }}>
          <div className="field" style={{ flex: 1 }}><label htmlFor="s4">Office opens</label><input id="s4" className="input" type="time" value={v.officeOpenTime} onChange={txt('officeOpenTime')} /></div>
          <div className="field" style={{ flex: 1 }}><label htmlFor="s5">Office closes</label><input id="s5" className="input" type="time" value={v.officeCloseTime} onChange={txt('officeCloseTime')} /></div>
          <div className="field" style={{ flex: 1 }}><label htmlFor="s6">End of day</label><input id="s6" className="input" type="time" value={v.endOfDayTime} onChange={txt('endOfDayTime')} /></div>
        </div>
        <div className="field"><label htmlFor="s7">Pass numbers (comma separated)</label>
          <input id="s7" className="input" value={(draft.passNumbers ?? data.passNumbers).join(', ')} onChange={(e) => setDraft({ ...draft, passNumbers: e.target.value.split(',').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0) })} /></div>
        <div className="field"><label htmlFor="s8">Office name</label><input id="s8" className="input" value={v.officeName} onChange={txt('officeName')} /></div>
        <div className="field"><label htmlFor="s9">Office address</label><input id="s9" className="input" value={v.officeAddress} onChange={txt('officeAddress')} /></div>
        <div className="field"><label htmlFor="s10">Privacy notice (shown in every invite)</label><textarea id="s10" className="input" rows={3} value={v.privacyNotice} onChange={txt('privacyNotice')} /></div>
        <div className="row" style={{ gap: 8 }}><button className="btn btn-primary" disabled={Object.keys(draft).length === 0 || save.isPending} onClick={submit}>Save settings</button>{Object.keys(draft).length > 0 && <button className="btn btn-outline" onClick={() => setDraft({})}>Discard changes</button>}</div>
      </div>
    </div>
  );
}

function UsersTab() {
  const { data: users, error } = useUsers();
  const create = useCreateUser();
  const act = useUserAction();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ username: '', displayName: '', role: 'ta' });
  const [secret, setSecret] = useState<{ who: string; value: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const submit = () => create.mutate(form, {
    onSuccess: (r) => { setOpen(false); setSecret({ who: r.user.displayName, value: r.initialCredential }); setForm({ username: '', displayName: '', role: 'ta' }); },
    onError: (e) => setMsg(e instanceof ApiError && e.code === 'USERNAME_TAKEN' ? 'That username is taken.' : messageOf(e)),
  });
  return (
    <>
      <div className="toolbar"><span className="spacer" /><button className="btn btn-primary" onClick={() => setOpen(true)}><Icon name="plus" />Add user</button></div>
      {msg && <div className="alert warning" role="alert"><Icon name="info" /><div><b>{msg}</b></div><button className="btn btn-ghost btn-sm" onClick={() => setMsg(null)}>Dismiss</button></div>}
      {error && <div className="alert critical" role="alert"><Icon name="alert" /><div><b>{messageOf(error)}</b></div></div>}
      <div className="tbl-wrap"><table>
        <caption className="sr">Users</caption>
        <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th><th>Last sign-in</th><th><span className="sr">Actions</span></th></tr></thead>
        <tbody>
          {users?.map((u) => (
            <tr key={u.id}>
              <td><div className="name">{u.displayName}</div></td><td>{u.username}</td><td>{u.role}</td>
              <td>{u.active ? (u.lockedUntil ? 'Locked' : 'Active') : 'Deactivated'}</td><td className="num">{u.lastLoginAt ? `${u.lastLoginAt.slice(0, 10)} ${istHM(u.lastLoginAt)}` : '—'}</td>
              <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                {u.lockedUntil && <button className="btn btn-outline btn-sm" onClick={() => act.mutate({ id: u.id, action: 'unlock' })}>Unlock</button>}{' '}
                <button className="btn btn-outline btn-sm" onClick={() => act.mutate({ id: u.id, action: 'reset-credential' }, { onSuccess: (r) => setSecret({ who: u.displayName, value: (r as { initialCredential: string }).initialCredential }), onError: (e) => setMsg(messageOf(e)) })}>Reset credential</button>{' '}
                <button className="btn btn-outline btn-sm" onClick={() => act.mutate({ id: u.id, action: u.active ? 'deactivate' : 'activate' }, { onError: (e) => setMsg(e instanceof ApiError && e.code === 'INVALID_TRANSITION' ? 'You cannot do that to your own account.' : e instanceof ApiError && e.code === 'LAST_ADMIN' ? 'At least one active Admin must remain.' : messageOf(e)) })}>{u.active ? 'Deactivate' : 'Activate'}</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table></div>
      {open && (
        <Sheet title="Add user" onClose={() => setOpen(false)} footer={<><button className="btn btn-outline" onClick={() => setOpen(false)}>Cancel</button><button className="btn btn-primary" disabled={!form.username || !form.displayName || create.isPending} onClick={submit}>Create</button></>}>
          <div className="field"><label htmlFor="uu">Username</label><input id="uu" className="input" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></div>
          <div className="field"><label htmlFor="ud">Display name</label><input id="ud" className="input" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} /></div>
          <div className="field"><label htmlFor="ur">Role</label><select id="ur" className="select" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}><option value="ta">TA</option><option value="admin">Admin</option><option value="security">Security</option></select></div>
        </Sheet>
      )}
      {secret && (
        <Sheet title={`Credential for ${secret.who}`} sub="Shown once. Copy it now and share it securely." onClose={() => setSecret(null)} footer={<button className="btn btn-primary" onClick={() => setSecret(null)}>Done</button>}>
          <p className="num" style={{ fontSize: 'var(--fs-h2)', letterSpacing: 2 }}>{secret.value}</p>
        </Sheet>
      )}
    </>
  );
}

function AuditTab() {
  const [action, setAction] = useState('');
  const { data, error } = useAudit(action ? { action } : {});
  return (
    <>
      <div className="toolbar"><input className="input" aria-label="Action filter" placeholder="Action, e.g. pass.* or user.created" value={action} onChange={(e) => setAction(e.target.value.trim())} style={{ width: 280 }} /></div>
      {error && <div className="alert warning" role="status"><Icon name="info" /><div><b>{messageOf(error)}</b></div></div>}
      <div className="tbl-wrap"><table>
        <caption className="sr">Audit feed</caption>
        <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Entity</th><th>Reason</th></tr></thead>
        <tbody>
          {data?.length === 0 && <tr><td colSpan={5} className="muted">Nothing matches.</td></tr>}
          {data?.map((r) => (
            <tr key={`${r.source}-${r.id}`}>
              <td className="num">{r.at.slice(0, 10)} {istHM(r.at)}</td><td>{r.actorName ?? 'System'}</td><td>{r.action}</td><td className="num">{r.entityType}{r.entityId ? ` ${r.entityId.slice(0, 8)}` : ''}</td><td>{r.reason ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
    </>
  );
}

export default function AdminPage() {
  const [tab, setTab] = useState<Tab>('settings');
  return (
    <div className="page">
      <div className="page-h"><div><h1>Admin</h1><p>Settings, users and the audit trail</p></div></div>
      <div className="gate-tabs" role="tablist" aria-label="Admin sections" style={{ marginBottom: 12 }}>
        {(['settings', 'users', 'audit'] as Tab[]).map((t) => <button key={t} className="gtab" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t[0]!.toUpperCase() + t.slice(1)}</button>)}
      </div>
      {tab === 'settings' && <SettingsTab />}
      {tab === 'users' && <UsersTab />}
      {tab === 'audit' && <AuditTab />}
    </div>
  );
}
