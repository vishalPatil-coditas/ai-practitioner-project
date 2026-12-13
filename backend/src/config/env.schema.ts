import { z } from 'zod';

// Reasons never contain the offending value (secrets!).
const intIn = (min: number, max: number) =>
  z
    .string()
    .regex(/^\d+$/, `must be an integer between ${min} and ${max}`)
    .transform(Number)
    .refine((n) => n >= min && n <= max, `must be an integer between ${min} and ${max}`);
const bool = z.enum(['true', 'false'], { message: 'must be "true" or "false"' }).transform((v) => v === 'true');
const str = (min = 1, max = 500) => z.string().min(min, `must be at least ${min} characters`).max(max, `must be at most ${max} characters`);
const email = z.string().regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'must be an e-mail address');

/** Raw env schema. Empty string is treated as unset before parsing (see app-config.ts). */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production'], { message: 'must be development, test or production' }).default('development'),
  PORT: intIn(1, 65535).default('3000' as never),
  TZ: z.literal('Asia/Kolkata', { message: 'must be Asia/Kolkata' }).default('Asia/Kolkata'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'], { message: 'invalid log level' }).default('info'),
  APP_BASE_URL: z.string().regex(/^https?:\/\/[^\s]+$/, 'must be a URL').optional(),
  CORS_ORIGINS: z.string().optional(),
  TRUST_PROXY: intIn(0, 100).optional(),
  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, 'must be a postgresql:// URL'),
  PGBOSS_SCHEMA: z.string().regex(/^[a-z_][a-z0-9_]{0,62}$/, 'invalid schema name').default('pgboss'),
  COOKIE_NAME: z.string().regex(/^[A-Za-z0-9_]+$/, 'invalid cookie name').default('ivm_sid'),
  COOKIE_SECURE: bool.optional(),
  CREDENTIAL_PEPPER: str(32, 500),
  ARGON2_MEMORY_KIB: intIn(8, 1048576).optional(),
  ARGON2_TIME_COST: intIn(1, 10).optional(),
  LOGIN_MAX_FAILURES: intIn(1, 20).default('5' as never),
  LOGIN_LOCK_MINUTES: intIn(1, 1440).default('15' as never),
  SESSION_TTL_STAFF_HOURS: intIn(1, 24).default('8' as never),
  SESSION_TTL_GATE_HOURS: intIn(1, 24).default('12' as never),
  GATE_IDLE_LOCK_MINUTES: intIn(1, 120).default('10' as never),
  DEPLOY_ENV: z.enum(['local', 'staging', 'production'], { message: 'must be local, staging or production' }).optional(),
  QA_TOOLS_ENABLED: bool.default('false' as never),
  QA_CLOCK_FILE: str().default('.qa-clock.json'),
  SESSION_TTL_STAFF_MINUTES: intIn(1, 1440).optional(),
  SESSION_TTL_GATE_MINUTES: intIn(1, 1440).optional(),
  EMAIL_PROVIDER: z.enum(['ses', 'smtp'], { message: 'must be ses or smtp' }).optional(),
  EMAIL_FROM: email.optional(),
  EMAIL_FROM_NAME: str(1, 100).optional(),
  EMAIL_REPLY_TO: email.optional(),
  SMTP_HOST: str().optional(),
  SMTP_PORT: intIn(1, 65535).optional(),
  AWS_REGION: str().default('ap-south-1'),
  SES_CONFIGURATION_SET: str().optional(),
  SES_MAX_SEND_RATE: intIn(1, 1000).default('10' as never),
  SNS_TOPIC_ARN: z.string().regex(/^arn:aws[a-z-]*:sns:/, 'must be an SNS topic ARN').optional(),
  SNS_VERIFY_SIGNATURE: bool.default('true' as never),
  EMAIL_QUEUE_RETRY_LIMIT: intIn(0, 10).default('3' as never),
  EMAIL_QUEUE_RETRY_DELAY_SEC: intIn(1, 3600).optional(),
  IMPORT_MAX_ROWS: intIn(1, 5000).default('500' as never),
  IMPORT_MAX_BYTES: intIn(1024, 20971520).default('2097152' as never),
});

export type RawEnv = z.input<typeof envSchema>;
export type ParsedEnv = z.output<typeof envSchema>;

export const ENV_KEYS = Object.keys(envSchema.shape);
