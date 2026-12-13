import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { map, type Observable } from 'rxjs';
import { RAW_RESPONSE, WEAK_ETAG } from './raw-response.decorator';
import { ResponseMarker } from './response-helpers';
import { canonicalJson, serialize } from './serialize';

function stripKeys(v: unknown, exclude: string[]): unknown {
  if (Array.isArray(v)) return v.map((x) => stripKeys(x, exclude));
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v).filter(([k]) => !exclude.includes(k)).map(([k, x]) => [k, stripKeys(x, exclude)]));
  }
  return v;
}

/** Envelope {data, meta?}, status/Location markers, wire serializer, strong ETag from `version`, weak ETag + 304. */
@Injectable()
export class ResponseEnvelopeInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (ctx.getType() !== 'http') return next.handle();
    const handler = ctx.getHandler();
    const raw = this.reflector.getAllAndOverride<boolean>(RAW_RESPONSE, [handler, ctx.getClass()]);
    const weak = this.reflector.get<{ exclude: string[] }>(WEAK_ETAG, handler);
    const http = ctx.switchToHttp();
    const res = http.getResponse<Response>();
    const req = http.getRequest<Request>();

    return next.handle().pipe(
      map((result) => {
        if (raw) return result;
        const marker = result instanceof ResponseMarker ? result : new ResponseMarker(res.statusCode || 200, result);
        if (result === undefined && marker.status !== 204) {
          throw new Error('Handler returned undefined on a non-204 route');
        }
        if (marker.status !== 200 || result instanceof ResponseMarker) res.status(marker.status);
        if (marker.location) res.setHeader('Location', marker.location);
        if (marker.status === 204) return undefined;

        const data = serialize(marker.data);
        const body: { data: unknown; meta?: unknown } = { data };
        if (marker.meta) body.meta = serialize(marker.meta);

        let etag: string | undefined;
        if (weak) {
          etag = `W/"${createHash('sha1').update(canonicalJson(stripKeys(data, weak.exclude))).digest('hex')}"`;
        } else if (data && typeof data === 'object' && !Array.isArray(data) && Number.isInteger((data as { version?: unknown }).version)) {
          etag = `"${(data as { version: number }).version}"`;
        }
        if (etag) {
          res.setHeader('ETag', etag);
          const inm = req.header('if-none-match');
          if (weak && inm && inm.split(',').map((s) => s.trim()).includes(etag)) {
            res.status(304);
            return undefined;
          }
        }
        return body;
      }),
    );
  }
}
