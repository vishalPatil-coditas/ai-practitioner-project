import { Module } from '@nestjs/common';
import { AuditDiff } from './services/audit-diff';
import { AuditQueryService } from './services/audit-query.service';
import { AuditService } from './services/audit.service';

@Module({
  providers: [AuditService, AuditQueryService, AuditDiff],
  exports: [AuditService, AuditQueryService, AuditDiff],
})
export class AuditModule {}
