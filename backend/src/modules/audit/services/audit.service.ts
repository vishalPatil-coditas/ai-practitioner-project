import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AppConfig } from '../../../config/app-config';
import { Clock, RequestContext } from '../../../common';
import { Prisma, type TxClient } from '../../../database';
import { AUDIT_ENTITY_TYPES, isAuditAction, type AuditAction, type AuditEntityType } from '../audit-actions';
import { AUDIT_META_KEYS, AUDIT_TEXT_ONLY_FIELDS, AUDIT_VALUE_FIELDS, isDeniedKey } from '../audit-field-allowlist';
import { maskPii } from '../audit-mask';

export type AuditActorInput =
  | { kind: 'system'; deviceId?: string }
  /** Only the manual `retention.run` exception (requestId must start with `job:`). */
  | { kind: 'user'; id: string };

export interface AuditEntry {
  action: AuditAction;
  entityType: AuditEntityType;
  entityId?: string | number | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  reason?: string | null;
  meta?: Record<string, unknown> | null;
  actor?: AuditActorInput;
  /** Job handlers: `job:<name>:<jobId>` (≤ 40 chars). Defaults to the context request id. */
  requestId?: string;
}

const MAX_JSON_BYTES = 8 * 1024;
const REDACTED = '[redacted]';
/** Whole-value ISO dates/timestamps and UUIDs are structured data, not free text: never masked. */
const STRUCTURED = /^(\d{4}-\d{2}-\d{2}([T ][\d:.]+(Z|[+-]\d{2}:\d{2})?)?|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(
    private readonly ctx: RequestContext,
    private readonly clock: Clock,
    @Inject('APP_CONFIG') private readonly config: AppConfig,
  ) {}

  /** Same-transaction, append-only write. Never swallows errors (rule 1). */
  async record(tx: TxClient, entry: AuditEntry): Promise<void> {
    if (!tx || typeof (tx as { $executeRaw?: unknown }).$executeRaw !== 'function') throw new TypeError('AuditService.record requires a transaction client');
    if (!isAuditAction(entry.action)) throw new Error(`Unknown or non-auditable action "${String(entry.action)}"`);
    if (!(AUDIT_ENTITY_TYPES as readonly string[]).includes(entry.entityType)) throw new Error(`Invalid audit entityType "${String(entry.entityType)}"`);

    const who = await this.resolveActor(tx, entry);
    const changed = new Set<string>();
    const before = this.sanitise(entry.entityType, entry.before, changed);
    const after = this.sanitise(entry.entityType, entry.after, changed);
    const meta = this.sanitiseMeta(entry.action, entry.meta, changed);
    const metaObj: Record<string, unknown> = { ...(meta ?? {}) };
    if (changed.size > 0) metaObj.changedFields = [...changed].sort();
    const metaOut = Object.keys(metaObj).length > 0 ? metaObj : null;

    const reasonRaw = entry.reason?.trim();
    const reason = reasonRaw ? maskPii(reasonRaw).slice(0, 500) : null;
    const entityId = entry.entityId === undefined || entry.entityId === null ? null : String(entry.entityId).slice(0, 64);

    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "AuditLog" ("at", "actorKind", "actorId", "actorRole", "deviceId", "ip", "requestId", "action", "entityType", "entityId", "before", "after", "reason", "meta")
      VALUES (${this.clock.now()}, ${who.kind}::"ActorKind", ${who.id}::uuid, ${who.role}::"Role", ${who.deviceId}, ${who.ip}, ${who.requestId},
        ${entry.action}, ${entry.entityType}, ${entityId},
        ${this.json(this.cap(before, changed))}::jsonb, ${this.json(this.cap(after, changed))}::jsonb, ${reason}, ${this.json(metaOut)}::jsonb)`);
  }

  private json(v: unknown): string | null {
    return v === null || v === undefined ? null : JSON.stringify(v);
  }

  private cap(v: Record<string, unknown> | null, changed: Set<string>): Record<string, unknown> | null {
    if (!v) return null;
    if (Buffer.byteLength(JSON.stringify(v)) <= MAX_JSON_BYTES) return v;
    return { truncated: true, changedFields: [...new Set([...Object.keys(v), ...changed])] };
  }

  private async resolveActor(tx: TxClient, entry: AuditEntry) {
    const c = this.ctx.current();
    const requestId = (entry.requestId ?? c?.requestId ?? null)?.slice(0, 40) ?? null;
    const a = entry.actor;
    if (a?.kind === 'user') {
      if (!requestId?.startsWith('job:')) throw new Error('A user actor override is allowed only from job handlers (requestId job:*)');
      const u = await tx.user.findUnique({ where: { id: a.id }, select: { role: true } });
      if (!u) throw new Error(`Unknown audit actor user ${a.id}`);
      return { kind: 'user' as const, id: a.id, role: u.role, deviceId: null, ip: null, requestId };
    }
    if (a?.kind === 'system') {
      return { kind: 'system' as const, id: null, role: null, deviceId: a.deviceId ?? c?.deviceId ?? null, ip: c?.ip ?? null, requestId };
    }
    const actor = c?.actor;
    if (!actor) throw new Error('AuditService.record: no request actor and no system actor given');
    if (actor.kind === 'system') return { kind: 'system' as const, id: null, role: null, deviceId: null, ip: null, requestId };
    return { kind: 'user' as const, id: actor.id ?? null, role: actor.role ?? null, deviceId: c?.deviceId ?? null, ip: c?.ip ?? null, requestId };
  }

  private violation(msg: string): void {
    if (this.config.isProd) this.logger.warn(msg);
    else throw new Error(msg);
  }

  /** Rules 7–9: allow-listed values only; text-only names go to changedFields; deny-listed keys throw (dev/test) or are stripped (prod). */
  private sanitise(entityType: AuditEntityType, obj: Record<string, unknown> | null | undefined, changed: Set<string>): Record<string, unknown> | null {
    if (!obj) return null;
    const values = AUDIT_VALUE_FIELDS[entityType];
    const textOnly = AUDIT_TEXT_ONLY_FIELDS[entityType] ?? [];
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (values.includes(k)) {
        out[k] = this.maskDeep(v);
      } else if (textOnly.includes(k)) {
        changed.add(k);
      } else if (isDeniedKey(k)) {
        this.violation(`Audit payload contains deny-listed key "${k}" (entity ${entityType})`);
      } else {
        out[k] = REDACTED;
        changed.add(k);
      }
    }
    return out;
  }

  private maskDeep(v: unknown): unknown {
    if (typeof v === 'string') return STRUCTURED.test(v) ? v : maskPii(v);
    if (Array.isArray(v)) return v.map((x) => this.maskDeep(x));
    if (v instanceof Date) return v.toISOString();
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, this.maskDeep(x)]));
    return v;
  }

  private sanitiseMeta(action: AuditAction, meta: Record<string, unknown> | null | undefined, changed: Set<string>): Record<string, unknown> | null {
    if (!meta) return null;
    const allowed = new Set([...(AUDIT_META_KEYS[action] ?? []), 'changedFields']);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(meta)) {
      if (!allowed.has(k)) {
        this.violation(`Audit meta key "${k}" is not allowed for ${action}`);
        continue;
      }
      if (k === 'changedFields' && Array.isArray(v)) v.forEach((f) => changed.add(String(f)));
      else out[k] = this.maskDeep(v);
    }
    return Object.keys(out).length > 0 ? out : null;
  }
}
