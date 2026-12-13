import { Injectable } from '@nestjs/common';
import type { Pass } from '@prisma/client';
import { AppError } from '../../../common';
import { PrismaService, Prisma, type TxClient } from '../../../database';

export interface PassSummary { total: number; inUse: number; free: number; blocked: number }

@Injectable()
export class PassQueryService {
  constructor(private readonly prisma: PrismaService) {}

  /** passesFree = max(0, min(count(free ∧ active), N − count(in_use))). */
  async summary(tx?: TxClient): Promise<PassSummary> {
    const db = this.prisma.client(tx);
    const [row] = await db.$queryRaw<{ total: number; inUse: bigint; freeActive: bigint; blocked: bigint }[]>(Prisma.sql`
      SELECT (SELECT cardinality("passNumbers") FROM "Settings" WHERE "id" = 1) AS "total",
             count(*) FILTER (WHERE "state" = 'in_use') AS "inUse",
             count(*) FILTER (WHERE "state" = 'free' AND "active") AS "freeActive",
             count(*) FILTER (WHERE "state" = 'blocked') AS "blocked"
        FROM "Pass"`);
    const total = Number(row?.total ?? 0);
    const inUse = Number(row?.inUse ?? 0);
    return { total, inUse, free: Math.max(0, Math.min(Number(row?.freeActive ?? 0), total - inUse)), blocked: Number(row?.blocked ?? 0) };
  }

  async list(tx?: TxClient) {
    const rows = await this.prisma.client(tx).pass.findMany({ where: { OR: [{ active: true }, { state: { not: 'free' } }] }, orderBy: { number: 'asc' }, include: { currentVisit: { select: { id: true, candidate: { select: { name: true } } } } } });
    return rows.map((p) => this.dto(p, p.currentVisit ? { visitId: p.currentVisit.id, candidateName: p.currentVisit.candidate.name } : undefined));
  }

  async get(number: number, tx?: TxClient) {
    const p = await this.prisma.client(tx).pass.findUnique({ where: { number }, include: { currentVisit: { select: { id: true, candidate: { select: { name: true } } } } } });
    if (!p) throw new AppError('NOT_FOUND', { message: 'Pass not found' });
    return this.dto(p, p.currentVisit ? { visitId: p.currentVisit.id, candidateName: p.currentVisit.candidate.name } : undefined);
  }

  async holderOf(visitId: string, tx?: TxClient): Promise<number | null> {
    return (await this.prisma.client(tx).pass.findUnique({ where: { currentVisitId: visitId }, select: { number: true } }))?.number ?? null;
  }

  async lastStateChangeAt(tx?: TxClient): Promise<Date | null> {
    return (await this.prisma.client(tx).pass.aggregate({ _max: { stateChangedAt: true } }))._max.stateChangedAt;
  }

  private dto(p: Pass, holder?: { visitId: string; candidateName: string }) {
    return { number: p.number, active: p.active, state: p.state, blockedReason: p.blockedReason, ...(holder ? { holder } : {}), stateChangedAt: p.stateChangedAt, version: p.version };
  }
}
