import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Response } from 'express';
import type { Observable } from 'rxjs';

/** Every auth response is `Cache-Control: no-store`. */
@Injectable()
export class NoStoreInterceptor implements NestInterceptor {
  intercept(c: ExecutionContext, next: CallHandler): Observable<unknown> {
    c.switchToHttp().getResponse<Response>().setHeader('Cache-Control', 'no-store');
    return next.handle();
  }
}
