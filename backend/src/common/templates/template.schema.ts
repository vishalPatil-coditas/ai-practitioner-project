import { z } from 'zod';
import { checkTemplate, TEMPLATE_LIMITS, type TemplateCheckOptions } from './template-placeholders';

const describe = (i: { reason: string; placeholder?: string }) => (i.placeholder ? `${i.reason}: {{${i.placeholder}}}` : i.reason);

/** A template text field: trimmed, normalised, placeholder-checked. Messages name the offender, never user input. */
export function templateField(max: number, opts: TemplateCheckOptions = {}) {
  return z
    .string()
    .max(max)
    .transform((value, ctx) => {
      const r = checkTemplate(value, opts);
      if (!r.ok) {
        for (const i of r.issues) ctx.addIssue({ code: 'custom', message: describe(i) });
        return z.NEVER;
      }
      return r.text;
    });
}

export const inviteSubjectSchema = templateField(TEMPLATE_LIMITS.subject);
export const inviteBodySchema = templateField(TEMPLATE_LIMITS.body, { require: ['privacyNotice'] });
export const cancellationSubjectSchema = templateField(TEMPLATE_LIMITS.subject, { forbid: ['qrImage'] });
export const cancellationBodySchema = templateField(TEMPLATE_LIMITS.body, { forbid: ['qrImage'] });
