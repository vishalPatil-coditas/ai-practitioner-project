import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { CommonModule } from './common/common.module';
import { CsrfGuard } from './common/security/csrf.guard';
import { DeviceGuard } from './common/security/device.guard';
import { RolesGuard } from './common/security/roles.guard';
import { ThrottleGuard } from './common/security/throttle';
import { ConfigModule } from './config/config.module';
import { DatabaseModule } from './database/database.module';
import { AdminModule } from './modules/admin';
import { AuditModule } from './modules/audit';
import { AuthModule, SessionGuard } from './modules/auth';
import { CoordinationModule } from './modules/coordination';
import { GateModule } from './modules/gate';
import { InvitesModule } from './modules/invites';
import { JobsModule } from './modules/jobs';
import { RealtimeModule } from './modules/realtime';
import { ReportingModule } from './modules/reporting';
import { SchedulingModule } from './modules/scheduling';
import { UsersModule } from './modules/users';

/**
 * Guard order (common spec §4.5): Throttle → Csrf → SessionGuard (auth) → Device → Roles.
 * Every job handler is registered by its owner module; JobsModule verifies the cron table at boot.
 */
@Module({
  imports: [
    ConfigModule, DatabaseModule, CommonModule, JobsModule,
    AuditModule, UsersModule, AuthModule,
    SchedulingModule, InvitesModule, GateModule, CoordinationModule, ReportingModule, AdminModule, RealtimeModule,
  ],
  providers: [
    { provide: APP_GUARD, useExisting: ThrottleGuard },
    { provide: APP_GUARD, useExisting: CsrfGuard },
    { provide: APP_GUARD, useExisting: SessionGuard },
    { provide: APP_GUARD, useExisting: DeviceGuard },
    { provide: APP_GUARD, useExisting: RolesGuard },
  ],
})
export class AppModule {}
