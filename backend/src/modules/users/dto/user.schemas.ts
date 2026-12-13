import { z } from 'zod';
import { BoolQuery, offsetQuery, strictObject } from '../../../common';

const Role = z.enum(['admin', 'ta', 'security']);

export const CreateUserBody = strictObject({
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,32}$/, 'must be 3–32 characters of a-z, 0-9, dot, dash or underscore'),
  displayName: z.string().trim().min(1).max(100),
  role: Role,
});
export type CreateUserInput = z.infer<typeof CreateUserBody>;

export const UpdateUserBody = strictObject({
  displayName: z.string().trim().min(1).max(100).optional(),
  role: Role.optional(),
}).refine((b) => b.displayName !== undefined || b.role !== undefined, { message: 'at least one field is required' });
export type UpdateUserInput = z.infer<typeof UpdateUserBody>;

/** `{}`-bodied routes: a missing body is treated as `{}`; unknown keys ⇒ 422. */
export const EmptyBody = z.preprocess((v) => v ?? {}, strictObject({}));

export const ListUsersQuery = offsetQuery().extend({
  role: Role.optional(),
  active: BoolQuery.optional(),
  q: z
    .string()
    .transform((s) => s.trim())
    .refine((s) => s.length === 0 || s.length >= 2, 'must be at least 2 characters')
    .optional(),
  sort: z.string().optional(),
});
export type ListUsersFilters = z.infer<typeof ListUsersQuery>;
