import { Injectable } from '@nestjs/common';
import { Clock } from '../../../common';
import { PrismaService } from '../../../database';
import { VISIT_INCLUDE, toVisitDto, type VisitDTO } from '../../scheduling';

/** Batched DTO assembly for realtime (≤ 5 queries for 500 ids). */
@Injectable()
export class LiveReadService {
  constructor(private readonly prisma: PrismaService, private readonly clock: Clock) {}

  async visitsByIds(ids: string[]): Promise<VisitDTO[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.visit.findMany({ where: { id: { in: ids } }, include: VISIT_INCLUDE });
    const asOf = this.clock.now();
    const byId = new Map(rows.map((r) => [r.id, toVisitDto(r, asOf)]));
    return ids.map((id) => byId.get(id)).filter((v): v is VisitDTO => !!v);
  }
}
