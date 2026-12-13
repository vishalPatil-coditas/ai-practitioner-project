import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { AppError, Clock, IfMatch, IfMatchVersion, Idempotent, RateLimit, RequestContext, Roles, WeakEtag, ok, zodPipe } from '../../../common';
import {
  AdmitBody, ArriveBody, BlockBody, CloseOpenBody, ExitBody, GateVisitsQuery, ScanBody, SearchQuery, SnapshotQuery,
} from '../dto/gate.schemas';
import type { GateTab } from '../dto/gate.dto';
import { GateQueryService } from '../services/gate-query.service';
import { GateService } from '../services/gate.service';
import { PassQueryService } from '../services/pass-query.service';
import { PassService } from '../services/pass.service';
import { PrismaService } from '../../../database';

type Dates = { date?: string };

@Controller('gate')
export class GateController {
  constructor(
    private readonly gate: GateService,
    private readonly query: GateQueryService,
    private readonly passes: PassService,
    private readonly passQuery: PassQueryService,
    private readonly prisma: PrismaService,
    private readonly ctx: RequestContext,
    private readonly clock: Clock,
  ) {}

  /** G-32: Security may only read today. */
  private dateFor(q: Dates): string {
    const today = this.query.today();
    const date = !q.date || q.date === 'today' ? today : q.date;
    if (date !== today && this.ctx.current()?.actor?.role === 'security') throw new AppError('FORBIDDEN', { message: 'Forbidden' });
    return date;
  }

  @Post('scan')
  @Roles('security')
  @HttpCode(200)
  @RateLimit('GATE_SCAN')
  async scan(@Body(zodPipe(ScanBody)) b: { token: string }) {
    return this.query.scan(b.token);
  }

  @Get('search')
  @Roles('security', 'ta')
  @RateLimit('GATE_SCAN')
  search(@Query(zodPipe(SearchQuery)) q: { q: string }) {
    return this.query.search(q.q);
  }

  @Get('match')
  @Roles('security')
  match(@Query(zodPipe(SearchQuery)) q: { q: string }) {
    return this.query.match(q.q);
  }

  @Get('snapshot')
  @Roles('security', 'ta')
  @WeakEtag()
  snapshot(@Query(zodPipe(SnapshotQuery)) q: Dates) {
    return this.query.snapshot(this.dateFor(q));
  }

  @Get('visits')
  @Roles('security', 'ta')
  visits(@Query(zodPipe(GateVisitsQuery)) q: { tab: string; q?: string } & Dates) {
    return this.query.tab(q.tab as GateTab, this.dateFor(q), q.q);
  }

  @Post('visits/:id/arrive')
  @Roles('security')
  @HttpCode(200)
  @IfMatch({ required: false })
  @Idempotent()
  arrive(@Param('id') id: string, @Body(zodPipe(ArriveBody)) b: { occurredAt?: Date }, @IfMatchVersion() v?: number) {
    return this.gate.arrive(id, { occurredAt: b.occurredAt, expectedVersion: v }).then(() => this.query.one(id));
  }

  @Post('visits/:id/admit')
  @Roles('security')
  @HttpCode(200)
  @IfMatch({ required: false })
  @Idempotent()
  async admit(@Param('id') id: string, @Body(zodPipe(AdmitBody)) b: { passNumber: number; occurredAt?: Date }, @IfMatchVersion() v?: number) {
    await this.gate.admit(id, { passNumber: b.passNumber, occurredAt: b.occurredAt, expectedVersion: v });
    return ok({ visit: await this.query.one(id), pass: await this.passQuery.get(b.passNumber), passes: await this.passQuery.summary() });
  }

  @Post('visits/:id/exit')
  @Roles('security')
  @HttpCode(200)
  @IfMatch({ required: false })
  @Idempotent()
  exit(@Param('id') id: string, @Body(zodPipe(ExitBody)) b: { passOutcome: 'returned' | 'not_returned' | 'lost'; occurredAt?: Date }, @IfMatchVersion() v?: number) {
    return this.gate.exit(id, { passOutcome: b.passOutcome, occurredAt: b.occurredAt, expectedVersion: v }).then(() => this.query.one(id));
  }

  @Post('visits/:id/step-out')
  @Roles('security')
  @HttpCode(200)
  @IfMatch({ required: false })
  @Idempotent()
  stepOut(@Param('id') id: string, @Body(zodPipe(ExitBody)) b: { passOutcome: 'returned' | 'not_returned' | 'lost'; occurredAt?: Date }, @IfMatchVersion() v?: number) {
    return this.gate.stepOut(id, { passOutcome: b.passOutcome, occurredAt: b.occurredAt, expectedVersion: v }).then(() => this.query.one(id));
  }

  @Post('visits/:id/left-before-admit')
  @Roles('security')
  @HttpCode(200)
  @IfMatch({ required: false })
  @Idempotent()
  left(@Param('id') id: string, @Body(zodPipe(ArriveBody)) b: { occurredAt?: Date }, @IfMatchVersion() v?: number) {
    return this.gate.leftBeforeAdmit(id, { occurredAt: b.occurredAt, expectedVersion: v }).then(() => this.query.one(id));
  }

  @Post('visits/:id/close-open')
  @Roles('security', 'admin')
  @HttpCode(200)
  @IfMatch({ required: false })
  @Idempotent()
  closeOpen(@Param('id') id: string, @Body(zodPipe(CloseOpenBody)) b: { exitedAt: Date; reason: string; passOutcome?: 'returned' | 'not_returned' | 'lost' }, @IfMatchVersion() v?: number) {
    return this.gate.closeOpen(id, { ...b, expectedVersion: v }).then(() => this.query.one(id));
  }

  @Get('passes')
  @Roles('security', 'ta')
  async passList() {
    return ok({ summary: await this.passQuery.summary(), passes: await this.passQuery.list() });
  }

  @Post('passes/:number/block')
  @Roles('security', 'admin')
  @HttpCode(200)
  @Idempotent()
  async block(@Param('number', ParseIntPipe) number: number, @Body(zodPipe(BlockBody)) b: { reason: 'not_returned' | 'lost'; note?: string }) {
    await this.prisma.transaction((tx) => this.passes.block(tx, { number, reason: b.reason, note: b.note, at: this.clock.now() }));
    return this.passQuery.get(number);
  }
}
