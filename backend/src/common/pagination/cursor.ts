import { createHash } from 'node:crypto';
import { AppError } from '../errors/app-error';
import { canonicalJson } from '../http/serialize';

const hashFilters = (filters: unknown): string => createHash('sha1').update(canonicalJson(filters)).digest('hex').slice(0, 12);

/** base64url(JSON) of the sort key plus a hash of the active filters. */
export function encodeCursor(key: Record<string, unknown>, filters: unknown): string {
  return Buffer.from(JSON.stringify({ ...key, f: hashFilters(filters) })).toString('base64url');
}

/** Malformed, or reused with different filters ⇒ 422 INVALID_CURSOR. */
export function decodeCursor<T extends Record<string, unknown>>(raw: string, filters: unknown): T {
  try {
    const { f, ...key } = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as { f?: string } & Record<string, unknown>;
    if (f === hashFilters(filters)) return key as T;
  } catch {
    // fall through
  }
  throw new AppError('INVALID_CURSOR', { message: 'Invalid cursor' });
}

/** Fetch limit+1 rows; nextCursor only when more rows actually exist. */
export function sliceCursorPage<T>(rows: T[], limit: number, keyOf: (row: T) => Record<string, unknown>, filters: unknown): { items: T[]; nextCursor: string | null } {
  if (rows.length <= limit) return { items: rows, nextCursor: null };
  const items = rows.slice(0, limit);
  return { items, nextCursor: encodeCursor(keyOf(items[items.length - 1]!), filters) };
}
