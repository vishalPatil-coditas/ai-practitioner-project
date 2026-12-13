import { Inject, Injectable } from '@nestjs/common';
import type { Role, Session, User } from '@prisma/client';
import { Clock, EventBus } from '../../../common';
import type { AppConfig } from '../../../config/app-config';
import { PrismaService, type TxClient } from '../../../database';
import { AuditService } from '../../audit';
import { SessionLockedEvent, SessionRevokedEvent } from '../events/session-events';
import { generateSessionToken, hashSessionToken } from './session-token';

export type RevokeReason = 'logout' | 'expired' | 'deactivated' | 'superseded' | 'admin_reset' | 'role_changed' | 'credential_changed';
export type SessionWithUser = Session & { user: User };

/** The only writer of `Session`. Audit rows and post-commit events are part of each method. */
@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly bus: EventBus,
    private readonly clock: Clock,
    @Inject('APP_CONFIG') private readonly config: AppConfig,
  ) {}

  ttlMinutes(role: Role): number {
    const a = this.config.auth;
    return role === 'security' ? (a.gateTtlMinutesOverride ?? a.gateTtlHours * 60) : (a.staffTtlMinutesOverride ?? a.staffTtlHours * 60);
  }

  idleLockMinutes(role: Role): number | null {
    return role === 'security' ? this.config.auth.gateIdleLockMinutes : null;
  }

  async create(tx: TxClient, p: { user: User; deviceId?: string | null; userAgent?: string | null; ip?: string | null; presentedSessionId?: string }): Promise<{ token: string; session: Session; superseded: string[] }> {
    const now = this.clock.now();
    const token = generateSessionToken();
    const superseded: string[] = [];
    if (p.presentedSessionId) {
      const old = await tx.session.findUnique({ where: { id: p.presentedSessionId } });
      if (old && !old.revokedAt) {
        await this.revokeRow(tx, old, 'superseded', now);
        superseded.push(old.id);
      }
    }
    if (p.user.role === 'security' && p.deviceId) {
      const others = await tx.session.findMany({
        where: { deviceId: p.deviceId, revokedAt: null, id: { notIn: superseded }, user: { role: 'security' } },
      });
      for (const o of others) {
        await this.revokeRow(tx, o, 'superseded', now);
        superseded.push(o.id);
      }
    }
    const session = await tx.session.create({
      data: {
        tokenHash: hashSessionToken(token),
        userId: p.user.id,
        deviceId: p.deviceId ?? null,
        userAgent: p.userAgent?.slice(0, 300) ?? null,
        ip: p.ip ?? null,
        createdAt: now,
        lastActivityAt: now,
        expiresAt: new Date(now.getTime() + this.ttlMinutes(p.user.role) * 60_000),
      },
    });
    return { token, session, superseded };
  }

  /** Active session for a raw cookie value, or null (unknown, revoked, expired). */
  async validate(rawToken: string): Promise<SessionWithUser | null> {
    const s = await this.prisma.session.findUnique({ where: { tokenHash: hashSessionToken(rawToken) }, include: { user: true } });
    if (!s || s.revokedAt || s.expiresAt <= this.clock.now()) return null;
    return s;
  }

  async touch(id: string, at: Date): Promise<void> {
    await this.prisma.session.updateMany({ where: { id, revokedAt: null }, data: { lastActivityAt: at } });
  }

  /** Conditional lock: only the winner audits and emits. Returns true when this call locked it. */
  async lock(tx: TxClient, s: Session, reason: 'idle' | 'manual', at: Date): Promise<boolean> {
    const r = await tx.session.updateMany({ where: { id: s.id, lockedAt: null, revokedAt: null }, data: { lockedAt: at } });
    if (r.count !== 1) return false;
    await this.audit.record(tx, { action: 'auth.session_locked', entityType: 'session', entityId: s.id, meta: { reason }, ...(reason === 'idle' ? { actor: { kind: 'system' as const } } : {}) });
    this.bus.publishAfterCommit(tx, new SessionLockedEvent(s.userId, s.id, reason));
    return true;
  }

  async unlock(tx: TxClient, s: Session, at: Date): Promise<boolean> {
    const r = await tx.session.updateMany({ where: { id: s.id, lockedAt: { not: null }, revokedAt: null }, data: { lockedAt: null, lastActivityAt: at } });
    if (r.count !== 1) return false;
    await this.audit.record(tx, { action: 'auth.session_unlocked', entityType: 'session', entityId: s.id });
    return true;
  }

  /** Revocation by the system (supersede, deactivate, reset, expiry, other sessions): `auth.session_revoked`, never `auth.logout`. */
  private async revokeRow(tx: TxClient, s: Session, reason: RevokeReason, at: Date): Promise<boolean> {
    const r = await tx.session.updateMany({ where: { id: s.id, revokedAt: null }, data: { revokedAt: at, revokedReason: reason } });
    if (r.count !== 1) return false;
    await this.audit.record(tx, { action: 'auth.session_revoked', entityType: 'session', entityId: s.id, meta: { reason, sessionId: s.id }, actor: { kind: 'system' } });
    this.bus.publishAfterCommit(tx, new SessionRevokedEvent(s.userId, s.id, reason));
    return true;
  }

  async revoke(tx: TxClient, s: Session, reason: RevokeReason): Promise<boolean> {
    return this.revokeRow(tx, s, reason, this.clock.now());
  }

  /** User-initiated logout: `auth.logout`, not `auth.session_revoked`. */
  async logout(tx: TxClient, s: Session): Promise<void> {
    const at = this.clock.now();
    const r = await tx.session.updateMany({ where: { id: s.id, revokedAt: null }, data: { revokedAt: at, revokedReason: 'logout' } });
    if (r.count !== 1) return;
    await this.audit.record(tx, { action: 'auth.logout', entityType: 'session', entityId: s.id });
    this.bus.publishAfterCommit(tx, new SessionRevokedEvent(s.userId, s.id, 'logout'));
  }

  async revokeAllForUser(tx: TxClient, userId: string, reason: RevokeReason, exceptSessionId?: string): Promise<number> {
    const list = await tx.session.findMany({ where: { userId, revokedAt: null, ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}) } });
    const at = this.clock.now();
    let n = 0;
    for (const s of list) if (await this.revokeRow(tx, s, reason, at)) n++;
    return n;
  }

  async revokeOnDevice(tx: TxClient, deviceId: string, reason: RevokeReason, exceptSessionId?: string): Promise<number> {
    const list = await tx.session.findMany({ where: { deviceId, revokedAt: null, user: { role: 'security' }, ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}) } });
    const at = this.clock.now();
    let n = 0;
    for (const s of list) if (await this.revokeRow(tx, s, reason, at)) n++;
    return n;
  }

  /** 30 s sweep: expire stale sessions, lock idle Security sessions. */
  async sweep(): Promise<{ expired: number; locked: number }> {
    const now = this.clock.now();
    const idleMs = this.config.auth.gateIdleLockMinutes * 60_000;
    const expired = await this.prisma.session.findMany({ where: { revokedAt: null, expiresAt: { lte: now } } });
    let e = 0;
    for (const s of expired) {
      if (await this.prisma.transaction((tx) => this.revokeRow(tx, s, 'expired', now))) e++;
    }
    const idle = await this.prisma.session.findMany({
      where: { revokedAt: null, lockedAt: null, user: { role: 'security' }, lastActivityAt: { lte: new Date(now.getTime() - idleMs) } },
    });
    let l = 0;
    for (const s of idle) {
      if (await this.prisma.transaction((tx) => this.lock(tx, s, 'idle', now))) l++;
    }
    return { expired: e, locked: l };
  }

  /** Housekeeping (plan B7): purge sessions that ended more than 7 days ago. */
  async purgeOld(at: Date): Promise<number> {
    const cutoff = new Date(at.getTime() - 7 * 24 * 3_600_000);
    const r = await this.prisma.session.deleteMany({ where: { OR: [{ revokedAt: { lte: cutoff } }, { expiresAt: { lte: cutoff } }] } });
    return r.count;
  }
}
