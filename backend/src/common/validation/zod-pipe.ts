import { PipeTransform } from '@nestjs/common';
import type { ZodIssue, ZodTypeAny, z } from 'zod';
import { AppError } from '../errors/app-error';

const MAX_ISSUES = 50;

/** Messages never include the offending input value: only our own refinement messages pass through. */
function safeMessage(i: ZodIssue): string {
  switch (i.code) {
    case 'custom': return i.message;
    case 'invalid_type': return i.received === 'undefined' ? 'is required' : 'has the wrong type';
    case 'unrecognized_keys': return 'is not an allowed property';
    case 'invalid_enum_value':
    case 'invalid_literal':
    case 'invalid_union':
    case 'invalid_union_discriminator': return 'is not an allowed value';
    case 'too_small': return i.type === 'string' ? 'is too short' : i.type === 'array' ? 'has too few items' : 'is too small';
    case 'too_big': return i.type === 'string' ? 'is too long' : i.type === 'array' ? 'has too many items' : 'is too large';
    case 'invalid_string': return typeof i.validation === 'string' ? `must be a valid ${i.validation}` : 'has an invalid format';
    default: return 'is invalid';
  }
}

export function zodIssuesToDetails(issues: ZodIssue[]): { path: string; message: string }[] {
  const out: { path: string; message: string }[] = [];
  for (const i of issues) {
    if (i.code === 'unrecognized_keys') {
      for (const k of i.keys) out.push({ path: [...i.path, k].join('.'), message: safeMessage(i) });
    } else {
      out.push({ path: i.path.join('.'), message: safeMessage(i) });
    }
    if (out.length >= MAX_ISSUES) break;
  }
  return out.slice(0, MAX_ISSUES);
}

/**
 * Body: unknown keys → 422 (use strictObject); a missing/empty body parses as {}.
 * Query: use non-strict schemas so unknown params are ignored. Usage: @Body(zodPipe(schema)).
 */
export class ZodPipe<S extends ZodTypeAny> implements PipeTransform<unknown, z.output<S>> {
  constructor(private readonly schema: S) {}
  transform(value: unknown): z.output<S> {
    const r = this.schema.safeParse(value === undefined || value === null || value === '' ? {} : value);
    if (!r.success) throw new AppError('VALIDATION_ERROR', { message: 'Validation failed', details: zodIssuesToDetails(r.error.issues) });
    return r.data;
  }
}
export const zodPipe = <S extends ZodTypeAny>(schema: S) => new ZodPipe(schema);
