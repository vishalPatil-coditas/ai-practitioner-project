import { ConfigError, Secret, loadConfig } from './app-config';

const base = { DATABASE_URL: 'postgresql://u:p@h:5432/db?schema=public', CREDENTIAL_PEPPER: 'x'.repeat(40) };
const prod = {
  ...base,
  NODE_ENV: 'production',
  DEPLOY_ENV: 'production',
  APP_BASE_URL: 'https://ivm.example.com',
  CORS_ORIGINS: 'https://ivm.example.com',
  EMAIL_PROVIDER: 'smtp',
  EMAIL_FROM: 'noreply@example.com',
  SMTP_HOST: 'smtp.example.com',
};
const issuesOf = (env: Record<string, string>) => {
  try {
    loadConfig(env);
  } catch (e) {
    expect(e).toBeInstanceOf(ConfigError);
    return (e as ConfigError).issues.map((i) => i.name);
  }
  throw new Error('expected ConfigError');
};

describe('loadConfig', () => {
  it('A1: names every missing variable, never a value', () => {
    try {
      loadConfig({ PORT: 'abc' });
      fail('should throw');
    } catch (e) {
      const msg = (e as Error).message;
      expect(msg).toContain('DATABASE_URL');
      expect(msg).toContain('CREDENTIAL_PEPPER');
      expect(msg).toContain('PORT');
      expect(msg).not.toContain('abc');
    }
  });

  it('A3: dev env with two vars resolves all defaults', () => {
    const c = loadConfig(base);
    expect(c).toMatchObject({
      env: 'development', port: 3000, tz: 'Asia/Kolkata', deployEnv: 'local',
      cookie: { name: 'ivm_sid', secure: true, sameSite: 'strict' },
      auth: { maxFailures: 5, lockMinutes: 15, staffTtlHours: 8, gateTtlHours: 12, gateIdleLockMinutes: 10, argon2: { memoryKiB: 19456, timeCost: 2, parallelism: 1 } },
      email: { provider: 'smtp', smtp: { host: 'localhost', port: 1025 }, queue: { retryLimit: 3, retryDelaySec: 30 } },
      imports: { maxRows: 500, maxBytes: 2097152 },
      qa: { enabled: false },
    });
    expect(c.http).toEqual({ baseUrl: 'http://localhost:5173', corsOrigins: ['http://localhost:5173'], trustProxy: 1 });
  });

  it('test env lowers argon2 cost and retry delay', () => {
    const c = loadConfig({ ...base, NODE_ENV: 'test' });
    expect(c.auth.argon2).toMatchObject({ memoryKiB: 1024, timeCost: 1 });
    expect(c.email.queue.retryDelaySec).toBe(1);
    expect(c.http.trustProxy).toBe(0);
  });

  it('empty string counts as unset; strict integers', () => {
    expect(loadConfig({ ...base, PORT: '' }).port).toBe(3000);
    expect(issuesOf({ ...base, LOGIN_MAX_FAILURES: '10abc' })).toContain('LOGIN_MAX_FAILURES');
    expect(issuesOf({ ...base, LOGIN_MAX_FAILURES: '0' })).toContain('LOGIN_MAX_FAILURES');
  });

  it('A2: production with COOKIE_SECURE=false fails; valid production passes', () => {
    expect(issuesOf({ ...prod, COOKIE_SECURE: 'false' })).toContain('COOKIE_SECURE');
    expect(loadConfig(prod).cookie.secure).toBe(true);
  });

  it('A4: TZ=UTC fails; unset applies Asia/Kolkata', () => {
    expect(issuesOf({ ...base, TZ: 'UTC' })).toContain('TZ');
    expect(loadConfig(base).tz).toBe('Asia/Kolkata');
  });

  it('A5: ses in production needs topic + configuration set, and signature verification on', () => {
    const ses = { ...prod, EMAIL_PROVIDER: 'ses', SMTP_HOST: '' };
    expect(issuesOf(ses)).toEqual(expect.arrayContaining(['SNS_TOPIC_ARN', 'SES_CONFIGURATION_SET']));
    const full = { ...ses, SNS_TOPIC_ARN: 'arn:aws:sns:ap-south-1:123456789012:t', SES_CONFIGURATION_SET: 'cs' };
    expect(loadConfig(full).email.sns).toEqual({ topicArn: 'arn:aws:sns:ap-south-1:123456789012:t', verifySignature: true });
    expect(issuesOf({ ...full, SNS_VERIFY_SIGNATURE: 'false' })).toContain('SNS_VERIFY_SIGNATURE');
  });

  it('SNS_VERIFY_SIGNATURE=false is allowed in development only', () => {
    expect(loadConfig({ ...base, EMAIL_PROVIDER: 'ses', SNS_VERIFY_SIGNATURE: 'false' }).email.sns).toBeUndefined();
  });

  it('A6: secrets are redacted in JSON, string and inspect output', () => {
    const c = loadConfig(base);
    const json = JSON.stringify(c);
    expect(json).not.toContain('x'.repeat(40));
    expect(json).not.toContain('postgresql://');
    expect(json).toContain('[REDACTED]');
    expect(`${c.auth.pepper}`).toBe('[REDACTED]');
    expect(c.auth.pepper.reveal()).toBe('x'.repeat(40));
    expect(c.db.url).toBeInstanceOf(Secret);
  });

  it('is deep-frozen', () => {
    const c = loadConfig(base);
    expect(Object.isFrozen(c)).toBe(true);
    expect(Object.isFrozen(c.auth.argon2)).toBe(true);
    expect(Object.isFrozen(c.http.corsOrigins)).toBe(true);
  });

  it('production hard rules: https, pepper placeholder, argon2 minimums, deploy env', () => {
    expect(issuesOf({ ...prod, APP_BASE_URL: 'http://x.example.com' })).toContain('APP_BASE_URL');
    expect(issuesOf({ ...prod, CORS_ORIGINS: 'http://x.example.com' })).toContain('CORS_ORIGINS');
    expect(issuesOf({ ...prod, CREDENTIAL_PEPPER: 'change-me-' + 'x'.repeat(40) })).toContain('CREDENTIAL_PEPPER');
    expect(issuesOf({ ...prod, ARGON2_MEMORY_KIB: '1024' })).toContain('ARGON2_MEMORY_KIB');
    expect(issuesOf({ ...prod, ARGON2_TIME_COST: '1' })).toContain('ARGON2_TIME_COST');
    const noDeploy: Record<string, string> = { ...prod };
    delete noDeploy.DEPLOY_ENV;
    expect(issuesOf(noDeploy)).toContain('DEPLOY_ENV');
    const noProvider: Record<string, string> = { ...prod };
    delete noProvider.EMAIL_PROVIDER;
    expect(issuesOf(noProvider)).toContain('EMAIL_PROVIDER');
  });

  it('CORS: no wildcard, no trailing slash; trimmed and de-duplicated', () => {
    expect(issuesOf({ ...base, CORS_ORIGINS: '*' })).toContain('CORS_ORIGINS');
    expect(issuesOf({ ...base, CORS_ORIGINS: 'http://a.example.com/' })).toContain('CORS_ORIGINS');
    expect(loadConfig({ ...base, CORS_ORIGINS: ' http://a.example.com , http://a.example.com,http://b.example.com' }).http.corsOrigins).toEqual(['http://a.example.com', 'http://b.example.com']);
  });

  it('A13: QA tools never with DEPLOY_ENV=production; TTL minutes need QA tools; staging preset works', () => {
    expect(issuesOf({ ...prod, QA_TOOLS_ENABLED: 'true' })).toContain('QA_TOOLS_ENABLED');
    expect(issuesOf({ ...base, SESSION_TTL_STAFF_MINUTES: '5' })).toContain('SESSION_TTL_STAFF_MINUTES');
    expect(issuesOf({ ...base, SESSION_TTL_GATE_MINUTES: '5' })).toContain('SESSION_TTL_GATE_MINUTES');
    const c = loadConfig({ ...prod, DEPLOY_ENV: 'staging', QA_TOOLS_ENABLED: 'true', GATE_IDLE_LOCK_MINUTES: '1', SESSION_TTL_STAFF_MINUTES: '5', SESSION_TTL_GATE_MINUTES: '7' });
    expect(c.auth).toMatchObject({ gateIdleLockMinutes: 1, staffTtlMinutesOverride: 5, gateTtlMinutesOverride: 7 });
    expect(c.qa).toEqual({ enabled: true, clockFile: '.qa-clock.json' });
  });

  it('smtp in production needs a host', () => {
    expect(issuesOf({ ...prod, SMTP_HOST: '' })).toContain('SMTP_HOST');
  });
});
