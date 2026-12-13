const TZ = 'Asia/Kolkata';
const hm = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const long = new Intl.DateTimeFormat('en-IN', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

export const istHM = (v: string | number | Date): string => hm.format(new Date(v));
export const istDate = (v: string | number | Date): string => ymd.format(new Date(v));
export const istLong = (v: string | number | Date): string => long.format(new Date(v));

/** Epoch ms of an IST date + HH:mm (IST is a fixed +05:30). */
export const slotMs = (date: string, slot: string): number => Date.parse(`${date}T${slot}:00+05:30`);

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** R10: nearest minute, `<1m`, `36m`, `1h 12m`; never seconds. */
export function fmtSeconds(sec: number): string {
  const m = Math.round(sec / 60);
  if (sec > 0 && m < 1) return '<1m';
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

/** Live duration: the DTO value at `asOf` plus the local time since. */
export function liveSeconds(baseSeconds: number, asOf: string, now: number, running: boolean): number {
  return baseSeconds + (running ? Math.max(0, Math.floor((now - Date.parse(asOf)) / 1000)) : 0);
}
