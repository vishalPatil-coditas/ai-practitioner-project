import { z } from 'zod';
import { strictObject, templateField, TEMPLATE_LIMITS } from '../../../common';

const line = (max: number, min = 1) => z.string().trim().min(min).max(max);
export const TemplatePreviewBody = strictObject({
  inviteSubject: templateField(TEMPLATE_LIMITS.subject).pipe(z.string().min(1)).optional(),
  inviteBody: templateField(TEMPLATE_LIMITS.body, { require: ['privacyNotice'] }).pipe(z.string().min(1)).optional(),
  cancellationSubject: templateField(TEMPLATE_LIMITS.subject, { forbid: ['qrImage'] }).pipe(z.string().min(1)).optional(),
  cancellationBody: templateField(TEMPLATE_LIMITS.body, { forbid: ['qrImage'] }).pipe(z.string().min(1)).optional(),
  privacyNotice: line(TEMPLATE_LIMITS.privacyNotice).optional(),
  reportingInstructions: line(TEMPLATE_LIMITS.reportingInstructions, 0).optional(),
  officeName: line(150).optional(),
  officeAddress: line(500).optional(),
  kind: z.enum(['invite', 'cancellation']).default('invite'),
});
export type TemplatePreviewInput = z.infer<typeof TemplatePreviewBody>;
export const EmptyBody = z.preprocess((v) => v ?? {}, strictObject({}));
