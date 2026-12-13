import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { Clock } from '../time/clock';

export const CLAIM_STALE_MS = 60_000;
export const RECORD_TTL_MS = 24 * 3_600_000;

export type ClaimResult =
  | { kind: 'claimed' }
  | { kind: 'replay'; status: number; body: unknown; location?: string }
  | { kind: 'in_progress' }
  | { kind: 'reused' };

interface Row { id: string; requestHash: string; responseStatus: number | null; responseBody: { headers?: { location?: string }; body: unknown } | null; completedAt: Date | null; createdAt: Date }

@Injectable()
export class IdempotencyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {}

  async claim(userId: string, key: string, method: string, path: string, requestHash: string): Promise<ClaimResult> {
    const now = this.clock.now();
    const inserted = await this.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
      INSERT INTO "IdempotencyRecord" ("userId", "key", "method", "path", "requestHash", "createdAt")
      VALUES (${userId}::uuid, ${key}, ${method}, ${path}, ${requestHash}, ${now})
      ON CONFLICT ("userId", "key") DO NOTHING RETURNING "id"`);
    if (inserted.length) return { kind: 'claimed' };

    const rows = await this.prisma.$queryRaw<Row[]>(Prisma.sql`
      SELECT "id", "requestHash", "responseStatus", "responseBody", "completedAt", "createdAt"
      FROM "IdempotencyRecord" WHERE "userId" = ${userId}::uuid AND "key" = ${key}`);
    const row = rows[0];
    if (!row) return this.claim(userId, key, method, path, requestHash); // deleted in between: retry
    const age = now.getTime() - row.createdAt.getTime();

    if (age >= RECORD_TTL_MS) {
      // expired rows count as absent: replace atomically
      const replaced = await this.prisma.$executeRaw(Prisma.sql`
        UPDATE "IdempotencyRecord" SET "method" = ${method}, "path" = ${path}, "requestHash" = ${requestHash}, "responseStatus" = NULL,
          "responseBody" = NULL, "completedAt" = NULL, "createdAt" = ${now}
        WHERE "id" = ${row.id}::uuid AND "createdAt" = ${row.createdAt}`);
      return replaced === 1 ? { kind: 'claimed' } : this.claim(userId, key, method, path, requestHash);
    }
    if (row.requestHash !== requestHash) return { kind: 'reused' };
    if (row.completedAt && row.responseStatus !== null) {
      return { kind: 'replay', status: row.responseStatus, body: row.responseBody?.body, location: row.responseBody?.headers?.location };
    }
    if (age >= CLAIM_STALE_MS) {
      // abandoned claim: conditional re-claim
      const reclaimed = await this.prisma.$executeRaw(Prisma.sql`
        UPDATE "IdempotencyRecord" SET "createdAt" = ${now} WHERE "id" = ${row.id}::uuid AND "completedAt" IS NULL AND "createdAt" = ${row.createdAt}`);
      if (reclaimed === 1) return { kind: 'claimed' };
    }
    return { kind: 'in_progress' };
  }

  async complete(userId: string, key: string, status: number, body: unknown, location?: string): Promise<void> {
    const payload = JSON.stringify({ headers: location ? { location } : {}, body: body ?? null });
    await this.prisma.$executeRaw(Prisma.sql`
      UPDATE "IdempotencyRecord" SET "responseStatus" = ${status}, "responseBody" = ${payload}::jsonb, "completedAt" = ${this.clock.now()}
      WHERE "userId" = ${userId}::uuid AND "key" = ${key}`);
  }

  /** After any error: let the client retry the same key. */
  async release(userId: string, key: string): Promise<void> {
    await this.prisma.$executeRaw(Prisma.sql`DELETE FROM "IdempotencyRecord" WHERE "userId" = ${userId}::uuid AND "key" = ${key} AND "completedAt" IS NULL`);
  }

  async purge(at: Date): Promise<number> {
    const cutoff = new Date(at.getTime() - RECORD_TTL_MS);
    return this.prisma.$executeRaw(Prisma.sql`DELETE FROM "IdempotencyRecord" WHERE "createdAt" < ${cutoff}`);
  }
}
