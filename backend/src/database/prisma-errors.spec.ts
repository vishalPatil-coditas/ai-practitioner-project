import { Prisma } from '@prisma/client';
import { classifyPrismaError } from './prisma-errors';

const known = (code: string, meta?: Record<string, unknown>, message = 'x') =>
  new Prisma.PrismaClientKnownRequestError(message, { code, clientVersion: 'test', meta });

describe('classifyPrismaError', () => {
  it('P2002 → unique with constraint from meta.target [A11]', () => {
    expect(classifyPrismaError(known('P2002', { target: 'uq_visit_candidate_date' }))).toEqual({ kind: 'unique', constraint: 'uq_visit_candidate_date' });
    expect(classifyPrismaError(known('P2002', { target: ['email'] }))).toEqual({ kind: 'unique', constraint: 'email' });
  });
  it('P2002 on partial unique indexes maps field tuples to constraint names', () => {
    expect(classifyPrismaError(known('P2002', { target: ['candidateId', 'visitDate'] }))).toEqual({ kind: 'unique', constraint: 'uq_visit_candidate_date' });
    expect(classifyPrismaError(known('P2002', { target: ['visitDate', 'phoneE164'] }))).toEqual({ kind: 'unique', constraint: 'uq_visit_date_phone' });
  });
  it('raw unique violation message → unique + constraint (uq_visit_date_phone)', () => {
    const e = new Error('duplicate key value violates unique constraint "uq_visit_date_phone"');
    expect(classifyPrismaError(e)).toEqual({ kind: 'unique', constraint: 'uq_visit_date_phone' });
  });
  it('23514 / check message → check with constraint name', () => {
    expect(classifyPrismaError(known('P2010', { code: '23514', message: 'violates check constraint "chk_visit_inside"' }))).toEqual({ kind: 'check', constraint: 'chk_visit_inside' });
  });
  it('audit_immutable trigger → check', () => {
    expect(classifyPrismaError(new Error('audit_immutable: AuditLog is append-only'))).toEqual({ kind: 'check', constraint: 'audit_immutable' });
  });
  it('maps fk, notfound, serialization', () => {
    expect(classifyPrismaError(known('P2003')).kind).toBe('fk');
    expect(classifyPrismaError(known('P2025')).kind).toBe('notfound');
    expect(classifyPrismaError(known('P2034')).kind).toBe('serialization');
    expect(classifyPrismaError(known('P2010', { code: '40P01', message: 'deadlock detected' })).kind).toBe('serialization');
  });
  it('anything else → other', () => {
    expect(classifyPrismaError('boom')).toEqual({ kind: 'other' });
    expect(classifyPrismaError(new Error('nope'))).toEqual({ kind: 'other' });
  });
});
