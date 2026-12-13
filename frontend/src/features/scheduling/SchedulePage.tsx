import { useMemo, useState, type FormEvent } from 'react';
import { Flag, Icon, Sheet, StatusBadge } from '@/components/ui';
import { useNow } from '@/hooks/useNow';
import { addVisit, cancelVisit, isLate, useDemo } from '@/demo/store';
import { istDate, istLong } from '@/demo/time';

const REQS = ['Java Senior Engineer|JR-1042', 'QA Engineer|JR-1051', 'Data Engineer|JR-1060'];
const SLOTS = Array.from({ length: 18 }, (_, i) => `${String(9 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);

/** India-only (PD-R9): 10-digit mobile starting 6–9, optional +91 / 0091 / 0 → E.164. */
function normalisePhone(raw: string): string | null {
  const m = /^(?:\+91|0091|0)?([6-9]\d{9})$/.exec(raw.replace(/[\s-]/g, ''));
  return m ? `+91${m[1]}` : null;
}

const inviteLabel: Record<string, string> = { delivered: 'Delivered', sent: 'Sent', bounced: 'Bounced', failed: 'Failed', pending: 'Queued' };

export default function SchedulePage() {
  const s = useDemo();
  const now = useNow();
  const date = istDate(now);
  const [open, setOpen] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [form, setForm] = useState({ name: '', email: '', phone: '', requirement: REQS[0]!, slot: '14:00', panel: '' });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const groups = useMemo(() => {
    const day = s.visits.filter((v) => v.date === date).sort((a, b) => a.slot.localeCompare(b.slot));
    const m = new Map<string, typeof day>();
    for (const v of day) m.set(v.requirement, [...(m.get(v.requirement) ?? []), v]);
    return [...m.entries()];
  }, [s.visits, date]);
  const problems = s.visits.filter((v) => v.date === date && (v.invite === 'bounced' || v.invite === 'failed')).length;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!form.name.trim()) errs.name = 'Enter the candidate name';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) errs.email = 'Enter a valid email address';
    const phone = normalisePhone(form.phone);
    if (!phone) errs.phone = 'Enter a 10-digit Indian mobile number';
    if (Object.keys(errs).length) return setErrors(errs);
    const dup = addVisit({ ...form, name: form.name.trim(), email: form.email.trim(), phone: phone!, date });
    if (dup) return setErrors({ form: dup });
    setErrors({});
    setOpen(false);
    setForm({ ...form, name: '', email: '', phone: '', panel: '' });
  };

  return (
    <div className="page">
      <div className="page-h">
        <div><h1>Schedule</h1><p>{istLong(now)} · visits grouped by requirement and slot</p></div>
        <div className="actions"><button className="btn btn-primary" onClick={() => setOpen(true)}><Icon name="plus" />Add visit</button></div>
      </div>
      {problems > 0 && <div className="alert warning" style={{ marginBottom: 8 }}><Icon name="mail-x" /><div><b>{problems} invite{problems > 1 ? 's' : ''} failed or bounced</b>Phone these candidates: their emails did not arrive.</div></div>}

      {groups.map(([req, list]) => (
        <section key={req}>
          <div className="group-h"><h2>{req}</h2><span className="ph">{list[0]?.reqCode}</span><span className="muted">{list.length} visits</span></div>
          <div className="tbl-wrap"><table>
            <caption className="sr">{req} visits</caption>
            <thead><tr><th>Slot</th><th>Candidate</th><th>Phone</th><th>Panel</th><th>Invite</th><th>Status</th><th><span className="sr">Actions</span></th></tr></thead>
            <tbody>
              {list.map((v) => (
                <tr key={v.id} className={isLate(v, now, s.graceMinutes) ? 'late' : ''}>
                  <td className="num"><b>{v.slot}</b></td>
                  <td><div className="name">{v.name}</div><div className="cell-sub">{v.email}</div></td>
                  <td className="num">{v.phone.slice(0, 5)}•••• {v.phone.slice(-4)}</td>
                  <td>{v.panel}</td>
                  <td>{v.invite === 'bounced' || v.invite === 'failed'
                    ? <Flag flag="invite_problem" label={`Invite ${inviteLabel[v.invite]!.toLowerCase()}`} />
                    : <span className="muted">{inviteLabel[v.invite]}</span>}</td>
                  <td><span className="chips"><StatusBadge status={v.status} />{isLate(v, now, s.graceMinutes) && <Flag flag="late" />}{v.ready && <Flag flag="ready" />}</span></td>
                  <td style={{ textAlign: 'right' }}>{v.status === 'scheduled' && <button className="btn btn-outline btn-sm" onClick={() => cancelVisit(v.id)}>Cancel</button>}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </section>
      ))}

      {open && (
        <Sheet title="Add visit" sub={istLong(now)} onClose={() => setOpen(false)}
          footer={<><button className="btn btn-outline" onClick={() => setOpen(false)}>Cancel</button><button className="btn btn-primary" form="visit-form">Save and send invite</button></>}>
          <form id="visit-form" className="field" style={{ gap: 14 }} onSubmit={submit} noValidate>
            {errors.form && <div className="alert critical" role="alert"><Icon name="alert" /><div><b>{errors.form}</b></div></div>}
            <div className="field"><label htmlFor="vn">Candidate name</label><input id="vn" className="input" value={form.name} onChange={set('name')} aria-invalid={!!errors.name} />{errors.name && <span className="err">{errors.name}</span>}</div>
            <div className="field"><label htmlFor="ve">Email</label><input id="ve" className="input" value={form.email} onChange={set('email')} aria-invalid={!!errors.email} />{errors.email && <span className="err">{errors.email}</span>}</div>
            <div className="field"><label htmlFor="vp">Mobile phone</label><input id="vp" className="input" value={form.phone} onChange={set('phone')} placeholder="98765 43210" aria-invalid={!!errors.phone} />{errors.phone && <span className="err">{errors.phone}</span>}</div>
            <div className="field"><label htmlFor="vr">Requirement</label><select id="vr" className="select" value={form.requirement} onChange={set('requirement')}>{REQS.map((r) => <option key={r} value={r}>{r.split('|')[0]}</option>)}</select></div>
            <div className="field"><label htmlFor="vs">Slot (IST)</label><select id="vs" className="select" value={form.slot} onChange={set('slot')}>{SLOTS.map((x) => <option key={x}>{x}</option>)}</select></div>
            <div className="field"><label htmlFor="vx">Panel (optional)</label><input id="vx" className="input" value={form.panel} onChange={set('panel')} /></div>
          </form>
        </Sheet>
      )}
    </div>
  );
}
