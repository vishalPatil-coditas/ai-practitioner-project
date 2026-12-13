import { Injectable, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { Clock } from '../time/clock';
import { RequestContext } from './request-context';

const REQUEST_ID = /^[A-Za-z0-9-]{8,40}$/;
export const DEVICE_ID = /^[A-Za-z0-9-]{8,64}$/;

@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  constructor(
    private readonly ctx: RequestContext,
    private readonly clock: Clock,
  ) {}

  use(req: Request, res: Response, next: NextFunction): void {
    const inbound = req.header('x-request-id');
    const requestId = inbound && REQUEST_ID.test(inbound) ? inbound : randomUUID();
    const device = req.header('x-device-id');
    res.setHeader('X-Request-Id', requestId);
    this.ctx.run(
      {
        requestId,
        ...(device && DEVICE_ID.test(device) ? { deviceId: device } : {}),
        ip: req.ip,
        userAgent: req.header('user-agent')?.slice(0, 300),
        startedAt: this.clock.now(),
      },
      next,
    );
  }
}
