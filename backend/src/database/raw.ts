// Raw SQL rules: only Prisma.sql tagged templates (parameterised); camelCase columns are always double-quoted;
// never CURRENT_DATE / now()::date (time comes from Clock as a bound parameter).
import { Prisma } from '@prisma/client';

export const sql = Prisma.sql;
export const join = Prisma.join;
export const empty = Prisma.empty;
export { Prisma };
