import { addDays, combineIst, dbDateToIso, diffMinutes, isOfficeDay, isoToDbDate, isoWeekday, istDateOf, parseInstant, startOfIstDay, toIstIso, todayIst } from './ist';
import { Clock } from './clock';
import { QaOffsetClock } from './qa-clock';

class Fixed extends Clock {
  constructor(private t: string) { super(); }
  now() { return new Date(this.t); }
}

describe('IST helpers', () => {
  it('A9 / RF2: todayIst flips at 18:30Z', () => {
    expect(todayIst(new Fixed('2026-12-12T18:29:59Z'))).toBe('2026-12-12');
    expect(todayIst(new Fixed('2026-12-12T18:30:00Z'))).toBe('2026-12-13');
  });
  it('parseInstant: offset-less is IST; explicit offsets and Z honoured; invalid throws', () => {
    expect(parseInstant('2026-12-12T10:00:00').toISOString()).toBe('2026-12-12T04:30:00.000Z');
    expect(parseInstant('2026-12-12T10:00').toISOString()).toBe('2026-12-12T04:30:00.000Z');
    expect(parseInstant('2026-12-12T10:00:00+05:30').toISOString()).toBe('2026-12-12T04:30:00.000Z');
    expect(parseInstant('2026-12-12T10:00:00+0530').toISOString()).toBe('2026-12-12T04:30:00.000Z');
    expect(parseInstant('2026-12-12T10:00:00Z').toISOString()).toBe('2026-12-12T10:00:00.000Z');
    expect(() => parseInstant('2026-02-30T10:00:00')).toThrow();
    expect(() => parseInstant('garbage')).toThrow();
    expect(() => parseInstant('2026-12-12T25:00:00')).toThrow();
  });
  it('toIstIso formats with +05:30 and drops zero milliseconds', () => {
    expect(toIstIso(new Date('2026-12-12T04:30:00Z'))).toBe('2026-12-12T10:00:00+05:30');
    expect(toIstIso(new Date('2026-12-12T04:30:00.250Z'))).toBe('2026-12-12T10:00:00.250+05:30');
    expect(toIstIso(new Date('2026-12-11T18:31:00Z'))).toBe('2026-12-12T00:01:00+05:30');
  });
  it('00:30 IST belongs to the IST date, not the UTC date', () => {
    const d = new Date('2026-12-11T19:00:00Z');
    expect(istDateOf(d)).toBe('2026-12-12');
  });
  it('startOfIstDay / combineIst', () => {
    expect(startOfIstDay('2026-12-12').toISOString()).toBe('2026-12-11T18:30:00.000Z');
    expect(combineIst('2026-12-12', '09:00').toISOString()).toBe('2026-12-12T03:30:00.000Z');
    expect(combineIst('2026-12-12', '19:30').toISOString()).toBe('2026-12-12T14:00:00.000Z');
    expect(() => combineIst('2026-12-12', '24:00')).toThrow();
  });
  it('weekdays: Mon=1, Sun=7; Sunday is not an office day with [1..6]', () => {
    expect(isoWeekday('2026-12-14')).toBe(1);
    expect(isoWeekday('2026-12-13')).toBe(7);
    expect(isOfficeDay('2026-12-13', [1, 2, 3, 4, 5, 6])).toBe(false);
    expect(isOfficeDay('2026-12-12', [1, 2, 3, 4, 5, 6])).toBe(true);
  });
  it('addDays crosses month/year boundaries; diffMinutes', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(diffMinutes(new Date('2026-12-12T10:00:00Z'), new Date('2026-12-12T10:15:59Z'))).toBe(15);
  });
  it('A9 (db): date round-trips identically under any process TZ', () => {
    expect(dbDateToIso(isoToDbDate('2026-12-12'))).toBe('2026-12-12');
    expect(isoToDbDate('2026-12-12').toISOString()).toBe('2026-12-12T00:00:00.000Z');
  });
});

describe('QaOffsetClock', () => {
  const real = (t: string) => () => new Date(t);
  it('adds a forward offset, caches for 1 s, ignores negative/invalid offsets', () => {
    let file: string | undefined = JSON.stringify({ offsetMs: 3_600_000 });
    let nowIso = '2026-12-12T10:00:00Z';
    const clock = new QaOffsetClock('f', { read: () => file }, () => new Date(nowIso));
    expect(clock.now().toISOString()).toBe('2026-12-12T11:00:00.000Z');
    file = JSON.stringify({ offsetMs: 7_200_000 });
    nowIso = '2026-12-12T10:00:00.500Z';
    expect(clock.now().toISOString()).toBe('2026-12-12T11:00:00.500Z'); // cached
    nowIso = '2026-12-12T10:00:02Z';
    expect(clock.now().toISOString()).toBe('2026-12-12T12:00:02.000Z');
    file = JSON.stringify({ offsetMs: -5000 });
    nowIso = '2026-12-12T10:00:05Z';
    expect(clock.now().toISOString()).toBe('2026-12-12T10:00:05.000Z');
    file = undefined;
    expect(new QaOffsetClock('f', { read: () => file }, real('2026-12-12T10:00:00Z')).now().toISOString()).toBe('2026-12-12T10:00:00.000Z');
  });
});
