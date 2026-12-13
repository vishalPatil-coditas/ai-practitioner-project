import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { AppError, Idempotent, RequestContext, Roles, created, ok, zodPipe } from '../../../common';
import { UnscheduledBody, UnscheduledListQuery } from '../dto/gate.schemas';
import { GateQueryService } from '../services/gate-query.service';
import { UnscheduledService } from '../services/unscheduled.service';

@Controller('unscheduled-arrivals')
export class UnscheduledController {
  constructor(private readonly unscheduled: UnscheduledService, private readonly query: GateQueryService, private readonly ctx: RequestContext) {}

  @Post()
  @Roles('security')
  @Idempotent()
  async create(@Body(zodPipe(UnscheduledBody)) b: { name: string; phone: string; note?: string; suspectedVisitId?: string }) {
    const r = await this.unscheduled.record(b);
    return r.created ? created(r.dto, `/api/v1/unscheduled-arrivals/${r.dto.id}`) : ok(r.dto);
  }

  @Get()
  @Roles('security', 'ta')
  list(@Query(zodPipe(UnscheduledListQuery)) q: { date?: string; status?: 'pending_ta' | 'added' | 'linked' | 'turned_away' }) {
    const today = this.query.today();
    const date = !q.date || q.date === 'today' ? today : q.date;
    const security = this.ctx.current()?.actor?.role === 'security';
    if (security && date !== today) throw new AppError('FORBIDDEN', { message: 'Forbidden' });
    return this.unscheduled.list(date, security ? 'pending_ta' : q.status);
  }
}
