import { z } from 'zod';
import { IsoDate, Uuid } from '../../../common';
import { FEED_ENTITY_TYPES } from '../audit-actions';

const ACTION_TOKEN = /^[a-z][a-z_]*(\.([a-z][a-z_]*|\*))?$/;

const csv = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

export const AuditFeedQuery = z
  .object({
    from: IsoDate.optional(),
    to: IsoDate.optional(),
    source: z.enum(['audit_log', 'visit_event']).optional(),
    entityType: z.string().transform(csv).pipe(z.array(z.enum(FEED_ENTITY_TYPES)).min(1)).optional(),
    entityId: z.string().trim().min(1).max(64).optional(),
    actorId: Uuid.optional(),
    action: z
      .string()
      .transform(csv)
      .pipe(z.array(z.string().max(60).regex(ACTION_TOKEN, 'is not a valid action token')).min(1).max(20))
      .optional(),
    cursor: z.string().min(1).max(500).optional(),
    limit: z
      .string()
      .regex(/^[1-9]\d{0,2}$/, 'must be an integer between 1 and 200')
      .transform(Number)
      .pipe(z.number().int().min(1).max(200))
      .default('50' as never),
  })
  .refine((q) => !q.from || !q.to || q.to >= q.from, { message: 'to must not be before from', path: ['to'] });

export type AuditFeedFilters = z.infer<typeof AuditFeedQuery>;
