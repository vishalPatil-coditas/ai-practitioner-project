import { EmailComposer, formatDate, formatRange, formatTime, type TemplateSettings } from './email-composer.service';
import { fromHeader } from './invites.service';

const S: TemplateSettings = {
  inviteSubject: 'Interview on {{date}} at {{ time }} — {{officeName}}',
  inviteBody: 'Dear {{candidateName}},\nRole: {{requirementTitle}}\n{{qrImage}}\n{{privacyNotice}}',
  cancellationSubject: 'Cancelled {{date}}',
  cancellationBody: 'Dear {{candidateName}}, cancelled.\n{{privacyNotice}}',
  officeName: 'Acme <HQ>',
  officeAddress: '1 Road',
  reportingInstructions: 'Gate 2',
  privacyNotice: 'We keep your data 12 months.',
};
const start = new Date('2026-12-14T04:30:00Z'); // 10:00 IST Monday

describe('formatting (R72)', () => {
  it('date and 12-hour IST times without a leading zero', () => {
    expect(formatDate(start)).toBe('Monday, 14 December 2026');
    expect(formatTime(new Date('2026-12-14T04:00:00Z'))).toBe('9:30 AM');
    expect(formatTime(new Date('2026-12-14T08:30:00Z'))).toBe('2:00 PM');
    expect(formatTime(new Date('2026-12-13T18:30:00Z'))).toBe('12:00 AM');
    expect(formatRange(new Date('2026-12-14T04:00:00Z'), new Date('2026-12-14T04:45:00Z'))).toBe('9:30 AM - 10:15 AM IST');
    expect(formatRange(start, null)).toBe('10:00 AM IST');
  });
});

describe('EmailComposer', () => {
  const c = new EmailComposer();
  const compose = (kind: Parameters<EmailComposer['compose']>[0]['kind'], over: Partial<TemplateSettings> = {}, name = 'Asha <b>Rao</b>') =>
    c.compose({ kind, candidateName: name, requirementTitle: 'Backend', slotStart: start, slotEnd: null, settings: { ...S, ...over }, hasQr: kind !== 'cancellation' });

  it('renders placeholders (spaces tolerated), escapes HTML values, and places the QR block', () => {
    const r = compose('invite');
    expect(r.subject).toBe('Interview on Monday, 14 December 2026 at 10:00 AM IST — Acme <HQ>');
    expect(r.html).toContain('Asha &lt;b&gt;Rao&lt;/b&gt;');
    expect(r.html).not.toContain('<b>Rao');
    expect(r.html).toContain('cid:qr@ivm');
    expect(r.html).toContain('It is valid only on Monday, 14 December 2026.');
    expect(r.text).toContain('Show this QR code to Security at the gate');
    expect(r.text).toContain('We keep your data 12 months.');
    expect(r.qrCid).toBe('qr@ivm');
  });

  it('appends the QR block when the body has no {{qrImage}}', () => {
    const r = compose('invite', { inviteBody: 'Hi {{candidateName}}\n{{privacyNotice}}' });
    expect(r.html.indexOf('cid:qr@ivm')).toBeGreaterThan(r.html.indexOf('We keep your data'));
    expect(r.text.trim().endsWith('tell Security your name or phone number.')).toBe(true);
  });

  it('prefixes and lead lines for updated_invite and reschedule; cancellation has no QR and its own template', () => {
    expect(compose('updated_invite').subject.startsWith('Updated: ')).toBe(true);
    expect(compose('updated_invite').text.startsWith('Your interview details have been updated.')).toBe(true);
    expect(compose('reschedule').subject.startsWith('Rescheduled: ')).toBe(true);
    expect(compose('reschedule').text).toContain('Earlier QR codes no longer work.');
    const x = compose('cancellation');
    expect(x.subject).toBe('Cancelled Monday, 14 December 2026');
    expect(x.html).not.toContain('cid:');
    expect(x.qrCid).toBeNull();
  });

  it('strips CR/LF from the subject (header injection)', () => {
    const r = compose('invite', {}, 'Evil\r\nBcc: attacker@example.test');
    expect(r.subject).not.toMatch(/[\r\n]/);
    expect(compose('invite', { inviteSubject: 'A\r\nB {{candidateName}}' }, 'X\nY').subject).toBe('A B X Y');
  });
});

describe('fromHeader (R31)', () => {
  it('removes header-breaking characters, caps at 100, encodes non-ASCII, never spans lines', () => {
    expect(fromHeader('Acme, "Corp" <HQ>\r\nBcc: x', 'a@b.test')).toBe('Acme Corp HQBcc: x <a@b.test>');
    expect(fromHeader('x'.repeat(150), 'a@b.test')).toBe(`${'x'.repeat(100)} <a@b.test>`);
    expect(fromHeader('Café', 'a@b.test')).toMatch(/^=\?UTF-8\?B\?.+\?= <a@b\.test>$/);
    expect(fromHeader('"<>,', 'a@b.test')).toBe('a@b.test');
  });
});
