import { PrismaClient } from '@prisma/client';
import { runBaselineSeed } from '../../src/database/seeds/baseline';
import { truncateApplicationTables } from '../../src/database/seeds/dev/reset';

let client: PrismaClient | undefined;

/** One shared PrismaClient per Jest worker (pool of 40 for concurrency suites). */
export function getDb(): PrismaClient {
  if (!client) {
    const url = new URL(process.env.DATABASE_URL as string);
    if (!url.searchParams.has('connection_limit')) url.searchParams.set('connection_limit', '40');
    client = new PrismaClient({ datasourceUrl: url.toString() });
  }
  return client;
}

export const TEST_ADMIN = { username: 'admin', credentialHash: 'test-hash-not-verifiable' };

/** TRUNCATE all app tables, then the same baseline seed production uses, plus TEST_SETTINGS_OVERRIDES. */
export async function resetDb(at = new Date('2026-12-12T04:30:00Z')): Promise<void> {
  const db = getDb();
  await truncateApplicationTables(db);
  await runBaselineSeed(db, { at, admin: TEST_ADMIN, applyTestOverrides: true });
}

export async function closeDb(): Promise<void> {
  await client?.$disconnect();
  client = undefined;
}

/** Poll until `predicate` is truthy (max 5 s). Replaces sleeps. */
export async function waitFor<T>(predicate: () => Promise<T> | T, timeoutMs = 5000, stepMs = 25): Promise<NonNullable<T>> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await predicate();
    if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error(`waitFor timed out after ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, stepMs));
  }
}
