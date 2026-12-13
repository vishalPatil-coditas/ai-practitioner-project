import { PrismaClient } from '@prisma/client';

const TABLES = [
  'AuditLog', 'VisitEvent', 'ContactNote', 'Alert', 'EmailMessage', 'Pass', 'UnscheduledArrival', 'Visit',
  'ImportBatch', 'Candidate', 'JobRequirement', 'Session', 'User', 'Settings', 'IdempotencyRecord', 'JobExecution',
] as const;

/** Truncate every application table (never _prisma_migrations or pgboss). TRUNCATE is not blocked by the audit triggers. */
export async function truncateApplicationTables(db: PrismaClient): Promise<void> {
  await db.$executeRawUnsafe(`TRUNCATE ${TABLES.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY CASCADE`);
}
