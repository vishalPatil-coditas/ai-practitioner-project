import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';
import { RequestContext } from '../context/request-context';
import { AppError } from './app-error';
import { ERROR_STATUS, type ErrorCode } from './error-codes';

interface Mapped {
  status: number;
  code: ErrorCode;
  message: string;
  details?: unknown;
  current?: unknown;
  retryAfterSeconds?: number;
}

const GENERIC_5XX = 'Internal server error';

/** Maps every thrown value to the error envelope {error:{code,message,details?,requestId,current?}}. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Http');

  constructor(private readonly ctx: RequestContext) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') throw exception;
    const res = host.switchToHttp().getResponse<Response>();
    const m = this.map(exception);
    const requestId = this.ctx.current()?.requestId ?? 'unknown';

    if (m.status >= 500) this.logger.error(`${m.code} ${exception instanceof Error ? (exception.stack ?? exception.message) : String(exception)}`);
    else if (m.code === 'RATE_LIMITED') this.logger.warn(`rate limited ${JSON.stringify(m.details ?? {})}`);

    const retry = m.retryAfterSeconds ?? (m.details as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds;
    if (typeof retry === 'number' && (m.code === 'RATE_LIMITED' || m.code === 'ACCOUNT_LOCKED')) res.setHeader('Retry-After', String(Math.max(1, Math.ceil(retry))));

    res.status(m.status).json({
      error: {
        code: m.code,
        message: m.status >= 500 && m.code === 'INTERNAL_ERROR' ? GENERIC_5XX : m.message,
        ...(m.details !== undefined ? { details: m.details } : {}),
        requestId,
        ...(m.current !== undefined ? { current: m.current } : {}),
      },
    });
  }

  private map(e: unknown): Mapped {
    if (e instanceof AppError) return { status: e.status, code: e.code, message: e.message, details: e.details, current: e.current };

    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
      return { status: 404, code: 'NOT_FOUND', message: 'Not found' };
    }

    const bodyParser = e as { type?: string; status?: number };
    if (bodyParser?.type === 'entity.too.large') return { status: 400, code: 'MALFORMED_REQUEST', message: 'Request body too large', details: { reason: 'payload_too_large' } };
    if (bodyParser?.type === 'entity.parse.failed' || bodyParser?.type === 'encoding.unsupported') return { status: 400, code: 'MALFORMED_REQUEST', message: 'Malformed request body' };

    if (e instanceof HttpException) {
      const s = e.getStatus();
      if (s === 404) return { status: 404, code: 'NOT_FOUND', message: 'Not found' };
      if (s === 401) return { status: 401, code: 'UNAUTHENTICATED', message: 'Authentication required' };
      if (s === 403) return { status: 403, code: 'FORBIDDEN', message: 'Forbidden' };
      if (s === 429) return { status: 429, code: 'RATE_LIMITED', message: 'Too many requests', retryAfterSeconds: 1 };
      if (s === 413) return { status: 400, code: 'MALFORMED_REQUEST', message: 'Request body too large', details: { reason: 'payload_too_large' } };
      if (s >= 400 && s < 500) return { status: 400, code: 'MALFORMED_REQUEST', message: 'Malformed request' };
    }
    return { status: ERROR_STATUS.INTERNAL_ERROR, code: 'INTERNAL_ERROR', message: GENERIC_5XX };
  }
}
