import { Prisma } from '@prisma/client';

export type PrismaErrorKind = 'unique' | 'check' | 'fk' | 'notfound' | 'serialization' | 'other';
export interface ClassifiedPrismaError {
  kind: PrismaErrorKind;
  constraint?: string;
}

// Prisma reports the field list, not the index name, for violations of our partial unique indexes.
const PARTIAL_UNIQUE_BY_FIELDS: Record<string, string> = {
  'candidateId,visitDate': 'uq_visit_candidate_date',
  'visitDate,phoneE164': 'uq_visit_date_phone',
};

const KNOWN_CONSTRAINT = /(chk_[a-z_]+|uq_[a-z_]+|audit_immutable)/;

function constraintFromMessage(message: string): string | undefined {
  return KNOWN_CONSTRAINT.exec(message)?.[1];
}

/** Translate a Prisma / Postgres error into a kind services can map to AppErrors. */
export function classifyPrismaError(e: unknown): ClassifiedPrismaError {
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    const meta = (e.meta ?? {}) as { target?: unknown; constraint?: unknown; code?: unknown; message?: unknown };
    switch (e.code) {
      case 'P2002': {
        const target = meta.target;
        const constraint = Array.isArray(target)
          ? (PARTIAL_UNIQUE_BY_FIELDS[target.join(',')] ?? target.join('_'))
          : typeof target === 'string' ? target : constraintFromMessage(e.message);
        return { kind: 'unique', constraint };
      }
      case 'P2003':
        return { kind: 'fk', constraint: typeof meta.constraint === 'string' ? meta.constraint : undefined };
      case 'P2025':
        return { kind: 'notfound' };
      case 'P2034':
        return { kind: 'serialization' };
      case 'P2010': {
        const dbCode = typeof meta.code === 'string' ? meta.code : '';
        const msg = typeof meta.message === 'string' ? meta.message : e.message;
        return fromSqlState(dbCode, msg);
      }
      default:
        return fromSqlState('', e.message);
    }
  }
  if (e instanceof Prisma.PrismaClientUnknownRequestError || e instanceof Error) {
    return fromSqlState('', e.message);
  }
  return { kind: 'other' };
}

function fromSqlState(sqlState: string, message: string): ClassifiedPrismaError {
  const constraint = constraintFromMessage(message);
  if (message.includes('audit_immutable')) return { kind: 'check', constraint: 'audit_immutable' };
  if (sqlState === '23505' || /duplicate key value violates unique constraint \\?"([^"\\]+)/.test(message)) {
    const m = /unique constraint \\?"([^"\\]+)/.exec(message);
    return { kind: 'unique', constraint: m?.[1] ?? constraint };
  }
  if (sqlState === '23514' || /violates check constraint \\?"([^"\\]+)/.test(message)) {
    const m = /check constraint \\?"([^"\\]+)/.exec(message);
    return { kind: 'check', constraint: m?.[1] ?? constraint };
  }
  if (sqlState === '23503') return { kind: 'fk' };
  if (sqlState === '40001' || sqlState === '40P01' || /could not serialize access|deadlock detected/.test(message)) {
    return { kind: 'serialization' };
  }
  return { kind: 'other' };
}
