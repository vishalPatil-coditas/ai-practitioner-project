import { Global, MiddlewareConsumer, Module, NestModule, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { DiscoveryModule, APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { readFileSync } from 'node:fs';
import type { AppConfig } from '../config/app-config';
import { PrismaService } from '../database/prisma.service';
import { RequestContext } from './context/request-context';
import { RequestContextMiddleware } from './context/request-context.middleware';
import { AllExceptionsFilter } from './errors/all-exceptions.filter';
import { EventBus } from './events/event-bus';
import { HealthContributors } from './health/health-contributors';
import { HealthController, HealthState } from './health/health.controller';
import { RequestChecksInterceptor } from './http/request-checks.interceptor';
import { ResponseEnvelopeInterceptor } from './http/response-envelope.interceptor';
import { IdempotencyInterceptor } from './idempotency/idempotency.interceptor';
import { IdempotencyService } from './idempotency/idempotency.service';
import { HousekeepingTasks } from './housekeeping/housekeeping-tasks';
import { CsrfGuard } from './security/csrf.guard';
import { DeviceGuard } from './security/device.guard';
import { RolesGuard } from './security/roles.guard';
import { RoutePolicyCheck } from './security/route-policy.check';
import { AppAppConfigToken } from './security/tokens';
import { ThrottleGuard } from './security/throttle';
import { Clock, SystemClock, realNow } from './time/clock';
import { QaOffsetClock } from './time/qa-clock';

/**
 * Global plumbing. Guards are exported as classes: AppModule registers them as APP_GUARD in the order
 * Throttle → Csrf → SessionGuard (auth) → Device → Roles (common spec §4.5).
 * Interceptor order (outermost first): Idempotency → RequestChecks → Envelope.
 */
@Global()
@Module({
  imports: [DiscoveryModule, EventEmitterModule.forRoot({ wildcard: false })],
  controllers: [HealthController],
  providers: [
    {
      provide: Clock,
      inject: [AppAppConfigToken],
      useFactory: (config: AppConfig): Clock =>
        config.qa.enabled && config.qa.clockFile
          ? new QaOffsetClock(config.qa.clockFile, { read: (p) => { try { return readFileSync(p, 'utf8'); } catch { return undefined; } } }, realNow)
          : new SystemClock(),
    },
    RequestContext,
    EventBus,
    HealthState,
    IdempotencyService,
    ThrottleGuard, CsrfGuard, DeviceGuard, RolesGuard,
    RoutePolicyCheck,
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
    { provide: APP_INTERCEPTOR, useClass: RequestChecksInterceptor },
    { provide: APP_INTERCEPTOR, useClass: ResponseEnvelopeInterceptor },
    HealthContributors,
    HousekeepingTasks,
  ],
  exports: [Clock, RequestContext, EventBus, HealthState, HealthContributors, HousekeepingTasks, IdempotencyService, ThrottleGuard, CsrfGuard, DeviceGuard, RolesGuard],
})
export class CommonModule implements NestModule, OnModuleInit, OnApplicationShutdown {
  constructor(
    private readonly health: HealthState,
    private readonly contributors: HealthContributors,
    private readonly tasks: HousekeepingTasks,
    private readonly prisma: PrismaService,
    private readonly idempotency: IdempotencyService,
  ) {}

  onModuleInit(): void {
    this.contributors.register({ name: 'database', check: async () => void (await this.prisma.$queryRaw`SELECT 1`) });
    this.tasks.register({ name: 'idempotency-purge', run: async ({ at }) => ({ affected: await this.idempotency.purge(at) }) });
  }

  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestContextMiddleware).forRoutes('*');
  }

  onApplicationShutdown(): void {
    this.health.draining = true;
  }
}
