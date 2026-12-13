import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const SRC = join(__dirname, '..', '..');
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));

/** A15 / root rule 4: only modules/audit (and the baseline seed) may write AuditLog. */
describe('AuditLog has a single writer', () => {
  const offenders = walk(SRC)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'))
    .map((f) => relative(SRC, f).split(sep).join('/'))
    .filter((f) => !f.startsWith('modules/audit/') && !f.startsWith('database/seeds/'))
    .filter((f) => /INSERT\s+INTO\s+"AuditLog"|\.auditLog\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\b/i.test(readFileSync(join(SRC, f), 'utf8')));
  it('no other file inserts, updates or deletes AuditLog', () => expect(offenders).toEqual([]));
});
