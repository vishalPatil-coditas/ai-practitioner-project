import { PrismaClient } from '@prisma/client';

export default async function globalTeardown(): Promise<void> {
  const admin = process.env.TEST_DATABASE_ADMIN_URL;
  const name = process.env.TEST_DATABASE_NAME;
  if (!admin || !name) return;
  const db = new PrismaClient({ datasourceUrl: admin });
  await db.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await db.$disconnect();
}
