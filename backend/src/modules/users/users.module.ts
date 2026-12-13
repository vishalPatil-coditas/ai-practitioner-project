import { Module } from '@nestjs/common';
import { AuditModule } from '../audit';
import { UsersController } from './controllers/users.controller';
import { CredentialGenerator } from './services/credential-generator';
import { CredentialHasher } from './services/credential-hasher.service';
import { CredentialPolicy } from './services/credential-policy';
import { UsersService } from './services/users.service';

@Module({
  imports: [AuditModule],
  controllers: [UsersController],
  providers: [UsersService, CredentialHasher, CredentialGenerator, CredentialPolicy],
  exports: [UsersService, CredentialHasher, CredentialPolicy],
})
export class UsersModule {}
