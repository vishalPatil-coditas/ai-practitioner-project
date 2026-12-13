import { CanActivate, Controller, ExecutionContext, Global, Injectable, Module, Type } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import supertest from 'supertest';
import { loadConfig } from '../../src/config/app-config';
import { SettingsService } from '../../src/config/settings.service';
import {
  Clock, CommonModule, CsrfGuard, DeviceGuard, RequestContext, RolesGuard, ThrottleGuard, configureApp,
} from '../../src/common';
import { DatabaseModule } from '../../src/database';

export class MutableClock extends Clock {
  constructor(private t = new Date('2026-12-12T04:30:00Z')) { super(); }
  now() { return new Date(this.t); }
  set(iso: string) { this.t = new Date(iso); }
  advance(ms: number) { this.t = new Date(this.t.getTime() + ms); }
}

/** Test stand-in for auth's SessionGuard: sets the actor from `x-test-role` / `x-test-user`. */
@Injectable()
export class TestSessionGuard implements CanActivate {
  constructor(private readonly ctx: RequestContext) {}
  canActivate(c: ExecutionContext): boolean {
    const req = c.switchToHttp().getRequest<{ headers: Record<string, string> }>();
    const role = req.headers['x-test-role'];
    if (role) this.ctx.setActor({ kind: 'user', role: role as 'ta', id: req.headers['x-test-user'] ?? '11111111-1111-4111-8111-111111111111' });
    return true;
  }
}

export const TEST_ENV = {
  NODE_ENV: 'test',
  CREDENTIAL_PEPPER: 'test-pepper-not-secret-0123456789abcdef',
  APP_BASE_URL: 'http://localhost:5173',
};

export async function createHttpApp(controllers: Type[], opts: { clock?: Clock; imports?: Type[]; sessionGuard?: Type; withSettings?: boolean; stubJobs?: boolean } = {}) {
  const config = loadConfig({ ...TEST_ENV, DATABASE_URL: process.env.DATABASE_URL });
  const clock = opts.clock ?? new MutableClock();

  @Global()
  @Module({
    providers: [{ provide: 'APP_CONFIG', useValue: config }, ...(opts.withSettings ? [SettingsService] : [])],
    exports: ['APP_CONFIG', ...(opts.withSettings ? [SettingsService] : [])],
  })
  class TestConfigModule {}

  @Module({
    imports: [TestConfigModule, DatabaseModule, CommonModule, ...(opts.imports ?? [])],
    controllers,
    providers: [
      TestSessionGuard,
      { provide: APP_GUARD, useExisting: ThrottleGuard },
      { provide: APP_GUARD, useExisting: CsrfGuard },
      { provide: APP_GUARD, useExisting: opts.sessionGuard ?? TestSessionGuard },
      { provide: APP_GUARD, useExisting: DeviceGuard },
      { provide: APP_GUARD, useExisting: RolesGuard },
    ],
  })
  class TestAppModule {}

  let builder = Test.createTestingModule({ imports: [TestAppModule] }).overrideProvider(Clock).useValue(clock);
  if (opts.stubJobs) {
    const { JobsService } = await import('../../src/modules/jobs');
    builder = builder.overrideProvider(JobsService).useValue({ register: () => undefined, enqueue: async () => ({ jobId: 'stub', coalesced: false }), has: () => true });
  }
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app, config);
  await app.init();
  return { app, clock, http: supertest(app.getHttpServer()) };
}
export { Controller };
