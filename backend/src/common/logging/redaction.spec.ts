import { REDACT_PATHS, redactUrl } from './redaction';

describe('log redaction [A14]', () => {
  it('lists cookies, credentials, tokens and personal fields', () => {
    for (const p of ['req.headers.cookie', 'req.headers.authorization', '*.secret', '*.qrToken', '*.email', '*.phone', '*.name', '*.notes']) {
      expect(REDACT_PATHS).toContain(p);
    }
  });
  it('replaces the q query parameter', () => {
    expect(redactUrl('/api/v1/gate/search?q=Asha%20Rao&limit=5')).toBe('/api/v1/gate/search?q=[REDACTED]&limit=5');
    expect(redactUrl('/api/v1/x?a=1')).toBe('/api/v1/x?a=1');
  });
  it('pino redacts those paths on a real log line', async () => {
    const pino = (await import('pino')).default;
    const lines: string[] = [];
    const log = pino({ redact: { paths: REDACT_PATHS, censor: '[REDACTED]' } }, { write: (s: string) => void lines.push(s) } as never);
    log.info({ req: { headers: { cookie: 'ivm_sid=abc' } }, user: { email: 'a@b.com', phone: '9876543210', name: 'Asha' } }, 'hi');
    const out = lines.join('');
    expect(out).not.toContain('ivm_sid=abc');
    expect(out).not.toContain('a@b.com');
    expect(out).not.toContain('Asha');
    expect(out).toContain('[REDACTED]');
  });
});
