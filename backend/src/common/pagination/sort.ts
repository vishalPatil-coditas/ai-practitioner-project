import { AppError } from '../errors/app-error';

export interface SortTerm {
  field: string;
  dir: 'asc' | 'desc';
}

/** `field` asc / `-field` desc, comma list. Unknown field ⇒ 422. `id` is appended as the stable tiebreaker. */
export function parseSort(raw: string | undefined, allow: readonly string[], fallback: SortTerm[]): SortTerm[] {
  const terms: SortTerm[] = raw
    ? raw.split(',').map((s) => s.trim()).filter(Boolean).map((s) => ({ field: s.replace(/^-/, ''), dir: s.startsWith('-') ? ('desc' as const) : ('asc' as const) }))
    : [...fallback];
  for (const t of terms) {
    if (!allow.includes(t.field)) throw new AppError('VALIDATION_ERROR', { message: 'Unknown sort field', details: [{ path: 'sort', message: 'is not an allowed sort field' }] });
  }
  if (!terms.some((t) => t.field === 'id')) terms.push({ field: 'id', dir: terms[terms.length - 1]?.dir ?? 'asc' });
  return terms;
}

/** Prisma orderBy with NULLs last in both directions. */
export const toPrismaOrderBy = (terms: SortTerm[]) =>
  terms.map((t) => ({ [t.field]: t.field === 'id' ? t.dir : { sort: t.dir, nulls: 'last' as const } }));
