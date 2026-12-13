import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { Clock, IsoDate, Roles, WeakEtag, todayIst, zodPipe } from '../../../common';
import { DashboardQueryService } from '../services/dashboard-query.service';

const SnapshotQuery = z.object({ date: IsoDate.optional() });

@Controller('dashboard')
@Roles('ta')
export class DashboardController {
  constructor(private readonly dashboard: DashboardQueryService, private readonly clock: Clock) {}

  @Get('snapshot')
  @WeakEtag()
  snapshot(@Query(zodPipe(SnapshotQuery)) q: { date?: string }) {
    return this.dashboard.snapshot(q.date ?? todayIst(this.clock));
  }
}
