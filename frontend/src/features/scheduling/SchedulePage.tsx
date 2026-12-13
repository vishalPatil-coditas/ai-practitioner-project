import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Flag, Icon, Sheet, StatusBadge } from '@/components/ui';
import { useCancelVisit, useCreateRequirement, useCreateVisit, useDayView, useRequirements, useResendInvite } from '@/hooks/useData';
import { useNow } from '@/hooks/useNow';
import { ApiError, messageOf } from '@/services/apiClient';
import type { VisitDTO } from '@/types/api';
import { addDays, istDate, istHM, istLong } from '@/utils/time';
import { normalisePhone } from '@/utils/phone';

const INVITE_LABEL: Record<string, string> = { delivered: 'Delivered', sent: 'Sent', bounced: 'Bounced', failed: 'Failed', complaint: 'Complaint', pending: 'Queued', not_applicable: '—' };

export default function SchedulePage() {
  const now = useNow();
  const today = istDate(now);
  const [params, setParams] = useSearchParams();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') ?? '') ? (params.get('date') as string) : today;
  const { data: day, isPending, error } = useDayView(date);
  const reqs = useRequirements();
  const createVisit = useCreateVisit();
  const createReq = useCreateRequirement();
  const cancel = useCancelVisit();
  const resend = useResendInvite();
  const [open, setOpen] = useState(false);
  const [reqOpen, setReqOpen] = useState(false);
  const [cancelFor, setCancelFor] = useState<VisitDTO | null>(null);
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [form, setForm] = useState({ name: '', email: '', phone: '', requirementId: '', date, slot: '14:00', panelText: '' });
  const [rf, setRf] = useState({ code: '', title: '' });
  const [msg, setMsg] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const go = (d: string) => { const n = new URLSearchParams(params); if (d === today) n.delete('date'); else n.set('date', d); setParams(n); };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!form.name.trim()) errs.name = 'Enter the candidate name';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) errs.email = 'Enter a valid email address';
    const phone = normalisePhone(form.phone);
    if (!phone) errs.phone = 'Enter a 10-digit Indian mobile number';
    if (!form.requirementId) errs.requirementId = 'Choose a requirement';
    if (Object.keys(errs).length) return setErrors(errs);
    createVisit.mutate(
      { candidate: { name: form.name.trim(), email: form.email.trim().toLowerCase(), phone }, requirementId: form.requirementId, visitDate: form.date, slotStart: `${form.date}T${form.slot}:00+05:30`, ...(form.panelText.trim() ? { panelText: form.panelText.trim() } : {}) },
      {
        onSuccess: () => { setOpen(false); setErrors({}); setForm((f) => ({ ...f, name: '', email: '', phone: '', panelText: '' })); },
        onError: (er) => {
          if (er instanceof ApiError && er.code === 'DUPLICATE_VISIT') setErrors({ form: 'This candidate already has a visit on that date.' });
          else setErrors({ form: messageOf(er) });
        },
      },
    );
  };

  const problems = (day?.groups ?? []).flatMap((g) => g.visits).filter((v) => ['bounced', 'failed', 'complaint'].includes(v.inviteStatus)).length;

  return (
    <div className="page">
      <div className="page-h">
        <div><h1>Schedule</h1><p>{istLong(`${date}T12:00:00+05:30`)} · visits grouped by requirement and slot</p></div>
        <div className="actions">
          <button className="btn btn-outline btn-icon" aria-label="Previous day" onClick={() => go(addDays(date, -1))}><Icon name="chevron-left" /></button>
          <input className="input" type="date" aria-label="Date" value={date} onChange={(e) => e.target.value && go(e.target.value)} style={{ width: 160 }} />
          <button className="btn btn-outline btn-icon" aria-label="Next day" onClick={() => go(addDays(date, 1))}><Icon name="chevron-right" /></button>
          <button className="btn btn-outline" onClick={() => setReqOpen(true)}>New requirement</button>
          <button className="btn btn-primary" onClick={() => { setForm((f) => ({ ...f, date, requirementId: f.requirementId || reqs.data?.[0]?.id || '' })); setOpen(true); }}><Icon name="plus" />Add visit</button>
        </div>
      </div>
      {msg && <div className="alert warning" role="alert"><Icon name="info" /><div><b>{msg}</b></div><button className="btn btn-ghost btn-sm" onClick={() => setMsg(null)}>Dismiss</button></div>}
      {problems > 0 && <div className="alert warning" style={{ marginBottom: 8 }}><Icon name="mail-x" /><div><b>{problems} invite{problems > 1 ? 's' : ''} failed or bounced</b>Phone these candidates: their emails did not arrive.</div></div>}
      {isPending && <p>Loading…</p>}
      {error && <div className="alert critical" role="alert"><Icon name="alert" /><div><b>{messageOf(error)}</b></div></div>}
      {day && day.groups.length === 0 && <p className="muted">No visits on this date.</p>}

      {day?.groups.map((g) => (
        <section key={g.requirement.id}>
          <div className="group-h"><h2>{g.requirement.title}</h2><span className="ph">{g.requirement.code}</span><span className="muted">{g.visits.length} visits</span></div>
          <div className="tbl-wrap"><table>
            <caption className="sr">{g.requirement.title} visits</caption>
            <thead><tr><th>Slot</th><th>Candidate</th><th>Phone</th><th>Panel</th><th>Invite</th><th>Status</th><th><span className="sr">Actions</span></th></tr></thead>
            <tbody>
              {g.visits.map((v) => (
                <tr key={v.id} className={v.late && v.status === 'scheduled' ? 'late' : ''}>
                  <td className="num"><b>{istHM(v.slotStart)}</b></td>
                  <td><div className="name">{v.candidate.name}</div><div className="cell-sub">{v.candidate.email}</div></td>
                  <td className="num">{v.candidate.phone ? `${v.candidate.phone.slice(0, 6)}•••• ${v.candidate.phone.slice(-4)}` : '—'}</td>
                  <td>{v.panelText ?? ''}</td>
                  <td>{['bounced', 'failed', 'complaint'].includes(v.inviteStatus)
                    ? <Flag flag="invite_problem" label={`Invite ${INVITE_LABEL[v.inviteStatus]!.toLowerCase()}`} />
                    : <span className="muted">{INVITE_LABEL[v.inviteStatus]}</span>}</td>
                  <td><span className="chips"><StatusBadge status={v.status} />{v.late && <Flag flag="late" />}{v.ready && <Flag flag="ready" />}</span></td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {v.status === 'scheduled' && v.inviteStatus !== 'not_applicable' && <button className="btn btn-outline btn-sm" onClick={() => resend.mutate(v.id, { onError: (er) => setMsg(er instanceof ApiError && er.code === 'RATE_LIMITED' ? 'Wait a minute before resending.' : messageOf(er)), onSuccess: () => setMsg('Invite queued.') })}>Resend</button>}{' '}
                    {v.status === 'scheduled' && <button className="btn btn-outline btn-sm" onClick={() => { setReason(''); setCancelFor(v); }}>Cancel</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </section>
      ))}

      {open && (
        <Sheet title="Add visit" sub={istLong(`${form.date}T12:00:00+05:30`)} onClose={() => setOpen(false)}
          footer={<><button className="btn btn-outline" onClick={() => setOpen(false)}>Cancel</button><button className="btn btn-primary" form="visit-form" disabled={createVisit.isPending}>{createVisit.isPending ? 'Saving…' : 'Save and send invite'}</button></>}>
          <form id="visit-form" className="field" style={{ gap: 14 }} onSubmit={submit} noValidate>
            {errors.form && <div className="alert critical" role="alert"><Icon name="alert" /><div><b>{errors.form}</b></div></div>}
            <div className="field"><label htmlFor="vn">Candidate name</label><input id="vn" className="input" value={form.name} onChange={set('name')} aria-invalid={!!errors.name} />{errors.name && <span className="err">{errors.name}</span>}</div>
            <div className="field"><label htmlFor="ve">Email</label><input id="ve" className="input" value={form.email} onChange={set('email')} aria-invalid={!!errors.email} />{errors.email && <span className="err">{errors.email}</span>}</div>
            <div className="field"><label htmlFor="vp">Mobile phone</label><input id="vp" className="input" value={form.phone} onChange={set('phone')} placeholder="98765 43210" aria-invalid={!!errors.phone} />{errors.phone && <span className="err">{errors.phone}</span>}</div>
            <div className="field"><label htmlFor="vr">Requirement</label>
              <select id="vr" className="select" value={form.requirementId} onChange={set('requirementId')}><option value="">Choose…</option>{reqs.data?.map((r) => <option key={r.id} value={r.id}>{r.title} ({r.code})</option>)}</select>
              {errors.requirementId && <span className="err">{errors.requirementId}</span>}</div>
            <div className="row" style={{ gap: 12 }}>
              <div className="field" style={{ flex: 1 }}><label htmlFor="vd">Date</label><input id="vd" className="input" type="date" min={today} value={form.date} onChange={set('date')} /></div>
              <div className="field" style={{ flex: 1 }}><label htmlFor="vs">Slot (IST)</label><input id="vs" className="input" type="time" step={300} value={form.slot} onChange={set('slot')} /></div>
            </div>
            <div className="field"><label htmlFor="vx">Panel (optional)</label><input id="vx" className="input" value={form.panelText} onChange={set('panelText')} /></div>
          </form>
        </Sheet>
      )}

      {reqOpen && (
        <Sheet title="New requirement" onClose={() => setReqOpen(false)}
          footer={<><button className="btn btn-outline" onClick={() => setReqOpen(false)}>Cancel</button>
            <button className="btn btn-primary" disabled={!rf.code.trim() || !rf.title.trim() || createReq.isPending} onClick={() => createReq.mutate({ code: rf.code.trim(), title: rf.title.trim() }, { onSuccess: () => { setReqOpen(false); setRf({ code: '', title: '' }); }, onError: (er) => setMsg(er instanceof ApiError && er.code === 'CODE_TAKEN' ? 'That code is already used.' : messageOf(er)) })}>Create</button></>}>
          <div className="field"><label htmlFor="rc">Code</label><input id="rc" className="input" value={rf.code} onChange={(e) => setRf({ ...rf, code: e.target.value })} placeholder="JR-1042" /></div>
          <div className="field"><label htmlFor="rt">Title</label><input id="rt" className="input" value={rf.title} onChange={(e) => setRf({ ...rf, title: e.target.value })} /></div>
        </Sheet>
      )}

      {cancelFor && (
        <Sheet title={`Cancel ${cancelFor.candidate.name}'s visit?`} sub="A cancellation email is sent to the candidate." onClose={() => setCancelFor(null)}
          footer={<><button className="btn btn-outline" onClick={() => setCancelFor(null)}>Keep visit</button>
            <button className="btn btn-destructive" disabled={cancel.isPending} onClick={() => cancel.mutate({ id: cancelFor.id, version: cancelFor.version, reason: reason.trim() || undefined }, { onSuccess: () => setCancelFor(null), onError: (er) => { setCancelFor(null); setMsg(er instanceof ApiError && er.code === 'VERSION_CONFLICT' ? 'Someone else changed this visit. Reloaded.' : messageOf(er)); } })}>Cancel visit</button></>}>
          <div className="field"><label htmlFor="cr">Reason (optional)</label><input id="cr" className="input" value={reason} onChange={(e) => setReason(e.target.value)} /><span className="hint">Don't enter phone numbers or emails.</span></div>
        </Sheet>
      )}
    </div>
  );
}
