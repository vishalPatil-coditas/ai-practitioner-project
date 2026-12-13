import { checkTemplate } from './template-placeholders';
import { cancellationBodySchema, inviteBodySchema } from './template.schema';

describe('template placeholders [A16]', () => {
  it('normalises spaces inside braces and trims', () => {
    expect(checkTemplate('  Hi {{ candidateName }} on {{date}}  ')).toEqual({ ok: true, text: 'Hi {{candidateName}} on {{date}}' });
  });
  it('rejects unknown, case-different, triple-brace, unclosed and empty', () => {
    expect(checkTemplate('{{foo}}')).toMatchObject({ ok: false, issues: [{ reason: 'unknown_placeholder', placeholder: 'foo' }] });
    expect(checkTemplate('{{Date}}')).toMatchObject({ ok: false });
    expect(checkTemplate('{{{date}}}')).toMatchObject({ ok: false });
    expect(checkTemplate('Hello {{date')).toMatchObject({ ok: false, issues: expect.arrayContaining([{ reason: 'unclosed' }]) });
    expect(checkTemplate('   ')).toMatchObject({ ok: false, issues: [{ reason: 'empty' }] });
  });
  it('invite body requires {{privacyNotice}}', () => {
    expect(inviteBodySchema.safeParse('Hello {{candidateName}}').success).toBe(false);
    expect(inviteBodySchema.parse('Hello {{ candidateName }} {{privacyNotice}}')).toBe('Hello {{candidateName}} {{privacyNotice}}');
  });
  it('cancellation rejects {{qrImage}} and allows the rest; error messages never echo free text', () => {
    expect(cancellationBodySchema.safeParse('Bye {{qrImage}}').success).toBe(false);
    expect(cancellationBodySchema.safeParse('Bye {{candidateName}} {{privacyNotice}}').success).toBe(true);
    const r = cancellationBodySchema.safeParse('secret-text {{nope}}');
    expect(JSON.stringify(r)).not.toContain('secret-text');
  });
});
