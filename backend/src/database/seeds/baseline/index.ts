import { Prisma, PrismaClient } from '@prisma/client';
import { SETTINGS_DEFAULTS, TEST_SETTINGS_OVERRIDES } from '../../../config/settings.defaults';
import type { TxClient } from '../../tx';

type Db = PrismaClient | TxClient;

export interface BaselineOptions {
  /** The seed Clock instant; bound as a parameter, never SQL now() (R6). */
  at: Date;
  /** Bootstrap admin. Created only if no active admin exists. */
  admin?: { username: string; credentialHash: string };
  /** Test harness: apply TEST_SETTINGS_OVERRIDES after seeding (never in production db:seed). */
  applyTestOverrides?: boolean;
}

export interface BaselineReport {
  settingsCreated: boolean;
  passesCreated: number[];
  adminCreated: boolean;
}

export class BaselineSeedError extends Error {}

async function audit(db: Db, at: Date, action: string, entityType: string, entityId: string | null, after: unknown): Promise<void> {
  await db.$executeRaw(Prisma.sql`
    INSERT INTO "AuditLog" ("at", "actorKind", "action", "entityType", "entityId", "after", "meta")
    VALUES (${at}, 'system'::"ActorKind", ${action}, ${entityType}, ${entityId}, ${JSON.stringify(after)}::jsonb, ${JSON.stringify({ seed: true })}::jsonb)`);
}

/** Idempotent baseline (Settings, Pass pool, bootstrap Admin). Safe in every environment; also called by the test harness. */
export async function runBaselineSeed(db: Db, opts: BaselineOptions): Promise<BaselineReport> {
  const d = SETTINGS_DEFAULTS;
  const { at } = opts;

  const inserted = await db.$executeRaw(Prisma.sql`
    INSERT INTO "Settings" ("id", "passNumbers", "graceMinutes", "retentionMonths", "officeDays", "officeOpenTime", "officeCloseTime",
      "endOfDayTime", "passesFullAlertMinutes", "officeName", "officeAddress", "reportingInstructions", "privacyNotice",
      "inviteSubject", "inviteBody", "cancellationSubject", "cancellationBody", "version", "updatedAt")
    VALUES (1, ${[...d.passNumbers]}::int[], ${d.graceMinutes}, ${d.retentionMonths}, ${[...d.officeDays]}::int[], ${d.officeOpenTime}, ${d.officeCloseTime},
      ${d.endOfDayTime}, ${d.passesFullAlertMinutes}, ${d.officeName}, ${d.officeAddress}, ${d.reportingInstructions}, ${d.privacyNotice},
      ${d.inviteSubject}, ${d.inviteBody}, ${d.cancellationSubject}, ${d.cancellationBody}, 1, ${at})
    ON CONFLICT ("id") DO NOTHING`);
  const settingsCreated = inserted === 1;
  if (settingsCreated) await audit(db, at, 'settings.updated', 'settings', '1', { defaults: true });

  // Passes follow the existing Settings.passNumbers, not the literal 1..15.
  const rows = await db.$queryRaw<{ passNumbers: number[] }[]>(Prisma.sql`SELECT "passNumbers" FROM "Settings" WHERE "id" = 1`);
  const numbers = rows[0]?.passNumbers ?? [];
  const passesCreated: number[] = [];
  for (const n of numbers) {
    const c = await db.$executeRaw(Prisma.sql`
      INSERT INTO "Pass" ("number", "active", "state", "stateChangedAt", "version")
      VALUES (${n}, true, 'free'::"PassState", ${at}, 1) ON CONFLICT ("number") DO NOTHING`);
    if (c === 1) passesCreated.push(n);
  }
  if (passesCreated.length > 0) await audit(db, at, 'pass.pool_synced', 'pass', null, { created: passesCreated });

  let adminCreated = false;
  const active = await db.user.count({ where: { role: 'admin', active: true } });
  if (active === 0) {
    if (!opts.admin) throw new BaselineSeedError('No active admin exists and SEED_ADMIN_USERNAME / SEED_ADMIN_PASSWORD were not provided');
    const taken = await db.user.findUnique({ where: { username: opts.admin.username }, select: { id: true } });
    if (taken) throw new BaselineSeedError(`Username "${opts.admin.username}" already exists but is not an active admin`);
    const c = await db.$executeRaw(Prisma.sql`
      INSERT INTO "User" ("username", "displayName", "role", "credentialHash", "mustChangeCredential", "version", "updatedAt")
      VALUES (${opts.admin.username}, 'Administrator', 'admin'::"Role", ${opts.admin.credentialHash}, true, 1, ${at})
      ON CONFLICT ("username") DO NOTHING`);
    adminCreated = c === 1;
    if (adminCreated) await audit(db, at, 'user.created', 'user', null, { role: 'admin', username: opts.admin.username });
  }

  if (opts.applyTestOverrides) {
    await db.$executeRaw(Prisma.sql`UPDATE "Settings" SET "graceMinutes" = ${TEST_SETTINGS_OVERRIDES.graceMinutes}, "officeDays" = ${[...TEST_SETTINGS_OVERRIDES.officeDays]}::int[] WHERE "id" = 1`);
  }
  return { settingsCreated, passesCreated, adminCreated };
}
