import { z } from 'zod';

/** SEED_ADMIN_* (seeds spec §4.3). Never logged. */
export const seedEnvSchema = z.object({
  SEED_ADMIN_USERNAME: z.string().regex(/^[a-z0-9._-]{3,32}$/),
  SEED_ADMIN_PASSWORD: z.string().min(10),
});
export type SeedEnv = z.infer<typeof seedEnvSchema>;
