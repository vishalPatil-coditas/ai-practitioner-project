import { z } from 'zod';
import { strictObject } from '../../../common';

export const LoginBody = strictObject({
  username: z.string().transform((s) => s.trim().toLowerCase()).pipe(z.string().min(1).max(100)),
  secret: z.string().min(1).max(128),
});
export type LoginInput = z.infer<typeof LoginBody>;

export const UnlockBody = strictObject({ secret: z.string().min(1).max(128) });
export const ChangeCredentialBody = strictObject({ currentSecret: z.string().min(1).max(128), newSecret: z.string().min(1).max(128) });
export type ChangeCredentialInput = z.infer<typeof ChangeCredentialBody>;
export const EmptyBody = z.preprocess((v) => v ?? {}, strictObject({}));
