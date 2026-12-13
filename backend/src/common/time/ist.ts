// IST has no DST: all helpers are fixed +05:30 arithmetic, independent of the process TZ.
import type { Clock } from './clock';

const IST_OFFSET_MIN = 330;
const IST_OFFSET_MS = IST_OFFSET_MIN * 60_000;
const MS_PER_DAY = 86_400_000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export type IsoDateString = string; // YYYY-MM-DD, IST calendar date


function assertIsoDate(s: string): [number, number, number] {
  const m = DATE_RE.exec(s);
  if (!m) throw new Error('invalid date');
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) throw new Error('invalid date');
  return [y, mo, d];
}

export const isValidIsoDate = (s: string): boolean => {
  try {
    assertIsoDate(s);
    return true;
  } catch {
    return false;
  }
};

/** IST calendar date of an instant. */
export function istDateOf(d: Date): IsoDateString {
  return new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export const todayIst = (clock: Clock): IsoDateString => istDateOf(clock.now());

/** `date`T00:00+05:30 as an instant. */
export function startOfIstDay(date: IsoDateString): Date {
  const [y, mo, d] = assertIsoDate(date);
  return new Date(Date.UTC(y, mo - 1, d) - IST_OFFSET_MS);
}

/** 2026-12-12T10:00:00+05:30 (milliseconds dropped when 0). */
export function toIstIso(d: Date): string {
  if (Number.isNaN(d.getTime())) throw new Error('invalid date');
  const s = new Date(d.getTime() + IST_OFFSET_MS).toISOString(); // YYYY-MM-DDTHH:mm:ss.sssZ
  const ms = s.slice(19, 23); // .sss
  return `${s.slice(0, 19)}${ms === '.000' ? '' : ms}+05:30`;
}

const ISO_RE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d{1,3})?)?(Z|[+-]\d{2}:?\d{2})?$/;

/** ISO-8601; offset-less input is IST. Invalid input throws. */
export function parseInstant(s: string): Date {
  const m = ISO_RE.exec(s.trim());
  if (!m) throw new Error('invalid instant');
  const [, date, hh, mm, ss = '00', frac = '', zone] = m;
  assertIsoDate(date!);
  if (Number(hh) > 23 || Number(mm) > 59 || Number(ss) > 59) throw new Error('invalid instant');
  const offset = !zone ? '+05:30' : zone === 'Z' ? 'Z' : zone.includes(':') ? zone : `${zone.slice(0, 3)}:${zone.slice(3)}`;
  const t = new Date(`${date}T${hh}:${mm}:${ss}${frac}${offset}`);
  if (Number.isNaN(t.getTime())) throw new Error('invalid instant');
  return t;
}

/** Office open/close/EOD instants: combineIst('2026-12-12', '09:00'). */
export function combineIst(date: IsoDateString, hhmm: string): Date {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!m) throw new Error('invalid time');
  return new Date(startOfIstDay(date).getTime() + (Number(m[1]) * 60 + Number(m[2])) * 60_000);
}

/** ISO weekday: Mon=1 … Sun=7. */
export function isoWeekday(date: IsoDateString): number {
  const [y, mo, d] = assertIsoDate(date);
  const dow = new Date(Date.UTC(y, mo - 1, d)).getUTCDay(); // 0=Sun
  return dow === 0 ? 7 : dow;
}

export const isOfficeDay = (date: IsoDateString, officeDays: readonly number[]): boolean => officeDays.includes(isoWeekday(date));

export function addDays(date: IsoDateString, n: number): IsoDateString {
  const [y, mo, d] = assertIsoDate(date);
  return new Date(Date.UTC(y, mo - 1, d) + n * MS_PER_DAY).toISOString().slice(0, 10);
}

export const diffMinutes = (a: Date, b: Date): number => Math.floor((b.getTime() - a.getTime()) / 60_000);

/** `@db.Date` value (Date at UTC midnight) → YYYY-MM-DD. Never uses local-time getters. */
export const dbDateToIso = (d: Date): IsoDateString => d.toISOString().slice(0, 10);

/** YYYY-MM-DD → `@db.Date` value (Date at UTC midnight). Never `new Date(y, m, d)`. */
export function isoToDbDate(s: IsoDateString): Date {
  const [y, mo, d] = assertIsoDate(s);
  return new Date(Date.UTC(y, mo - 1, d));
}


/** Whole seconds since the epoch: stable part of alert dedupe keys. */
export const epochSeconds = (d: Date): number => Math.floor(d.getTime() / 1000);
