import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { AppConfig } from '../../config/app-config';
import { AppAppConfigToken } from './tokens';
import { AppError } from '../errors/app-error';
import { SKIP_CSRF_META } from './decorators';

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Mutations need X-Requested-With: ivm and an allowed Origin (also on @Public routes such as login). */
@Injectable()
export class CsrfGuard implements CanActivate {
  private readonly allowed: Set<string>;

  constructor(
    private readonly reflector: Reflector,
    @Inject(AppAppConfigToken) config: AppConfig,
  ) {
    this.allowed = new Set([new URL(config.http.baseUrl).origin, ...config.http.corsOrigins]);
  }

  canActivate(c: ExecutionContext): boolean {
    if (c.getType() !== 'http') return true;
    const req = c.switchToHttp().getRequest<Request>();
    if (!MUTATING.has(req.method)) return true;
    if (this.reflector.getAllAndOverride<boolean>(SKIP_CSRF_META, [c.getHandler(), c.getClass()])) return true;
    const origin = req.header('origin');
    if (req.header('x-requested-with') !== 'ivm' || !origin || !this.allowed.has(origin)) {
      throw new AppError('FORBIDDEN', { message: 'Forbidden', details: { reason: 'csrf' } });
    }
    return true;
  }
}
