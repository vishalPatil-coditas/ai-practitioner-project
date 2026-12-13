import { addDays, fmtSeconds, istDate, istHM, liveSeconds, slotMs } from './time';
import { normalisePhone } from './phone';

describe('time utils (IST)', () => {
  it('formats in Asia/Kolkata regardless of the machine zone', () => {
    expect(istHM('2026-12-12T04:30:00Z')).toBe('10:00');
    expect(istDate('2026-12-12T19:00:00Z')).toBe('2026-12-13');
    expect(slotMs('2026-12-12', '10:00')).toBe(Date.parse('2026-12-12T04:30:00Z'));
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
  it('durations: nearest minute, <1m, hours, never seconds', () => {
    expect(fmtSeconds(20)).toBe('<1m');
    expect(fmtSeconds(0)).toBe('0m');
    expect(fmtSeconds(36 * 60 + 20)).toBe('36m');
    expect(fmtSeconds(72 * 60)).toBe('1h 12m');
  });
  it('live durations run from asOf only while running', () => {
    const asOf = '2026-12-12T04:30:00Z';
    expect(liveSeconds(60, asOf, Date.parse(asOf) + 90_000, true)).toBe(150);
    expect(liveSeconds(60, asOf, Date.parse(asOf) + 90_000, false)).toBe(60);
  });
  it('India-only phone numbers normalise to E.164', () => {
    expect(normalisePhone('098765 43210')).toBe('+919876543210');
    expect(normalisePhone('+91-98765-43210')).toBe('+919876543210');
    for (const bad of ['12345', '5876543210', '+14155550123', 'abc']) expect(normalisePhone(bad)).toBeNull();
  });
});
