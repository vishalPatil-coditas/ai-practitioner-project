import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { AppError, Clock, PUBLIC_META, RequestContext } from '../../../common';
import type { AppConfig } from '../../../config/app-config';
import { PrismaService } from '../../../database';
import { AuditService } from '../../audit';
import type { AuthedRequest } from '../auth-context';
import { SessionService } from '../services/session.service';
import { readCookie } from '../services/session-cookie';

const LOCK_ALLOWED = new Set(['/auth/unlock', '/auth/lock', '/auth/logout', '/auth/me']);
const MUST_CHANGE_ALLOWED = new Set(['/auth/change-credential', '/auth/me', '/auth/logout']);
const MISMATCH_THROTTLE_MS = 60_000;

/** Global default-deny authentication (auth spec rule 8): cookie → device → idle → lock → must-change → context → activity. */
@Injectable()
export class SessionGuard implements CanActivate {
  private readonly lastMismatch = new Map<string, number>();

  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ctx: RequestContext,
    private readonly clock: Clock,
    @Inject('APP_CONFIG') private readonly config: AppConfig,
  ) {}

  async canActivate(c: ExecutionContext): Promise<boolean> {
    if (c.getType() !== 'http') return true;
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_META, [c.getHandler(), c.getClass()])) return true;

    const req = c.switchToHttp().getRequest<Request & AuthedRequest>();
    const raw = readCookie(req.headers.cookie, this.config.cookie.name);
    if (!raw) throw new AppError('UNAUTHENTICATED', { message: 'Authentication required' });
    const found = await this.sessions.validate(raw);
    if (!found) throw new AppError('UNAUTHENTICATED', { message: 'Authentication required' });
    const { user, ...session } = found;
    const now = this.clock.now();

    if (!user.active) {
      // Backstop when the user.deactivated event was lost.
      await this.ctx.runAsSystem('session-guard', now, () => this.prisma.transaction((tx) => this.sessions.revoke(tx, session, 'deactivated')), 'job:session-guard:0');
      throw new AppError('UNAUTHENTICATED', { message: 'Authentication required' });
    }

    // (2) device rule
    const device = this.ctx.current()?.deviceId;
    if (user.role === 'security') {
      if (!device) throw new AppError('DEVICE_ID_REQUIRED', { message: 'X-Device-Id header is required' });
      if (device !== session.deviceId) {
        await this.recordMismatch(session.id, device, now);
        throw new AppError('UNAUTHENTICATED', { message: 'Authentication required' });
      }
    }

    // (3) idle evaluation (Security only; GET polling is not activity)
    let lockedAt = session.lockedAt;
    if (user.role === 'security' && !lockedAt) {
      const idleMs = this.config.auth.gateIdleLockMinutes * 60_000;
      if (now.getTime() - session.lastActivityAt.getTime() >= idleMs) {
        await this.prisma.transaction((tx) => this.sessions.lock(tx, session, 'idle', now));
        lockedAt = now;
      }
    }

    const path = req.path.replace(/^\/api(\/v\d+)?/, '');
    // (4) lock gate
    if (lockedAt && !LOCK_ALLOWED.has(path)) throw new AppError('SESSION_LOCKED', { message: 'Session is locked' });
    // (5) forced credential change (TA/Admin only)
    if (user.role !== 'security' && user.mustChangeCredential && !MUST_CHANGE_ALLOWED.has(path)) {
      throw new AppError('CREDENTIAL_CHANGE_REQUIRED', { message: 'You must change your credential first' });
    }

    // (6) context
    this.ctx.setActor({ kind: 'user', id: user.id, role: user.role, sessionId: session.id });
    req.auth = { userId: user.id, role: user.role, sessionId: session.id, deviceId: session.deviceId, locked: lockedAt !== null };
    req.authUser = user;
    req.authSession = { ...session, lockedAt };

    // (7) activity: Security REST mutations on an unlocked session
    if (user.role === 'security' && !lockedAt && req.method !== 'GET' && req.method !== 'HEAD') {
      await this.sessions.touch(session.id, now);
    }
    return true;
  }

  /** `auth.device_mismatch`, at most one row per session per minute, in its own transaction. */
  private async recordMismatch(sessionId: string, presented: string, now: Date): Promise<void> {
    const last = this.lastMismatch.get(sessionId);
    if (last !== undefined && now.getTime() - last < MISMATCH_THROTTLE_MS) return;
    this.lastMismatch.set(sessionId, now.getTime());
    if (this.lastMismatch.size > 5000) this.lastMismatch.delete(this.lastMismatch.keys().next().value as string);
    await this.prisma.transaction((tx) =>
      this.audit.record(tx, { action: 'auth.device_mismatch', entityType: 'session', entityId: sessionId, actor: { kind: 'system', deviceId: presented } }),
    );
  }
}
