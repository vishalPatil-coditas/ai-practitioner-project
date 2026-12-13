import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { CommonModule } from './common/common.module';
import { CsrfGuard } from './common/security/csrf.guard';
import { DeviceGuard } from './common/security/device.guard';
import { RolesGuard } from './common/security/roles.guard';
import { ThrottleGuard } from './common/security/throttle';
import { ConfigModule } from './config/config.module';
import { DatabaseModule } from './database/database.module';
import { AuditModule } from './modules/audit';
import { AuthModule, SessionGuard } from './modules/auth';
import { UsersModule } from './modules/users';

/**
 * Guard order (common spec §4.5): Throttle → Csrf → SessionGuard (auth) → Device → Roles.
 * Feature modules are registered here as tasks B5+ land.
 */
@Module({
  imports: [ConfigModule, DatabaseModule, CommonModule, AuditModule, UsersModule, AuthModule],
  providers: [
    { provide: APP_GUARD, useExisting: ThrottleGuard },
    { provide: APP_GUARD, useExisting: CsrfGuard },
    { provide: APP_GUARD, useExisting: SessionGuard },
    { provide: APP_GUARD, useExisting: DeviceGuard },
    { provide: APP_GUARD, useExisting: RolesGuard },
  ],
})
export class AppModule {}
