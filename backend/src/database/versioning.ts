/** Optimistic-locking helpers (O22). `version` increments on every real write. */
export const bumpVersion = { version: { increment: 1 } } as const;

/** WHERE fragment for conditional updates: always matches id, and version when the caller supplied one. */
export function versionedWhere(id: string, expected?: number): { id: string; version?: number } {
  return expected === undefined ? { id } : { id, version: expected };
}
