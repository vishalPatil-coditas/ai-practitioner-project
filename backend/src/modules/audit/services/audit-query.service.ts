import { Injectable } from '@nestjs/common';
import { AppError, addDays, decodeCursor, sliceCursorPage, startOfIstDay, toIstIso } from '../../../common';
import { PrismaService, Prisma } from '../../../database';
import type { AuditFeedFilters } from '../dto/audit-feed-query.dto';
import type { AuditFeedRow } from '../dto/audit-feed-row.dto';

interface FeedDbRow {
  source: 'audit_log' | 'visit_event';
  id: bigint;
  at: Date;
  actorKind: 'user' | 'system';
  actorId: string | null;
  actorRole: string | null;
  deviceId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  before: unknown;
  after: unknown;
  reason: string | null;
  meta: unknown;
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);

/** Reads the `audit_feed` view only (rule 12). */
@Injectable()
export class AuditQueryService {
  constructor(private readonly prisma: PrismaService) {}

  async query(filters: AuditFeedFilters): Promise<{ rows: AuditFeedRow[]; nextCursor: string | null }> {
    const { cursor, limit, ...active } = filters;
    const where: Prisma.Sql[] = [];
    if (active.from) where.push(Prisma.sql`"at" >= ${startOfIstDay(active.from)}`);
    if (active.to) where.push(Prisma.sql`"at" < ${startOfIstDay(addDays(active.to, 1))}`);
    if (active.source) where.push(Prisma.sql`"source" = ${active.source}`);
    if (active.entityType) where.push(Prisma.sql`"entityType" IN (${Prisma.join(active.entityType)})`);
    if (active.entityId) where.push(Prisma.sql`"entityId" = ${active.entityId}`);
    if (active.actorId) where.push(Prisma.sql`"actorId" = ${active.actorId}::uuid`);
    if (active.action) {
      const parts = active.action.map((t) =>
        t.endsWith('.*') ? Prisma.sql`"action" LIKE ${`${escapeLike(t.slice(0, -1))}%`} ESCAPE '\\'` : Prisma.sql`"action" = ${t}`,
      );
      where.push(Prisma.sql`(${Prisma.join(parts, ' OR ')})`);
    }

    if (cursor) {
      this.assertDecodable(cursor);
      const k = decodeCursor<{ at: string; source: string; id: string }>(cursor, active);
      const at = new Date(k.at);
      const id = BigInt(k.id);
      where.push(Prisma.sql`("at" < ${at} OR ("at" = ${at} AND "source" > ${k.source}) OR ("at" = ${at} AND "source" = ${k.source} AND "id" < ${id}))`);
    }

    const rows = await this.prisma.$queryRaw<FeedDbRow[]>(Prisma.sql`
      SELECT * FROM "audit_feed"
      ${where.length ? Prisma.sql`WHERE ${Prisma.join(where, ' AND ')}` : Prisma.empty}
      ORDER BY "at" DESC, "source" ASC, "id" DESC
      LIMIT ${limit + 1}`);

    const page = sliceCursorPage(rows, limit, (r) => ({ at: r.at.toISOString(), source: r.source, id: r.id.toString() }), active);
    return { rows: await this.present(page.items), nextCursor: page.nextCursor };
  }

  private assertDecodable(cursor: string): void {
    try {
      const v = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown;
      if (v && typeof v === 'object') return;
    } catch {
      // fall through
    }
    throw new AppError('VALIDATION_ERROR', { message: 'cursor is malformed', details: [{ path: 'cursor', message: 'is malformed' }] });
  }

  private async present(rows: FeedDbRow[]): Promise<AuditFeedRow[]> {
    const ids = [...new Set(rows.map((r) => r.actorId).filter((x): x is string => !!x))];
    const users = ids.length ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true } }) : [];
    const names = new Map(users.map((u) => [u.id, u.displayName]));
    return rows.map((r) => {
      const displayName = r.actorId ? (names.get(r.actorId) ?? null) : null;
      return {
        source: r.source,
        id: r.id.toString(),
        at: toIstIso(r.at),
        actor: { kind: r.actorKind, id: r.actorId, displayName, role: r.actorRole },
        actorName: displayName,
        deviceId: r.deviceId,
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        before: r.before ?? null,
        after: r.after ?? null,
        reason: r.reason,
        meta: r.source === 'audit_log' ? r.meta ?? null : null,
      };
    });
  }
}
