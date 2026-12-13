import { Injectable } from '@nestjs/common';
import type { AuditEntityType } from '../audit-actions';
import { AUDIT_TEXT_ONLY_FIELDS, AUDIT_VALUE_FIELDS } from '../audit-field-allowlist';

export interface DiffResult {
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  changedFields: string[];
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Only changed allow-listed keys appear; text-only fields appear by name in changedFields. Empty ⇒ caller skips the write (R5). */
@Injectable()
export class AuditDiff {
  diff(entityType: AuditEntityType, before: Record<string, unknown> | null | undefined, after: Record<string, unknown> | null | undefined): DiffResult {
    const b = before ?? {};
    const a = after ?? {};
    const valueFields = AUDIT_VALUE_FIELDS[entityType];
    const textFields = AUDIT_TEXT_ONLY_FIELDS[entityType] ?? [];
    const out: DiffResult = { before: {}, after: {}, changedFields: [] };
    for (const k of valueFields) {
      if ((k in b || k in a) && !same(b[k], a[k])) {
        out.before[k] = b[k] ?? null;
        out.after[k] = a[k] ?? null;
        out.changedFields.push(k);
      }
    }
    for (const k of textFields) {
      if ((k in b || k in a) && !same(b[k], a[k])) out.changedFields.push(k);
    }
    return out;
  }

  isEmpty(d: DiffResult): boolean {
    return d.changedFields.length === 0;
  }
}
