import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RequestContext } from '../context/request-context';
import { AppError } from '../errors/app-error';
import { PUBLIC_META, ROLES_META, type Role } from './decorators';

/** admin ⊇ ta; security is never implied by admin/ta (routes list it explicitly). */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly ctx: RequestContext,
  ) {}

  canActivate(c: ExecutionContext): boolean {
    if (c.getType() !== 'http') return true;
    const targets = [c.getHandler(), c.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_META, targets)) return true;
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_META, targets);
    const actor = this.ctx.current()?.actor;
    if (!roles) throw new AppError('FORBIDDEN', { message: 'Forbidden' });
    if (!actor || actor.kind !== 'user' || !actor.role) throw new AppError('UNAUTHENTICATED', { message: 'Authentication required' });
    if (roles.includes(actor.role) || (actor.role === 'admin' && roles.includes('ta'))) return true;
    throw new AppError('FORBIDDEN', { message: 'Forbidden' });
  }
}
