import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { RequestContext } from '../context/request-context';
import { AppError } from '../errors/app-error';

/** Role security needs a well-formed X-Device-Id (the middleware only keeps well-formed values). TA/Admin are never rejected (PD-R8). */
@Injectable()
export class DeviceGuard implements CanActivate {
  constructor(private readonly ctx: RequestContext) {}

  canActivate(c: ExecutionContext): boolean {
    if (c.getType() !== 'http') return true;
    const cur = this.ctx.current();
    if (cur?.actor?.kind === 'user' && cur.actor.role === 'security' && !cur.deviceId) {
      throw new AppError('DEVICE_ID_REQUIRED', { message: 'X-Device-Id header is required' });
    }
    return true;
  }
}
