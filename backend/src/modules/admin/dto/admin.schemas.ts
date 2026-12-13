import { z } from 'zod';
import { IstDateTime, TEMPLATE_LIMITS, TrimmedString, strictObject, templateField } from '../../../common';

const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be HH:mm (24 h IST)');
const distinctInts = (min: number, max: number, minLen: number, maxLen: number) =>
  z.array(z.number().int().min(min).max(max)).min(minLen).max(maxLen).refine((a) => new Set(a).size === a.length, 'must not contain duplicates');

const text = (min: number, max: number) => z.string().trim().min(min).max(max);

export const UpdateSettingsBody = strictObject({
  passNumbers: distinctInts(1, 9999, 1, 200),
  graceMinutes: z.number().int().min(0).max(240),
  retentionMonths: z.number().int().min(1).max(120),
  officeDays: distinctInts(1, 7, 1, 7),
  officeOpenTime: HHMM,
  officeCloseTime: HHMM,
  endOfDayTime: HHMM,
  passesFullAlertMinutes: z.number().int().min(1).max(240),
  officeName: text(1, 150),
  officeAddress: text(1, 500),
  reportingInstructions: text(0, TEMPLATE_LIMITS.reportingInstructions),
  privacyNotice: text(1, TEMPLATE_LIMITS.privacyNotice),
  inviteSubject: templateField(TEMPLATE_LIMITS.subject).pipe(z.string().min(1)),
  inviteBody: templateField(TEMPLATE_LIMITS.body, { require: ['privacyNotice'] }).pipe(z.string().min(1)),
  cancellationSubject: templateField(TEMPLATE_LIMITS.subject, { forbid: ['qrImage'] }).pipe(z.string().min(1)),
  cancellationBody: templateField(TEMPLATE_LIMITS.body, { forbid: ['qrImage'] }).pipe(z.string().min(1)),
}).superRefine((b, ctx) => {
  if (!(b.officeOpenTime < b.officeCloseTime)) ctx.addIssue({ code: 'custom', path: ['officeCloseTime'], message: 'must be later than officeOpenTime' });
  if (!(b.officeCloseTime <= b.endOfDayTime)) ctx.addIssue({ code: 'custom', path: ['endOfDayTime'], message: 'must not be earlier than officeCloseTime' });
});
export type UpdateSettingsInput = z.infer<typeof UpdateSettingsBody>;

const Outcome = z.enum(['returned', 'not_returned', 'lost']);
export const CorrectBody = strictObject({
  reason: TrimmedString(500, { min: 10 }),
  set: strictObject({
    status: z.enum(['scheduled', 'arrived_waiting', 'inside', 'stepped_out', 'exited', 'no_show', 'cancelled']).optional(),
    firstArrivedAt: IstDateTime.optional(),
    arrivedAt: IstDateTime.optional(),
    admittedAt: IstDateTime.optional(),
    steppedOutAt: IstDateTime.optional(),
    exitedAt: IstDateTime.nullable().optional(),
    passNumber: z.number().int().min(1).max(9999).nullable().optional(),
    passOutcome: Outcome.nullable().optional(),
    slotStart: IstDateTime.optional(),
  }).refine((s) => Object.keys(s).length > 0, { message: 'at least one field is required' }),
});
export type CorrectInput = z.infer<typeof CorrectBody>;

export const UnblockBody = z.preprocess((v) => v ?? {}, strictObject({ note: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.string().trim().max(300).optional()) }));
export const AnonymiseBody = strictObject({ reason: TrimmedString(500, { min: 10 }) });
export const EmptyBody = z.preprocess((v) => v ?? {}, strictObject({}));
