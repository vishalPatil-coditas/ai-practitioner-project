import { z } from 'zod';
import { IstDateTime, Uuid, strictObject } from '../../../common';

const trimmed = (min: number, max: number) => z.string().trim().min(min).max(max);
export const EmptyBody = z.preprocess((v) => v ?? {}, strictObject({}));
export const NoShowBody = z.preprocess((v) => v ?? {}, strictObject({ note: trimmed(1, 500).optional() }));
export const NoShowUndoBody = strictObject({ reason: trimmed(5, 500) });
export const PullForwardBody = strictObject({ slotStart: IstDateTime, slotEnd: IstDateTime.optional(), replacesVisitId: Uuid.optional(), notifyCandidate: z.boolean().default(false) });
export const SuggestionsQuery = z.object({
  limit: z.string().regex(/^\d+$/, 'must be an integer between 1 and 50').transform(Number).pipe(z.number().min(1).max(50)).default('10' as never),
});
export const ContactNoteBody = strictObject({
  outcome: z.enum(['running_late', 'not_reachable', 'withdrawn', 'agreed_earlier_slot', 'declined_earlier_slot', 'other']),
  etaMinutes: z.number().int().min(1).max(480).optional(),
  note: trimmed(1, 500).optional(),
}).superRefine((b, ctx) => {
  if (b.etaMinutes !== undefined && b.outcome !== 'running_late') ctx.addIssue({ code: 'custom', path: ['etaMinutes'], message: 'is allowed only with running_late' });
  if (b.outcome === 'other' && !b.note) ctx.addIssue({ code: 'custom', path: ['note'], message: 'is required for outcome other' });
});
export type ContactNoteInput = z.infer<typeof ContactNoteBody>;
