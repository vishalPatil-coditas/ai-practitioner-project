import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { ReportingModule } from '../reporting';
import { LiveGateway } from './live.gateway';
import { ClockTicker } from './services/clock-ticker.service';
import { LiveEmitter } from './services/emitter.service';
import { LiveFanout } from './services/live-fanout.service';

@Module({
  imports: [AuthModule, ReportingModule],
  providers: [LiveEmitter, LiveGateway, LiveFanout, ClockTicker],
  exports: [LiveFanout, ClockTicker, LiveGateway],
})
export class RealtimeModule {}
