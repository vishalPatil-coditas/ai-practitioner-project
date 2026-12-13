import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';
import { AppError } from '../errors/app-error';

export const IF_MATCH_META = 'ivm:if-match';

/** Accepts only "3" or W/"3" (PD-R3). Absent → undefined. Anything else → 422. */
export function parseIfMatch(header: string | undefined): number | undefined {
  if (header === undefined) return undefined;
  const m = /^(?:W\/)?"(\d{1,9})"$/.exec(header.trim());
  if (!m) throw new AppError('VALIDATION_ERROR', { message: 'If-Match must be a quoted version such as "3"', details: [{ path: 'If-Match', message: 'invalid format' }] });
  return Number(m[1]);
}

/** Route metadata read by RequestChecksInterceptor: required ⇒ 428 when absent; format ⇒ 422, both before body validation. */
export const IfMatch = (opts: { required: boolean }) => SetMetadata(IF_MATCH_META, opts);

/** Parameter: the version parsed (and already validated) by RequestChecksInterceptor. */
export const IfMatchVersion = createParamDecorator((_d: unknown, ctx: ExecutionContext): number | undefined => {
  return (ctx.switchToHttp().getRequest<Request & { ifMatchVersion?: number }>()).ifMatchVersion;
});
