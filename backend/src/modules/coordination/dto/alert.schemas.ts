import { z } from 'zod';
import { IsoDate, Uuid, strictObject } from '../../../common';

const TYPE = z.enum(['visit_arrived', 'visit_late', 'unscheduled_arrival', 'passes_full', 'pass_not_returned', 'eod_open_items']);
const posInt = z.string().regex(/^\d+$/, 'must be a positive integer').transform(Number);

export const AlertListQuery = z.object({
  state: z.enum(['unacked', 'open', 'all']).default('unacked'),
  type: TYPE.optional(),
  dateFrom: IsoDate.optional(),
  dateTo: IsoDate.optional(),
  page: posInt.refine((n) => n >= 1, 'must be >= 1').default('1' as never),
  pageSize: posInt.refine((n) => n >= 1 && n <= 50, 'must be between 1 and 50').default('20' as never),
}).refine((q) => !q.dateFrom || !q.dateTo || q.dateTo >= q.dateFrom, { message: 'dateTo must not be before dateFrom', path: ['dateTo'] });

export const AckManyBody = z.union([
  strictObject({ ids: z.array(Uuid).min(1).max(100) }),
  strictObject({ all: z.literal(true), type: TYPE.optional() }),
]);

const optText = (max: number) => z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.string().trim().max(max).optional());
export const ResolveBody = z.discriminatedUnion('action', [
  strictObject({ action: z.literal('add_to_today'), requirementId: Uuid, slotStart: z.string().optional(), panelText: optText(200) }),
  strictObject({ action: z.literal('link_visit'), linkVisitId: Uuid }),
  strictObject({ action: z.literal('turn_away'), reason: optText(300) }),
]);
