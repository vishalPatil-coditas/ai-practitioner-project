import { z } from 'zod';
import { BoolQuery, IsoDate, Uuid } from '../../../common';

const VISIT_STATUS = ['scheduled', 'arrived_waiting', 'inside', 'stepped_out', 'exited', 'no_show', 'cancelled', 'rescheduled'] as const;
const posInt = z.string().regex(/^\d+$/, 'must be a positive integer').transform(Number);

const range = z.object({ dateFrom: IsoDate.optional(), dateTo: IsoDate.optional() });
const refineRange = <T extends { dateFrom?: string; dateTo?: string }>(q: T) => {
  if (q.dateFrom && q.dateTo && q.dateTo < q.dateFrom) return false;
  return true;
};

export const HistoryQuery = range.extend({
  requirementId: Uuid.optional(),
  status: z.string().transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean)).pipe(z.array(z.enum(VISIT_STATUS)).min(1)).optional(),
  late: BoolQuery.optional(),
  q: z.string().transform((s) => s.trim()).refine((s) => s.length === 0 || (s.length >= 2 && s.length <= 64), 'must be 2–64 characters').optional(),
  sort: z.string().optional(),
  page: posInt.refine((n) => n >= 1, 'must be >= 1').default('1' as never),
  pageSize: posInt.refine((n) => n >= 1 && n <= 200, 'must be between 1 and 200').default('50' as never),
}).refine(refineRange, { message: 'dateTo must not be before dateFrom', path: ['dateTo'] });
export type HistoryFilters = z.infer<typeof HistoryQuery>;

export const MetricsQuery = range.extend({ requirementId: Uuid.optional() }).refine(refineRange, { message: 'dateTo must not be before dateFrom', path: ['dateTo'] });
export type MetricsFilters = z.infer<typeof MetricsQuery>;

export const EodQuery = z.object({ date: z.union([z.literal('today'), IsoDate]).optional() });
