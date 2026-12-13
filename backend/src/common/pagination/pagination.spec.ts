import { AppError } from '../errors/app-error';
import { decodeCursor, encodeCursor, sliceCursorPage } from './cursor';
import { parseSort, toPrismaOrderBy } from './sort';

describe('cursor (PD-R4)', () => {
  const filters = { action: 'x', from: '2026-12-01' };
  it('round-trips the key and rejects malformed or filter-mismatched cursors with INVALID_CURSOR', () => {
    const c = encodeCursor({ at: 'a', id: 5 }, filters);
    expect(decodeCursor(c, filters)).toEqual({ at: 'a', id: 5 });
    expect(decodeCursor(c, { from: '2026-12-01', action: 'x' })).toEqual({ at: 'a', id: 5 }); // key order irrelevant
    for (const bad of [() => decodeCursor(c, { ...filters, action: 'y' }), () => decodeCursor('###', filters), () => decodeCursor(Buffer.from('[]').toString('base64url'), filters)]) {
      expect(bad).toThrow(AppError);
      try { bad(); } catch (e) { expect((e as AppError).code).toBe('INVALID_CURSOR'); }
    }
  });
  it('nextCursor only when more rows exist (limit+1 fetch)', () => {
    const rows = [1, 2, 3];
    expect(sliceCursorPage(rows, 3, (r) => ({ id: r }), filters)).toEqual({ items: [1, 2, 3], nextCursor: null });
    const page = sliceCursorPage([1, 2, 3, 4], 3, (r) => ({ id: r }), filters);
    expect(page.items).toEqual([1, 2, 3]);
    expect(decodeCursor(page.nextCursor!, filters)).toEqual({ id: 3 });
  });
});

describe('parseSort', () => {
  const allow = ['slotStart', 'status', 'id'];
  it('field asc, -field desc, id tiebreaker appended, defaults applied', () => {
    expect(parseSort('-slotStart,status', allow, [])).toEqual([
      { field: 'slotStart', dir: 'desc' }, { field: 'status', dir: 'asc' }, { field: 'id', dir: 'asc' },
    ]);
    expect(parseSort(undefined, allow, [{ field: 'slotStart', dir: 'desc' }]).at(-1)).toEqual({ field: 'id', dir: 'desc' });
  });
  it('unknown field → VALIDATION_ERROR', () => {
    expect(() => parseSort('nope', allow, [])).toThrow(AppError);
  });
  it('orderBy puts NULLs last in both directions', () => {
    expect(toPrismaOrderBy(parseSort('-slotStart', allow, []))).toEqual([{ slotStart: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }]);
  });
});
