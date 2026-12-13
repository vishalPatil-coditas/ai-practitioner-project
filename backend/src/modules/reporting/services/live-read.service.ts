import { Injectable } from '@nestjs/common';
import { Clock, todayIst } from '../../../common';
import { PrismaService } from '../../../database';
import { PassQueryService, UnscheduledService, toGateVisitDto, type GateVisitDTO, type UnscheduledArrivalDTO } from '../../gate';
import { VISIT_INCLUDE, toVisitDto, type VisitDTO } from '../../scheduling';

/** Batched DTO assembly for realtime: the only sanctioned read facade for socket payloads (R4). */
@Injectable()
export class LiveReadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly passes: PassQueryService,
    private readonly unscheduled: UnscheduledService,
  ) {}

  private async rows(ids: string[]) {
    if (ids.length === 0) return [];
    return this.prisma.visit.findMany({ where: { id: { in: ids } }, include: VISIT_INCLUDE });
  }

  async visitsByIds(ids: string[]): Promise<VisitDTO[]> {
    const rows = await this.rows(ids);
    const asOf = this.clock.now();
    const byId = new Map(rows.map((r) => [r.id, toVisitDto(r, asOf)]));
    return ids.map((id) => byId.get(id)).filter((v): v is VisitDTO => !!v);
  }

  /** Security-safe mapper (separate from the staff DTO, R-9). */
  async gateVisitsByIds(ids: string[]): Promise<GateVisitDTO[]> {
    const rows = await this.rows(ids);
    if (rows.length === 0) return [];
    const free = (await this.passes.summary()).free;
    const asOf = this.clock.now();
    const today = todayIst(this.clock);
    const byId = new Map(rows.map((r) => [r.id, toGateVisitDto(r, asOf, today, free)]));
    return ids.map((id) => byId.get(id)).filter((v): v is GateVisitDTO => !!v);
  }

  passSummary() {
    return this.passes.summary();
  }

  async passesByNumbers(numbers: number[]) {
    const all = await this.passes.list();
    const set = new Set(numbers);
    return all.filter((p) => set.has(p.number));
  }

  /** Staff gets the full DTO; Security scope drops the free-text note (R-9). */
  async unscheduledById(id: string): Promise<{ staff: UnscheduledArrivalDTO; gate: Omit<UnscheduledArrivalDTO, 'note'> } | null> {
    try {
      const staff = await this.unscheduled.get(id);
      const { note: _note, ...gate } = staff;
      void _note;
      return { staff, gate };
    } catch {
      return null;
    }
  }
}
