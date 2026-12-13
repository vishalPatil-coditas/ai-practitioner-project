import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { from, lastValueFrom, type Observable } from 'rxjs';
import { RequestContext } from '../context/request-context';
import { AppError } from '../errors/app-error';
import { canonicalJson } from '../http/serialize';
import { IDEMPOTENT_META } from './idempotent.decorator';
import { IdempotencyService } from './idempotency.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Outermost interceptor: it sees the enveloped body and status the inner interceptors produce. */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly service: IdempotencyService,
    private readonly ctx: RequestContext,
  ) {}

  intercept(c: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (c.getType() !== 'http' || !this.reflector.get<boolean>(IDEMPOTENT_META, c.getHandler())) return next.handle();
    return from(this.run(c, next));
  }

  private async run(c: ExecutionContext, next: CallHandler): Promise<unknown> {
    const http = c.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const key = req.header('idempotency-key');
    const userId = this.ctx.current()?.actor?.id;
    if (!key || !userId) return lastValueFrom(next.handle());
    if (!UUID.test(key)) throw new AppError('VALIDATION_ERROR', { message: 'Idempotency-Key must be a UUID', details: [{ path: 'Idempotency-Key', message: 'must be a UUID' }] });

    const query = Object.keys(req.query).sort().map((k) => `${k}=${String(req.query[k])}`).join('&');
    const hash = createHash('sha256').update(`${req.method} ${req.path}?${query}\n${canonicalJson(req.body ?? {})}`).digest('hex');

    const claim = await this.service.claim(userId, key, req.method, req.path, hash);
    if (claim.kind === 'reused') throw new AppError('IDEMPOTENCY_KEY_REUSED', { message: 'Idempotency-Key was used with a different request' });
    if (claim.kind === 'in_progress') throw new AppError('IDEMPOTENCY_IN_PROGRESS', { message: 'A request with this key is still in progress' });
    if (claim.kind === 'replay') {
      res.status(claim.status).setHeader('Idempotent-Replay', 'true');
      if (claim.location) res.setHeader('Location', claim.location);
      return claim.body === null ? undefined : claim.body;
    }

    try {
      const body = await lastValueFrom(next.handle());
      const status = res.statusCode;
      await this.service.complete(userId, key, status, body, res.getHeader('Location')?.toString());
      return body;
    } catch (e) {
      await this.service.release(userId, key);
      throw e;
    }
  }
}

