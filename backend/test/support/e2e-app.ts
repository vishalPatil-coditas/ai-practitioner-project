import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import supertest from 'supertest';
import { AppModule } from '../../src/app.module';
import { Clock, configureApp } from '../../src/common';
import { loadConfig } from '../../src/config/app-config';
import { loadEnvFile } from '../../src/config/load-env';
import { EmailProvider, SnsCertFetcher, type OutboundEmail } from '../../src/modules/invites';
import { CredentialHasher } from '../../src/modules/users';
import { userFactory } from '../factories';
import { CSRF_HEADERS } from './http';
import { MutableClock } from './http-app';

export class FakeMail extends EmailProvider {
  readonly name = 'smtp' as const;
  sent: OutboundEmail[] = [];
  async send(m: OutboundEmail) {
    this.sent.push(m);
    return { providerMessageId: `e2e-${this.sent.length}` };
  }
}

export const PW = 'correct horse battery';
export const PIN = '135790';
export const DEVICE = 'device-e2e-gate-1';

/** The real AppModule with only the clock and the mail provider replaced. */
export async function createE2eApp() {
  loadEnvFile();
  const config = loadConfig({ ...process.env, PGBOSS_SCHEMA: 'pgboss_e2e', EMAIL_FROM: 'noreply@example.test' });
  const clock = new MutableClock(new Date('2026-12-12T04:30:00Z'));
  const mail = new FakeMail();
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(Clock).useValue(clock)
    .overrideProvider(EmailProvider).useValue(mail)
    .overrideProvider(SnsCertFetcher).useValue({ fetch: async () => '' })
    .compile();
  const app = mod.createNestApplication<NestExpressApplication>();
  configureApp(app, config);
  await app.init();
  const http = supertest(app.getHttpServer());
  const hasher = app.get(CredentialHasher);

  async function login(role: 'admin' | 'ta' | 'security') {
    const secret = role === 'security' ? PIN : PW;
    const u = await userFactory({ role, username: `${role}-${Math.random().toString(36).slice(2, 7)}`, credentialHash: await hasher.hash(secret), mustChangeCredential: false });
    const res = await http.post('/api/v1/auth/login').set({ ...CSRF_HEADERS, ...(role === 'security' ? { 'X-Device-Id': DEVICE } : {}) }).send({ username: u.username, secret });
    if (res.status !== 200) throw new Error(`login failed ${res.status} ${JSON.stringify(res.body)}`);
    const cookie = String((res.headers['set-cookie'] as unknown as string[])[0]).split(';')[0]!;
    return { user: u, cookie, headers: { ...CSRF_HEADERS, Cookie: cookie, ...(role === 'security' ? { 'X-Device-Id': DEVICE } : {}) } as Record<string, string> };
  }
  return { app, http, clock, mail, login, config };
}
