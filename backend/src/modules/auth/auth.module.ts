import { Module } from '@nestjs/common';
import { AuditModule } from '../audit';
import { UsersModule } from '../users';
import { AuthController } from './controllers/auth.controller';
import { SessionGuard } from './guards/session.guard';
import { RevocationListeners } from './listeners/revocation.listeners';
import { AuthService } from './services/auth.service';
import { SessionSweeper } from './services/session-sweeper.service';
import { SessionService } from './services/session.service';
import { UnknownUserThrottle } from './services/unknown-user-throttle';

@Module({
  imports: [AuditModule, UsersModule],
  controllers: [AuthController],
  providers: [AuthService, SessionService, SessionSweeper, UnknownUserThrottle, SessionGuard, RevocationListeners],
  exports: [SessionService, SessionGuard, SessionSweeper],
})
export class AuthModule {}
