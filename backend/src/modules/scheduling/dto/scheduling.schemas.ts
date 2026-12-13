import { z } from 'zod';
import { BoolQuery, Email, IsoDate, IstDateTime, Phone, TrimmedString, Uuid, offsetQuery, strictObject } from '../../../common';

const opt = <T extends z.ZodTypeAny>(s: T) => s.optional();
const emptyToUndef = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const optText = (max: number) => z.preprocess(emptyToUndef, z.string().trim().max(max).optional());

// ───────── requirements ─────────
export const CreateRequirementBody = strictObject({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9._-]{2,40}$/, 'must be 2–40 characters of A-Z, 0-9, dot, dash or underscore'),
  title: TrimmedString(150, { min: 1 }),
  hiringManager: optText(150),
  panelText: optText(200),
});
export type CreateRequirementInput = z.infer<typeof CreateRequirementBody>;

/** `code` is immutable: a body containing it is 422 (strict schema, no `code` key). */
export const UpdateRequirementBody = strictObject({
  title: TrimmedString(150, { min: 1 }).optional(),
  hiringManager: z.string().trim().max(150).nullable().optional(),
  panelText: z.string().trim().max(200).nullable().optional(),
}).refine((b) => Object.keys(b).length > 0, { message: 'at least one field is required' });
export type UpdateRequirementInput = z.infer<typeof UpdateRequirementBody>;

export const ListRequirementsQuery = offsetQuery().extend({
  active: z.enum(['true', 'false', 'all']).default('true'),
  q: z.string().transform((s) => s.trim()).refine((s) => s.length === 0 || s.length >= 2, 'must be at least 2 characters').optional(),
  sort: z.string().optional(),
});
export type ListRequirementsFilters = z.infer<typeof ListRequirementsQuery>;

// ───────── visits ─────────
const CandidateBody = strictObject({ name: TrimmedString(120, { min: 1 }), email: Email, phone: Phone });

export const CreateVisitBody = strictObject({
  candidate: CandidateBody,
  requirementId: Uuid,
  visitDate: IsoDate,
  slotStart: IstDateTime,
  slotEnd: IstDateTime.optional(),
  panelText: optText(200),
  notes: optText(1000),
  notifyCandidate: z.boolean().optional(),
});
export type CreateVisitInput = z.infer<typeof CreateVisitBody>;

export const UpdateVisitBody = strictObject({
  candidate: strictObject({ name: TrimmedString(120, { min: 1 }).optional(), email: Email.optional(), phone: Phone.optional() }).optional(),
  requirementId: Uuid.optional(),
  slotStart: IstDateTime.optional(),
  slotEnd: IstDateTime.nullable().optional(),
  panelText: z.string().trim().max(200).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  notifyCandidate: z.boolean().optional(),
}).refine((b) => Object.keys(b).length > 0, { message: 'at least one field is required' });
export type UpdateVisitInput = z.infer<typeof UpdateVisitBody>;

export const RescheduleBody = strictObject({ visitDate: IsoDate, slotStart: IstDateTime, slotEnd: IstDateTime.optional() });
export type RescheduleInput = z.infer<typeof RescheduleBody>;

export const CancelBody = z.preprocess((v) => v ?? {}, strictObject({ reason: optText(300) }));
export type CancelInput = z.infer<typeof CancelBody>;

export const DuplicateCheckBody = strictObject({ email: Email.optional(), phone: Phone.optional(), visitDate: IsoDate, excludeVisitId: Uuid.optional() })
  .refine((b) => b.email !== undefined || b.phone !== undefined, { message: 'email or phone is required' });
export type DuplicateCheckInput = z.infer<typeof DuplicateCheckBody>;

const VISIT_STATUS = ['scheduled', 'arrived_waiting', 'inside', 'stepped_out', 'exited', 'no_show', 'cancelled', 'rescheduled'] as const;
const INVITE_STATUS = ['not_applicable', 'pending', 'sent', 'delivered', 'failed', 'bounced', 'complaint'] as const;

export const ListVisitsQuery = offsetQuery().extend({
  date: IsoDate.optional(),
  dateFrom: IsoDate.optional(),
  dateTo: IsoDate.optional(),
  requirementId: Uuid.optional(),
  status: z.enum(VISIT_STATUS).optional(),
  late: BoolQuery.optional(),
  ready: BoolQuery.optional(),
  inviteStatus: z.enum(INVITE_STATUS).optional(),
  q: z.string().transform((s) => s.trim()).refine((s) => s.length === 0 || s.length >= 2, 'must be at least 2 characters').optional(),
  sort: z.string().optional(),
}).refine((q) => !(q.dateFrom && q.dateTo) || q.dateTo >= q.dateFrom, { message: 'dateTo must not be before dateFrom', path: ['dateTo'] });
export type ListVisitsFilters = z.infer<typeof ListVisitsQuery>;

export const DayQuery = z.object({ date: IsoDate });
export const EventsQuery = z.object({
  cursor: z.string().max(500).optional(),
  limit: z.string().regex(/^[1-9]\d{0,2}$/, 'must be an integer between 1 and 200').transform(Number).pipe(z.number().max(200)).default('50' as never),
});
export const EmptyBody = z.preprocess((v) => v ?? {}, strictObject({}));
void opt;
