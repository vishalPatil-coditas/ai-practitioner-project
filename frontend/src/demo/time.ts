const TZ = 'Asia/Kolkata';
const hm = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const long = new Intl.DateTimeFormat('en-IN', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

export const istHM = (ms: number): string => hm.format(ms);
export const istDate = (ms: number): string => ymd.format(ms);
export const istLong = (ms: number): string => long.format(ms);

/** Epoch ms of an IST date + HH:mm. IST is a fixed +05:30. */
export function slotMs(date: string, slot: string): number {
  return Date.parse(`${date}T${slot}:00+05:30`);
}

export function minutesBetween(a: number, b: number): number {
  return Math.max(0, Math.floor((b - a) / 60_000));
}

export function fmtDuration(mins: number): string {
  if (mins < 60) return `${mins}m`;
  return `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, '0')}m`;
}
