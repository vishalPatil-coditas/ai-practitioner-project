import { execSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';

/**
 * B1 interim harness: needs a reachable Postgres via TEST_DATABASE_ADMIN_URL (CI service container or local).
 * B4 replaces this with Testcontainers + a template database.
 */
export default async function globalSetup(): Promise<void> {
  const admin = process.env.TEST_DATABASE_ADMIN_URL;
  if (!admin) throw new Error('TEST_DATABASE_ADMIN_URL is required for integration tests (e.g. postgresql://ivm:ivm@localhost:5432/postgres)');
  const name = `ivm_test_${process.pid}_${Date.now()}`;
  const db = new PrismaClient({ datasourceUrl: admin });
  await db.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
  await db.$disconnect();
  const url = new URL(admin);
  url.pathname = `/${name}`;
  url.searchParams.set('schema', 'public');
  process.env.DATABASE_URL = url.toString();
  process.env.TEST_DATABASE_NAME = name;
  execSync('npx prisma migrate deploy', { stdio: 'pipe', env: { ...process.env } });
}
