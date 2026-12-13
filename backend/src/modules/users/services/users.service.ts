import { Inject, Injectable } from '@nestjs/common';
import type { Prisma, Role, User } from '@prisma/client';
import { AppError, Clock, EventBus, RequestContext, escapeLike, parseSort, versionConflict } from '../../../common';
import { classifyPrismaError, PrismaService, type TxClient, Prisma as P } from '../../../database';
import { AuditDiff, AuditService } from '../../audit';
import { AppConfigToken } from '../users.tokens';
import { toUserDto, type UserDTO } from '../dto/user.dto';
import type { CreateUserInput, ListUsersFilters, UpdateUserInput } from '../dto/user.schemas';
import { UserCredentialResetEvent, UserDeactivatedEvent, UserRoleChangedEvent } from '../events/user-events';
import { CredentialGenerator } from './credential-generator';
import { CredentialHasher } from './credential-hasher.service';
import { CredentialPolicy } from './credential-policy';
import type { AppConfig } from '../../../config/app-config';

const SORTABLE = ['username', 'displayName', 'lastLoginAt'] as const;
const isStaff = (r: Role) => r !== 'security';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly diff: AuditDiff,
    private readonly bus: EventBus,
    private readonly ctx: RequestContext,
    private readonly clock: Clock,
    private readonly hasher: CredentialHasher,
    private readonly generator: CredentialGenerator,
    private readonly policy: CredentialPolicy,
    @Inject(AppConfigToken) private readonly config: AppConfig,
  ) {}

  private dto = (u: User): UserDTO => toUserDto(u, this.clock.now());
  private actorId = (): string | undefined => {
    const a = this.ctx.current()?.actor;
    return a?.kind === 'user' ? a.id : undefined;
  };

  // ───────── reads ─────────
  async list(f: ListUsersFilters): Promise<{ items: UserDTO[]; total: number }> {
    const where: Prisma.UserWhereInput = {
      ...(f.role ? { role: f.role } : {}),
      ...(f.active !== undefined ? { active: f.active } : {}),
      ...(f.q ? { OR: [{ username: { contains: escapeLike(f.q), mode: 'insensitive' } }, { displayName: { contains: escapeLike(f.q), mode: 'insensitive' } }] } : {}),
    };
    const terms = parseSort(f.sort, SORTABLE, [{ field: 'username', dir: 'asc' }]);
    const orderBy = terms.map((t) => (t.field === 'lastLoginAt' ? { lastLoginAt: { sort: t.dir, nulls: 'last' as const } } : { [t.field]: t.dir }));
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({ where, orderBy, skip: (f.page - 1) * f.pageSize, take: f.pageSize }),
      this.prisma.user.count({ where }),
    ]);
    return { items: rows.map(this.dto), total };
  }

  async get(id: string): Promise<UserDTO> {
    const u = await this.prisma.user.findUnique({ where: { id } });
    if (!u) throw new AppError('NOT_FOUND', { message: 'User not found' });
    return this.dto(u);
  }

  findByUsername(username: string, tx?: TxClient) {
    return this.prisma.client(tx).user.findUnique({ where: { username: username.trim().toLowerCase() } });
  }

  findById(id: string, tx?: TxClient) {
    return this.prisma.client(tx).user.findUnique({ where: { id } });
  }

  // ───────── locking helpers ─────────
  /** Locks the target and every active admin in id order (one statement, so concurrent admin actions serialise). */
  private async lock(tx: TxClient, id: string): Promise<User> {
    await tx.$queryRaw(P.sql`SELECT "id" FROM "User" WHERE "id" = ${id}::uuid OR ("role" = 'admin'::"Role" AND "active") ORDER BY "id" FOR UPDATE`);
    const u = await tx.user.findUnique({ where: { id } });
    if (!u) throw new AppError('NOT_FOUND', { message: 'User not found' });
    return u;
  }

  private selfAction(): AppError {
    return new AppError('INVALID_TRANSITION', { message: 'You cannot do this to your own account', details: { reason: 'SELF_ACTION' } });
  }

  private async assertNotLastAdmin(tx: TxClient, u: User): Promise<void> {
    if (u.role !== 'admin' || !u.active) return;
    const others = await tx.user.count({ where: { role: 'admin', active: true, id: { not: u.id } } });
    if (others === 0) throw new AppError('LAST_ADMIN', { message: 'At least one active Admin must remain' });
  }

  // ───────── create ─────────
  async create(input: CreateUserInput): Promise<{ user: UserDTO; initialCredential: string }> {
    const initialCredential = this.generator.generate(input.role);
    const credentialHash = await this.hasher.hash(initialCredential);
    try {
      const user = await this.prisma.transaction(async (tx) => {
        const u = await tx.user.create({
          data: {
            username: input.username,
            displayName: input.displayName,
            role: input.role,
            credentialHash,
            mustChangeCredential: isStaff(input.role),
            createdById: this.actorId() ?? null,
          },
        });
        await this.audit.record(tx, { action: 'user.created', entityType: 'user', entityId: u.id, after: { username: u.username, role: u.role, active: true } });
        return u;
      });
      return { user: this.dto(user), initialCredential };
    } catch (e) {
      if (e instanceof AppError) throw e;
      if (classifyPrismaError(e).kind === 'unique') throw new AppError('USERNAME_TAKEN', { message: 'That username is already taken' });
      throw e;
    }
  }

  // ───────── update ─────────
  async update(id: string, input: UpdateUserInput, expectedVersion: number): Promise<UserDTO> {
    return this.prisma.transaction(async (tx) => {
      const u = await this.lock(tx, id);
      const roleChanging = input.role !== undefined && input.role !== u.role;
      if (roleChanging && isStaff(u.role) !== isStaff(input.role!)) {
        throw new AppError('VALIDATION_ERROR', { message: 'Invalid role change', details: [{ path: 'role', message: 'Cannot switch between security and staff; create a new user' }] });
      }
      if (u.version !== expectedVersion) throw versionConflict(this.dto(u));
      if (roleChanging && u.id === this.actorId()) throw this.selfAction();
      if (roleChanging) await this.assertNotLastAdmin(tx, u);

      const next = { displayName: input.displayName ?? u.displayName, role: input.role ?? u.role };
      const d = this.diff.diff('user', { displayName: u.displayName, role: u.role }, next);
      if (this.diff.isEmpty(d)) return this.dto(u);

      const updated = await tx.user.update({ where: { id }, data: { displayName: next.displayName, role: next.role, version: { increment: 1 } } });
      await this.audit.record(tx, { action: 'user.updated', entityType: 'user', entityId: id, before: d.before, after: d.after });
      if (roleChanging) this.bus.publishAfterCommit(tx, new UserRoleChangedEvent(id, u.role, next.role));
      return this.dto(updated);
    });
  }

  // ───────── deactivate / activate ─────────
  async deactivate(id: string): Promise<UserDTO> {
    return this.prisma.transaction(async (tx) => {
      const u = await this.lock(tx, id);
      if (u.id === this.actorId()) throw this.selfAction();
      if (!u.active) return this.dto(u);
      await this.assertNotLastAdmin(tx, u);
      const updated = await tx.user.update({ where: { id }, data: { active: false, deactivatedAt: this.clock.now(), version: { increment: 1 } } });
      await this.audit.record(tx, { action: 'user.deactivated', entityType: 'user', entityId: id, before: { active: true }, after: { active: false } });
      this.bus.publishAfterCommit(tx, new UserDeactivatedEvent(id));
      return this.dto(updated);
    });
  }

  async activate(id: string): Promise<UserDTO> {
    return this.prisma.transaction(async (tx) => {
      const u = await this.lock(tx, id);
      if (u.active) return this.dto(u);
      const updated = await tx.user.update({ where: { id }, data: { active: true, deactivatedAt: null, version: { increment: 1 } } });
      await this.audit.record(tx, { action: 'user.activated', entityType: 'user', entityId: id, before: { active: false }, after: { active: true } });
      return this.dto(updated);
    });
  }

  // ───────── reset / unlock ─────────
  async resetCredential(id: string): Promise<{ initialCredential: string }> {
    const target = await this.prisma.user.findUnique({ where: { id }, select: { role: true } });
    if (!target) throw new AppError('NOT_FOUND', { message: 'User not found' });
    if (id === this.actorId()) throw this.selfAction();
    const initialCredential = this.generator.generate(target.role);
    const credentialHash = await this.hasher.hash(initialCredential);
    await this.prisma.transaction(async (tx) => {
      const u = await this.lock(tx, id);
      const mustChange = isStaff(u.role);
      await tx.user.update({ where: { id }, data: { credentialHash, failedAttempts: 0, lockedUntil: null, mustChangeCredential: mustChange, version: { increment: 1 } } });
      await this.audit.record(tx, { action: 'user.credential_reset', entityType: 'user', entityId: id, meta: { mustChangeCredential: mustChange } });
      this.bus.publishAfterCommit(tx, new UserCredentialResetEvent(id));
    });
    return { initialCredential };
  }

  async unlock(id: string): Promise<UserDTO> {
    return this.prisma.transaction(async (tx) => {
      const u = await this.lock(tx, id);
      const lockedUntil = u.lockedUntil;
      const locked = lockedUntil !== null && lockedUntil > this.clock.now();
      if (!locked) return this.dto(u);
      const updated = await tx.user.update({ where: { id }, data: { failedAttempts: 0, lockedUntil: null, version: { increment: 1 } } });
      await this.audit.record(tx, { action: 'user.unlocked', entityType: 'user', entityId: id, before: { lockedUntil: lockedUntil!.toISOString(), failedAttempts: u.failedAttempts } });
      return this.dto(updated);
    });
  }

  // ───────── auth-facing (no If-Match, no version bump on counters) ─────────
  /** Atomic; a failure racing a just-set lock updates zero rows and never extends it. */
  async registerFailedLogin(tx: TxClient, id: string, at: Date): Promise<{ failedAttempts: number; lockedUntil: Date | null; locked: boolean }> {
    const max = this.config.auth.maxFailures;
    const lockUntil = new Date(at.getTime() + this.config.auth.lockMinutes * 60_000);
    const rows = await tx.$queryRaw<{ failedAttempts: number; lockedUntil: Date | null }[]>(P.sql`
      UPDATE "User" SET
        "failedAttempts" = CASE WHEN "lockedUntil" IS NOT NULL AND "lockedUntil" <= ${at} THEN 1 ELSE "failedAttempts" + 1 END,
        "lockedUntil" = CASE WHEN (CASE WHEN "lockedUntil" IS NOT NULL AND "lockedUntil" <= ${at} THEN 1 ELSE "failedAttempts" + 1 END) >= ${max}
                             THEN ${lockUntil}::timestamptz ELSE NULL END,
        "updatedAt" = ${at}
      WHERE "id" = ${id}::uuid AND ("lockedUntil" IS NULL OR "lockedUntil" <= ${at})
      RETURNING "failedAttempts", "lockedUntil"`);
    if (rows[0]) return { failedAttempts: rows[0].failedAttempts, lockedUntil: rows[0].lockedUntil, locked: rows[0].lockedUntil !== null };
    const cur = await tx.user.findUniqueOrThrow({ where: { id }, select: { failedAttempts: true, lockedUntil: true } });
    return { failedAttempts: cur.failedAttempts, lockedUntil: cur.lockedUntil, locked: cur.lockedUntil !== null };
  }

  async registerSuccessfulLogin(tx: TxClient, id: string, at: Date): Promise<void> {
    await tx.$executeRaw(P.sql`UPDATE "User" SET "failedAttempts" = 0, "lockedUntil" = NULL, "lastLoginAt" = ${at}, "updatedAt" = ${at} WHERE "id" = ${id}::uuid`);
  }

  /** Successful PIN re-entry (unlock): clears counters without touching lastLoginAt or version. */
  async resetFailures(tx: TxClient, id: string, at: Date): Promise<void> {
    await tx.$executeRaw(P.sql`UPDATE "User" SET "failedAttempts" = 0, "lockedUntil" = NULL, "updatedAt" = ${at} WHERE "id" = ${id}::uuid`);
  }

  /** Auth's change-credential; bumps version (a real change). */
  async setCredential(tx: TxClient, id: string, newCredential: string, opts: { mustChange: boolean }): Promise<void> {
    const u = await tx.user.findUniqueOrThrow({ where: { id }, select: { role: true } });
    const check = this.policy.validate(u.role, newCredential);
    if (!check.ok) throw new AppError('VALIDATION_ERROR', { message: check.message, details: [{ path: 'newSecret', message: check.message }] });
    const credentialHash = await this.hasher.hash(newCredential);
    await tx.user.update({ where: { id }, data: { credentialHash, mustChangeCredential: opts.mustChange, version: { increment: 1 } } });
  }

  // ───────── seed ─────────
  /** Idempotent: creates the first Admin only if no admin exists. */
  async ensureSeedAdmin(username: string, password: string): Promise<boolean> {
    const check = this.policy.validate('admin', password);
    if (!check.ok) throw new Error(`SEED_ADMIN_PASSWORD invalid: ${check.message}`);
    const credentialHash = await this.hasher.hash(password);
    const now = this.clock.now();
    return this.ctx.runAsSystem('seed-admin', now, () =>
      this.prisma.transaction(async (tx) => {
        await tx.$executeRaw(P.sql`SELECT pg_advisory_xact_lock(7302)`);
        if ((await tx.user.count({ where: { role: 'admin' } })) > 0) return false;
        const u = await tx.user.create({ data: { username: username.trim().toLowerCase(), displayName: 'Administrator', role: 'admin', credentialHash, mustChangeCredential: true } });
        await this.audit.record(tx, { action: 'user.created', entityType: 'user', entityId: u.id, after: { username: u.username, role: 'admin', active: true }, actor: { kind: 'system' } });
        return true;
      }),
    );
  }
}
