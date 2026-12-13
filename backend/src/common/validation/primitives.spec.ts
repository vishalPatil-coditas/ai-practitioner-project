import { Email, EnumList, FeedOffsetQuery, IsoDate, IstDateTime, OffsetQuery, Phone, TrimmedString, Uuid, strictObject } from './primitives';

describe('validation primitives', () => {
  it('Phone (PD-R9): normalises Indian mobiles to E.164, rejects the rest', () => {
    for (const ok of ['9876543210', '+919876543210', '0091 98765 43210', '098765-43210', '+91 98765 43210']) {
      expect(Phone.parse(ok)).toBe('+919876543210');
    }
    for (const bad of ['5876543210', '98765', '+14155550123', '98765432100', 'abc']) expect(Phone.safeParse(bad).success).toBe(false);
  });
  it('Email trims, lowercases, validates', () => {
    expect(Email.parse('  A@B.Com ')).toBe('a@b.com');
    expect(Email.safeParse('nope').success).toBe(false);
  });
  it('IsoDate rejects impossible dates', () => {
    expect(IsoDate.safeParse('2026-12-12').success).toBe(true);
    expect(IsoDate.safeParse('2026-02-30').success).toBe(false);
    expect(IsoDate.safeParse('12/12/2026').success).toBe(false);
  });
  it('IstDateTime: offset-less is IST', () => {
    expect(IstDateTime.parse('2026-12-12T10:00:00').toISOString()).toBe('2026-12-12T04:30:00.000Z');
    expect(IstDateTime.safeParse('xx').success).toBe(false);
  });
  it('TrimmedString: whitespace-only fails min', () => {
    expect(TrimmedString(5, { min: 1 }).safeParse('   ').success).toBe(false);
    expect(TrimmedString(5).parse('  ab ')).toBe('ab');
    expect(TrimmedString(2).safeParse('abc').success).toBe(false);
  });
  it('Uuid / EnumList', () => {
    expect(Uuid.safeParse('not-a-uuid').success).toBe(false);
    expect(EnumList(['a', 'b']).parse('a, b')).toEqual(['a', 'b']);
    expect(EnumList(['a', 'b']).safeParse('a,c').success).toBe(false);
  });
  it('strictObject rejects unknown keys without echoing values [A8]', () => {
    const r = strictObject({ a: Uuid }).safeParse({ a: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', extra: 'SECRET' });
    expect(r.success).toBe(false);
    expect(JSON.stringify(r)).not.toContain('SECRET');
  });
  it('OffsetQuery (PD-R4): defaults 25/100, feed 50/200, rejects < 1 and non-numeric', () => {
    expect(OffsetQuery.parse({})).toEqual({ page: 1, pageSize: 25 });
    expect(FeedOffsetQuery.parse({})).toEqual({ page: 1, pageSize: 50 });
    expect(OffsetQuery.safeParse({ pageSize: '101' }).success).toBe(false);
    expect(FeedOffsetQuery.safeParse({ pageSize: '200' }).success).toBe(true);
    expect(OffsetQuery.safeParse({ page: '0' }).success).toBe(false);
    expect(OffsetQuery.safeParse({ page: 'x' }).success).toBe(false);
  });
});
