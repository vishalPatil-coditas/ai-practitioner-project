/* eslint-disable @typescript-eslint/no-unused-vars -- bodies on `{}` routes are validated only */
import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { IfMatch, IfMatchVersion, IstDateTime, Idempotent, Roles, ok, paged, zodPipe } from '../../../common';
import { AckManyBody, AlertListQuery, ResolveBody } from '../dto/alert.schemas';
import { EmptyBody } from '../dto/coordination.schemas';
import { AlertsService, type AlertFilters } from '../services/alerts.service';
import { UnscheduledResolutionService, type ResolveInput } from '../services/unscheduled-resolution.service';

@Controller()
@Roles('ta')
export class AlertsController {
  constructor(private readonly alerts: AlertsService, private readonly resolution: UnscheduledResolutionService) {}

  @Get('alerts')
  async list(@Query(zodPipe(AlertListQuery)) q: AlertFilters) {
    const { items, total } = await this.alerts.list(q);
    return paged(items, total, q);
  }

  @Get('alerts/summary')
  summary() {
    return this.alerts.summary();
  }

  /** Registered before `alerts/:id/ack` so the literal path wins. */
  @Post('alerts/ack')
  @HttpCode(200)
  @Idempotent()
  ackMany(@Body(zodPipe(AckManyBody)) b: { ids: string[] } | { all: true; type?: AlertFilters['type'] }) {
    return this.alerts.ackMany(b);
  }

  @Post('alerts/:id/ack')
  @HttpCode(200)
  @Idempotent()
  ack(@Param('id') id: string, @Body(zodPipe(EmptyBody)) _b: unknown) {
    return this.alerts.ack(id);
  }

  @Get('unscheduled-arrivals/:id/matches')
  matches(@Param('id') id: string) {
    return this.resolution.matches(id);
  }

  @Post('unscheduled-arrivals/:id/resolve')
  @HttpCode(200)
  @IfMatch({ required: true })
  @Idempotent()
  async resolve(@Param('id') id: string, @Body(zodPipe(ResolveBody)) b: Record<string, unknown>, @IfMatchVersion() v: number) {
    const input = (b.action === 'add_to_today' && typeof b.slotStart === 'string'
      ? { ...b, slotStart: IstDateTime.parse(b.slotStart) }
      : b) as unknown as ResolveInput;
    return ok(await this.resolution.resolve(id, input, v));
  }
}
