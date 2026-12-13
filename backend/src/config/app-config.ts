// L0: this file imports nothing from other backend folders (R4).
import { envSchema, type ParsedEnv } from './env.schema';

export class Secret<T> {
  constructor(private readonly value: T) {}
  reveal(): T {
    return this.value;
  }
  toString(): string {
    return '[REDACTED]';
  }
  toJSON(): string {
    return '[REDACTED]';
  }
  [Symbol.for('nodejs.util.inspect.custom')](): string {
    return '[REDACTED]';
  }
}

export class ConfigError extends Error {
  constructor(public readonly issues: { name: string; reason: string }[]) {
    super(`Invalid configuration:\n${issues.map((i) => `  - ${i.name}: ${i.reason}`).join('\n')}`);
    this.name = 'ConfigError';
  }
}

export interface AppConfig {
  env: 'development' | 'test' | 'production';
  isProd: boolean;
  port: number;
  tz: string;
  logLevel: string;
  deployEnv: 'local' | 'staging' | 'production';
  http: { baseUrl: string; corsOrigins: string[]; trustProxy: number };
  db: { url: Secret<string>; pgbossSchema: string };
  cookie: { name: string; secure: boolean; sameSite: 'strict' };
  auth: {
    pepper: Secret<string>;
    argon2: { memoryKiB: number; timeCost: number; parallelism: 1 };
    maxFailures: number;
    lockMinutes: number;
    staffTtlHours: number;
    gateTtlHours: number;
    gateIdleLockMinutes: number;
    staffTtlMinutesOverride?: number;
    gateTtlMinutesOverride?: number;
  };
  qa: { enabled: boolean; clockFile?: string };
  email: {
    provider: 'ses' | 'smtp';
    from: string;
    fromName?: string;
    replyTo?: string;
    smtp?: { host: string; port: number };
    ses?: { region: string; configurationSet: string; maxSendRate: number };
    sns?: { topicArn: string; verifySignature: boolean };
    queue: { retryLimit: number; retryDelaySec: number };
  };
  imports: { maxRows: number; maxBytes: number };
}

const PLACEHOLDER_PEPPER = /^change-?me/i;
const MIN_ARGON2 = { memoryKiB: 19456, timeCost: 2 };

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object' && !(o instanceof Secret) && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as object)) deepFreeze(v);
  }
  return o;
}

/** Pure: validates the whole env, collects every issue, throws one ConfigError naming variables (never values). */
export function loadConfig(rawEnv: Record<string, string | undefined>): AppConfig {
  const env: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(rawEnv)) if (v !== undefined && v !== '') env[k] = v;

  const issues: { name: string; reason: string }[] = [];
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    for (const i of parsed.error.issues) {
      const name = String(i.path[0] ?? 'env');
      const required = i.code === 'invalid_type' && i.message.toLowerCase().includes('required');
      issues.push({ name, reason: required ? 'is required' : i.code === 'custom' || i.code === 'too_small' || i.code === 'too_big' || i.code === 'invalid_string' || i.code === 'invalid_literal' || i.code === 'invalid_enum_value' ? safeReason(i.message) : 'is invalid' });
    }
    throw new ConfigError(dedupe(issues));
  }
  const e: ParsedEnv = parsed.data;
  const add = (name: string, reason: string) => issues.push({ name, reason });

  const nodeEnv = e.NODE_ENV;
  const isProd = nodeEnv === 'production';
  const isTest = nodeEnv === 'test';

  const baseUrl = e.APP_BASE_URL ?? (isProd ? undefined : 'http://localhost:5173');
  if (!baseUrl) add('APP_BASE_URL', 'is required in production');
  else if (isProd && !baseUrl.startsWith('https://')) add('APP_BASE_URL', 'must be https:// in production');

  let corsOrigins: string[] = [];
  if (e.CORS_ORIGINS === undefined) {
    if (isProd) add('CORS_ORIGINS', 'is required in production');
    else if (baseUrl) corsOrigins = [new URL(baseUrl).origin];
  } else {
    const list = [...new Set(e.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean))];
    for (const o of list) {
      if (o === '*' || o.includes('*')) add('CORS_ORIGINS', 'must not contain * (credentialed cookies)');
      else if (o.endsWith('/')) add('CORS_ORIGINS', 'origins must not end with /');
      else if (!/^https?:\/\/[^\s/]+$/.test(o)) add('CORS_ORIGINS', 'must be a comma-separated list of origins');
      else if (isProd && !o.startsWith('https://')) add('CORS_ORIGINS', 'must be https:// in production');
    }
    corsOrigins = list;
  }

  const cookieSecure = e.COOKIE_SECURE ?? true;
  if (isProd && !cookieSecure) add('COOKIE_SECURE', 'must be true in production');

  if (isProd && PLACEHOLDER_PEPPER.test(e.CREDENTIAL_PEPPER)) add('CREDENTIAL_PEPPER', 'must not be the .env.example placeholder');

  const memoryKiB = e.ARGON2_MEMORY_KIB ?? (isTest ? 1024 : MIN_ARGON2.memoryKiB);
  const timeCost = e.ARGON2_TIME_COST ?? (isTest ? 1 : MIN_ARGON2.timeCost);
  if (isProd && memoryKiB < MIN_ARGON2.memoryKiB) add('ARGON2_MEMORY_KIB', `must be at least ${MIN_ARGON2.memoryKiB} in production`);
  if (isProd && timeCost < MIN_ARGON2.timeCost) add('ARGON2_TIME_COST', `must be at least ${MIN_ARGON2.timeCost} in production`);

  const deployEnv = e.DEPLOY_ENV ?? (isProd ? undefined : 'local');
  if (!deployEnv) add('DEPLOY_ENV', 'is required in production (staging runs as NODE_ENV=production)');
  if (e.QA_TOOLS_ENABLED && deployEnv === 'production') add('QA_TOOLS_ENABLED', 'must not be true when DEPLOY_ENV=production');
  if (!e.QA_TOOLS_ENABLED) {
    if (e.SESSION_TTL_STAFF_MINUTES !== undefined) add('SESSION_TTL_STAFF_MINUTES', 'is honoured only with QA_TOOLS_ENABLED=true');
    if (e.SESSION_TTL_GATE_MINUTES !== undefined) add('SESSION_TTL_GATE_MINUTES', 'is honoured only with QA_TOOLS_ENABLED=true');
  }

  const provider = e.EMAIL_PROVIDER ?? (isProd ? undefined : 'smtp');
  if (!provider) add('EMAIL_PROVIDER', 'is required in production');
  const from = e.EMAIL_FROM ?? (isProd ? undefined : 'noreply@ivm.local');
  if (!from) add('EMAIL_FROM', 'is required in production');
  const smtpHost = e.SMTP_HOST ?? (isProd ? undefined : 'localhost');
  if (provider === 'smtp' && !smtpHost) add('SMTP_HOST', 'is required when EMAIL_PROVIDER=smtp');
  if (provider === 'ses' && isProd) {
    if (!e.SES_CONFIGURATION_SET) add('SES_CONFIGURATION_SET', 'is required when EMAIL_PROVIDER=ses (bounces flow through it)');
    if (!e.SNS_TOPIC_ARN) add('SNS_TOPIC_ARN', 'is required when EMAIL_PROVIDER=ses');
  }
  if (isProd && !e.SNS_VERIFY_SIGNATURE) add('SNS_VERIFY_SIGNATURE', 'must be true in production');

  if (issues.length) throw new ConfigError(dedupe(issues));

  const cfg: AppConfig = {
    env: nodeEnv,
    isProd,
    port: e.PORT,
    tz: e.TZ,
    logLevel: e.LOG_LEVEL,
    deployEnv: deployEnv!,
    http: { baseUrl: baseUrl!, corsOrigins, trustProxy: e.TRUST_PROXY ?? (isTest ? 0 : 1) },
    db: { url: new Secret(e.DATABASE_URL), pgbossSchema: e.PGBOSS_SCHEMA },
    cookie: { name: e.COOKIE_NAME, secure: cookieSecure, sameSite: 'strict' },
    auth: {
      pepper: new Secret(e.CREDENTIAL_PEPPER),
      argon2: { memoryKiB, timeCost, parallelism: 1 },
      maxFailures: e.LOGIN_MAX_FAILURES,
      lockMinutes: e.LOGIN_LOCK_MINUTES,
      staffTtlHours: e.SESSION_TTL_STAFF_HOURS,
      gateTtlHours: e.SESSION_TTL_GATE_HOURS,
      gateIdleLockMinutes: e.GATE_IDLE_LOCK_MINUTES,
      ...(e.SESSION_TTL_STAFF_MINUTES !== undefined ? { staffTtlMinutesOverride: e.SESSION_TTL_STAFF_MINUTES } : {}),
      ...(e.SESSION_TTL_GATE_MINUTES !== undefined ? { gateTtlMinutesOverride: e.SESSION_TTL_GATE_MINUTES } : {}),
    },
    qa: { enabled: e.QA_TOOLS_ENABLED, ...(e.QA_TOOLS_ENABLED ? { clockFile: e.QA_CLOCK_FILE } : {}) },
    email: {
      provider: provider!,
      from: from!,
      ...(e.EMAIL_FROM_NAME ? { fromName: e.EMAIL_FROM_NAME } : {}),
      ...(e.EMAIL_REPLY_TO ? { replyTo: e.EMAIL_REPLY_TO } : {}),
      ...(provider === 'smtp' ? { smtp: { host: smtpHost!, port: e.SMTP_PORT ?? 1025 } } : {}),
      ...(provider === 'ses'
        ? { ses: { region: e.AWS_REGION, configurationSet: e.SES_CONFIGURATION_SET ?? '', maxSendRate: e.SES_MAX_SEND_RATE } }
        : {}),
      ...(provider === 'ses' && e.SNS_TOPIC_ARN ? { sns: { topicArn: e.SNS_TOPIC_ARN, verifySignature: e.SNS_VERIFY_SIGNATURE } } : {}),
      queue: { retryLimit: e.EMAIL_QUEUE_RETRY_LIMIT, retryDelaySec: e.EMAIL_QUEUE_RETRY_DELAY_SEC ?? (isTest ? 1 : 30) },
    },
    imports: { maxRows: e.IMPORT_MAX_ROWS, maxBytes: e.IMPORT_MAX_BYTES },
  };
  return deepFreeze(cfg);
}

function dedupe(list: { name: string; reason: string }[]) {
  const seen = new Set<string>();
  return list.filter((i) => (seen.has(`${i.name}|${i.reason}`) ? false : (seen.add(`${i.name}|${i.reason}`), true)));
}

/** Zod messages for our own refinements never include values; strip anything that quotes one defensively. */
function safeReason(message: string): string {
  return /received|expected .* but/i.test(message) ? 'is invalid' : message;
}
