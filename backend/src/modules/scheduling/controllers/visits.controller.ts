import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { IfMatch, IfMatchVersion, Idempotent, Roles, WeakEtag, created, cursorPage, ok, paged, zodPipe } from '../../../common';
import {
  CancelBody, CreateVisitBody, DayQuery, DuplicateCheckBody, EventsQuery, ListVisitsQuery, RescheduleBody, UpdateVisitBody,
  type CancelInput, type CreateVisitInput, type DuplicateCheckInput, type ListVisitsFilters, type RescheduleInput, type UpdateVisitInput,
} from '../dto/scheduling.schemas';
import { VisitsQueryService } from '../services/visits-query.service';
import { VisitsService } from '../services/visits.service';

@Controller()
@Roles('ta')
export class VisitsController {
  constructor(
    private readonly visits: VisitsService,
    private readonly query: VisitsQueryService,
  ) {}

  @Get('visits')
  async list(@Query(zodPipe(ListVisitsQuery)) q: ListVisitsFilters) {
    const { items, total } = await this.query.list(q);
    return paged(items, total, q);
  }

  @Post('visits')
  @Idempotent()
  async create(@Body(zodPipe(CreateVisitBody)) body: CreateVisitInput) {
    const v = await this.visits.createVisit(body);
    return created(v, `/api/v1/visits/${v.id}`);
  }

  @Post('visits/duplicate-check')
  @HttpCode(200)
  async duplicateCheck(@Body(zodPipe(DuplicateCheckBody)) b: DuplicateCheckInput) {
    return ok({ duplicates: await this.query.findDuplicates(b) });
  }

  @Get('visits/:id')
  get(@Param('id') id: string) {
    return this.query.get(id);
  }

  @Get('visits/:id/events')
  async events(@Param('id') id: string, @Query(zodPipe(EventsQuery)) q: { cursor?: string; limit: number }) {
    const r = await this.query.getEvents(id, q.cursor, q.limit);
    return cursorPage(r.items, r.nextCursor);
  }

  @Patch('visits/:id')
  @IfMatch({ required: true })
  @Idempotent()
  update(@Param('id') id: string, @Body(zodPipe(UpdateVisitBody)) body: UpdateVisitInput, @IfMatchVersion() version: number) {
    return this.visits.updateVisit(id, body, version);
  }

  @Post('visits/:id/reschedule')
  @IfMatch({ required: true })
  @Idempotent()
  async reschedule(@Param('id') id: string, @Body(zodPipe(RescheduleBody)) body: RescheduleInput, @IfMatchVersion() version: number) {
    const r = await this.visits.reschedule(id, body, version);
    return created(r, `/api/v1/visits/${r.new.id}`);
  }

  @Post('visits/:id/cancel')
  @HttpCode(200)
  @IfMatch({ required: true })
  @Idempotent()
  cancel(@Param('id') id: string, @Body(zodPipe(CancelBody)) body: CancelInput, @IfMatchVersion() version: number) {
    return this.visits.cancel(id, body, version);
  }

  @Get('schedule/day')
  @WeakEtag()
  day(@Query(zodPipe(DayQuery)) q: { date: string }) {
    return this.query.dayView(q.date);
  }
}
