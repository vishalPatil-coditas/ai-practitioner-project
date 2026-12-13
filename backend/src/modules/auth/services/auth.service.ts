import { Inject, Injectable } from '@nestjs/common';
import type { Session, User } from '@prisma/client';
import { AppError, Clock, RequestContext } from '../../../common';
import type { AppConfig } from '../../../config/app-config';
import { PrismaService, type TxClient } from '../../../database';
import { AuditService } from '../../audit';
import { CredentialHasher, UsersService } from '../../users';
import type { ChangeCredentialInput, LoginInput } from '../dto/auth.schemas';
import { SessionService } from './session.service';
import { UnknownUserThrottle } from './unknown-user-throttle';

export interface MeDto {
  user: { id: string; username: string; displayName: string; role: User['role']; mustChangeCredential: boolean };
  session: { expiresAt: Date; locked?: boolean; idleLockMinutes: number | null };
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly hasher: CredentialHasher,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly ctx: RequestContext,
    private readonly unknown: UnknownUserThrottle,
    @Inject('APP_CONFIG') private readonly config: AppConfig,
  ) {}

  private max = () => this.config.auth.maxFailures;

  private locked(lockedUntil: Date): AppError {
    const retry = Math.max(1, Math.ceil((lockedUntil.getTime() - this.clock.now().getTime()) / 1000));
    return new AppError('ACCOUNT_LOCKED', { message: 'Account is locked. Try again later.', details: { lockedUntil, retryAfterSeconds: retry } });
  }

  private invalid(attemptsRemaining: number): AppError {
    return new AppError('INVALID_CREDENTIALS', { message: 'Invalid username or secret', details: { attemptsRemaining } });
  }

  toMe(user: User, session: Pick<Session, 'expiresAt' | 'lockedAt'>, includeLocked: boolean): MeDto {
    return {
      user: { id: user.id, username: user.username, displayName: user.displayName, role: user.role, mustChangeCredential: user.role === 'security' ? false : user.mustChangeCredential },
      session: { expiresAt: session.expiresAt, ...(includeLocked ? { locked: session.lockedAt !== null } : {}), idleLockMinutes: this.sessions.idleLockMinutes(user.role) },
    };
  }

  /** Writes login_failed (attempts 1–4) or locked_out (the 5th) with the system actor; entityId = user id or null. */
  private async auditFailure(tx: TxClient, userId: string | null, attempts: number): Promise<void> {
    const lockedOut = attempts >= this.max();
    await this.audit.record(tx, {
      action: lockedOut ? 'auth.locked_out' : 'auth.login_failed',
      entityType: 'user',
      entityId: userId,
      meta: { attempts },
      actor: { kind: 'system' },
    });
  }

  async login(input: LoginInput, presentedSessionId?: string): Promise<{ me: MeDto; token: string; expiresAt: Date }> {
    const username = input.username;
    const user = await this.users.findByUsername(username);

    if (!user) {
      const until = this.unknown.lockedUntil(username);
      if (until) throw this.locked(until);
      await this.hasher.dummyVerify(input.secret);
      const f = this.unknown.fail(username);
      await this.prisma.transaction((tx) => this.auditFailure(tx, null, f.count));
      throw this.invalid(Math.max(0, this.max() - f.count));
    }

    const now = this.clock.now();
    if (user.lockedUntil && user.lockedUntil > now) throw this.locked(user.lockedUntil);

    const ok = await this.hasher.verify(user.credentialHash, input.secret);
    if (!ok) {
      const r = await this.prisma.transaction(async (tx) => {
        const res = await this.users.registerFailedLogin(tx, user.id, this.clock.now());
        await this.auditFailure(tx, user.id, res.failedAttempts);
        return res;
      });
      throw this.invalid(Math.max(0, this.max() - r.failedAttempts));
    }

    if (!user.active) throw new AppError('ACCOUNT_DEACTIVATED', { message: 'This account is deactivated' });
    const cur = this.ctx.current();
    if (user.role === 'security' && !cur?.deviceId) throw new AppError('DEVICE_ID_REQUIRED', { message: 'X-Device-Id header is required' });

    const rehash = this.hasher.needsRehash(user.credentialHash) ? await this.hasher.hash(input.secret) : undefined;
    const out = await this.prisma.transaction(async (tx) => {
      await this.users.registerSuccessfulLogin(tx, user.id, now);
      if (rehash) await tx.$executeRaw`UPDATE "User" SET "credentialHash" = ${rehash} WHERE "id" = ${user.id}::uuid`;
      const created = await this.sessions.create(tx, {
        user,
        deviceId: user.role === 'security' ? cur?.deviceId : (cur?.deviceId ?? null),
        userAgent: cur?.userAgent,
        ip: cur?.ip,
        presentedSessionId,
      });
      this.ctx.setActor({ kind: 'user', id: user.id, role: user.role, sessionId: created.session.id });
      await this.audit.record(tx, { action: 'auth.login_succeeded', entityType: 'session', entityId: created.session.id });
      return created;
    });
    return { me: this.toMe({ ...user, lastLoginAt: now }, out.session, false), token: out.token, expiresAt: out.session.expiresAt };
  }

  async logout(session: Session): Promise<void> {
    await this.prisma.transaction((tx) => this.sessions.logout(tx, session));
  }

  async lock(session: Session): Promise<boolean> {
    return this.prisma.transaction((tx) => this.sessions.lock(tx, session, 'manual', this.clock.now()));
  }

  /** Counted wrong-credential path shared by unlock and change-credential. */
  private async failOnce(user: User): Promise<never> {
    const r = await this.prisma.transaction(async (tx) => {
      const res = await this.users.registerFailedLogin(tx, user.id, this.clock.now());
      await this.auditFailure(tx, user.id, res.failedAttempts);
      return res;
    });
    throw this.invalid(Math.max(0, this.max() - r.failedAttempts));
  }

  async unlock(session: Session, user: User, secret: string): Promise<void> {
    const now = this.clock.now();
    const fresh = (await this.users.findById(user.id)) ?? user;
    if (fresh.lockedUntil && fresh.lockedUntil > now) throw this.locked(fresh.lockedUntil);
    if (!(await this.hasher.verify(fresh.credentialHash, secret))) await this.failOnce(fresh);
    await this.prisma.transaction(async (tx) => {
      await this.users.resetFailures(tx, fresh.id, now);
      await this.sessions.unlock(tx, session, now);
    });
  }

  async changeCredential(session: Session, user: User, input: ChangeCredentialInput): Promise<void> {
    if (user.role === 'security') throw new AppError('FORBIDDEN', { message: 'Forbidden' });
    const now = this.clock.now();
    const fresh = (await this.users.findById(user.id)) ?? user;
    if (fresh.lockedUntil && fresh.lockedUntil > now) throw this.locked(fresh.lockedUntil);
    if (!(await this.hasher.verify(fresh.credentialHash, input.currentSecret))) await this.failOnce(fresh);
    if (input.newSecret === input.currentSecret) {
      throw new AppError('VALIDATION_ERROR', { message: 'New secret must differ', details: [{ path: 'newSecret', message: 'must differ from the current secret' }] });
    }
    await this.prisma.transaction(async (tx) => {
      await this.users.setCredential(tx, fresh.id, input.newSecret, { mustChange: false });
      await this.users.resetFailures(tx, fresh.id, now);
      await this.sessions.revokeAllForUser(tx, fresh.id, 'credential_changed', session.id);
      await this.audit.record(tx, { action: 'auth.credential_changed', entityType: 'user', entityId: fresh.id });
    });
  }
}
