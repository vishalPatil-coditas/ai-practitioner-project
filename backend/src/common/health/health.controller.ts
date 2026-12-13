import { Controller, Get, Injectable, VERSION_NEUTRAL } from '@nestjs/common';
import { AppError } from '../errors/app-error';
import { Public, SkipThrottle } from '../security/decorators';
import { HealthContributors, type HealthContributor } from './health-contributors';

@Injectable()
export class HealthState {
  draining = false;
}

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });

@Controller({ path: 'health', version: VERSION_NEUTRAL })
@Public()
@SkipThrottle()
export class HealthController {
  constructor(
    private readonly state: HealthState,
    private readonly registry: HealthContributors,
  ) {}

  @Get()
  live() {
    return { status: 'ok' };
  }

  @Get('ready')
  async ready() {
    const list: HealthContributor[] = this.registry.list();
    const checks: Record<string, 'up' | 'down'> = {};
    await Promise.all(
      list.map(async (c) => {
        try {
          await withTimeout(c.check(), 2000);
          checks[c.name] = 'up';
        } catch {
          checks[c.name] = 'down';
        }
      }),
    );
    if (this.state.draining) checks.draining = 'down';
    if (Object.values(checks).includes('down')) throw new AppError('SERVICE_UNAVAILABLE', { message: 'Service unavailable', details: { checks } });
    return { status: 'ready', checks };
  }
}
