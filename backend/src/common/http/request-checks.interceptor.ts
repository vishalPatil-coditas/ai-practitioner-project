import { CallHandler, ExecutionContext, Injectable, NestInterceptor, SetMetadata } from '@nestjs/common';
import { ModuleRef, Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { Observable } from 'rxjs';
import { AppError } from '../errors/app-error';
import { IF_MATCH_META, parseIfMatch } from './if-match';

export const RESOURCE_EXISTS = 'ivm:resource-exists';
export type ResourceLoader = (req: Request, moduleRef: ModuleRef) => Promise<boolean>;
/** PD-R1 step 404: the route's loader returns false (or throws NOT_FOUND) when the resource does not exist. */
export const ResourceExists = (loader: ResourceLoader) => SetMetadata(RESOURCE_EXISTS, loader);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () => new AppError('NOT_FOUND', { message: 'Not found' });

/**
 * PD-R1 order after the guards: malformed path id (404) → @ResourceExists (404) → If-Match presence (428)
 * and format (422) → the Zod pipes (422) → conditional UPDATE (412) → service rules (409).
 * Convention: a path param named `id` or ending in `Id` is a UUID; `number` is an integer.
 */
@Injectable()
export class RequestChecksInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly moduleRef: ModuleRef,
  ) {}

  async intercept(ctx: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    if (ctx.getType() !== 'http') return next.handle();
    const req = ctx.switchToHttp().getRequest<Request & { ifMatchVersion?: number }>();

    for (const [name, value] of Object.entries(req.params ?? {})) {
      if (name === 'id' || name.endsWith('Id')) {
        if (!UUID.test(value)) throw notFound();
      } else if (name === 'number' && !/^\d{1,9}$/.test(value)) throw notFound();
    }

    const loader = this.reflector.get<ResourceLoader | undefined>(RESOURCE_EXISTS, ctx.getHandler());
    if (loader && !(await loader(req, this.moduleRef))) throw notFound();

    const meta = this.reflector.get<{ required: boolean } | undefined>(IF_MATCH_META, ctx.getHandler());
    if (meta) {
      const header = req.header('if-match');
      if (header === undefined) {
        if (meta.required) throw new AppError('PRECONDITION_REQUIRED', { message: 'If-Match header is required' });
      } else {
        req.ifMatchVersion = parseIfMatch(header);
      }
    }
    return next.handle();
  }
}
