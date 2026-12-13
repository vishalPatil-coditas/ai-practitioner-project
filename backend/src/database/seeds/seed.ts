import 'reflect-metadata';
import { PrismaClient } from '@prisma/client';
import { hash } from 'argon2';
import { runBaselineSeed, BaselineSeedError } from './baseline';
import { assertDevFixturesAllowed, assertResetAllowed } from './guards';
import { truncateApplicationTables } from './dev/reset';
import { seedEnvSchema } from './seed-env.schema';

// Credential hashing mirrors the Global Constraints (argon2id m=19456 KiB, t=2, p=1 + pepper).
// Compatible with auth's CredentialHasher (argon2id over pepper + credential); verified by logging in with a seeded admin (B7).
async function hashCredential(plain: string): Promise<string> {
  const pepper = process.env.CREDENTIAL_PEPPER ?? '';
  return hash(pepper + plain, { type: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 });
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dev = args.includes('--dev');
  const reset = args.includes('--reset');
  if (dev) assertDevFixturesAllowed(process.env);
  if (reset) assertResetAllowed(process.env);

  const db = new PrismaClient();
  try {
    if (reset) {
      await truncateApplicationTables(db);
      console.log('reset: application tables truncated');
    }
    const existing = await db.user.count({ where: { role: 'admin', active: true } });
    let admin: { username: string; credentialHash: string } | undefined;
    if (existing === 0) {
      const env = seedEnvSchema.safeParse(process.env);
      if (!env.success) throw new BaselineSeedError('SEED_ADMIN_USERNAME / SEED_ADMIN_PASSWORD missing or invalid');
      admin = { username: env.data.SEED_ADMIN_USERNAME, credentialHash: await hashCredential(env.data.SEED_ADMIN_PASSWORD) };
    }
    // CLI entrypoint: the one place the seed Clock instant is taken from the wall clock.
    // eslint-disable-next-line no-restricted-syntax
    const report = await db.$transaction((tx) => runBaselineSeed(tx, { at: new Date(), admin }));
    console.log(`settings: ${report.settingsCreated ? 'created' : 'skipped'}`);
    console.log(`passes: created ${report.passesCreated.length}`);
    console.log(`admin: ${report.adminCreated ? 'created' : 'skipped'}`);
    if (dev) console.log('dev fixtures: not implemented yet (deferred, see task.md B1 notes)');
  } finally {
    await db.$disconnect();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
