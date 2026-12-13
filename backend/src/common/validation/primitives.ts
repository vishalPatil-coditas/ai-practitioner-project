import { z } from 'zod';
import { isValidIsoDate, parseInstant } from '../time/ist';

export const strictObject = <T extends z.ZodRawShape>(shape: T) => z.object(shape).strict();

export const Uuid = z.string().uuid();

export const IsoDate = z.string().refine(isValidIsoDate, 'must be a real calendar date (YYYY-MM-DD)');

/** ISO-8601; offset-less input is IST; output is a Date. */
export const IstDateTime = z.string().transform((s, ctx) => {
  try {
    return parseInstant(s);
  } catch {
    ctx.addIssue({ code: 'custom', message: 'must be an ISO-8601 date-time' });
    return z.NEVER;
  }
});

export const Email = z.string().trim().toLowerCase().max(254).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'must be an e-mail address');

/** PD-R9 (MVP, India only) → E.164 `+91XXXXXXXXXX`. */
export const Phone = z.string().transform((raw, ctx) => {
  const s = raw.replace(/[\s-]/g, '');
  const m = /^(?:\+91|0091|0)?([6-9]\d{9})$/.exec(s);
  if (!m) {
    ctx.addIssue({ code: 'custom', message: 'must be a valid Indian mobile number' });
    return z.NEVER;
  }
  return `+91${m[1]}`;
});

export const TrimmedString = (max: number, opts: { min?: number } = {}) =>
  z.string().trim().min(opts.min ?? 0).max(max);

export const BoolQuery = z.enum(['true', 'false']).transform((v) => v === 'true');

/** Comma list → array, validated against an enum. */
export const EnumList = <T extends [string, ...string[]]>(values: T) =>
  z.string().transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean)).pipe(z.array(z.enum(values)));

const posInt = z.string().regex(/^\d+$/, 'must be a positive integer').transform(Number);

/** PD-R4: page ≥ 1, pageSize default 25 (max 100); feed preset 50 (max 200). */
export const offsetQuery = (preset: { default: number; max: number } = { default: 25, max: 100 }) =>
  z.object({
    page: posInt.refine((n) => n >= 1, 'must be >= 1').default('1' as never),
    pageSize: posInt.refine((n) => n >= 1 && n <= preset.max, `must be between 1 and ${preset.max}`).default(String(preset.default) as never),
  });
export const OffsetQuery = offsetQuery();
export const FeedOffsetQuery = offsetQuery({ default: 50, max: 200 });
