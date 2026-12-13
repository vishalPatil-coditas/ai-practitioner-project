import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT_ENUMS } from '../../test/fixtures/enums';

const schema = readFileSync(join(__dirname, 'schema.prisma'), 'utf8');

function parseEnums(src: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const m of src.matchAll(/^enum (\w+) \{([^}]*)\}/gm)) {
    out[m[1]!] = m[2]!.split('\n').map((l) => l.trim()).filter(Boolean);
  }
  return out;
}

describe('schema.prisma', () => {
  it('has exactly the 16 root enums with identical members (decision 17)', () => {
    expect(parseEnums(schema)).toEqual(ROOT_ENUMS);
    expect(Object.keys(ROOT_ENUMS)).toHaveLength(16);
  });

  it('declares 16 models', () => {
    expect([...schema.matchAll(/^model \w+ \{/gm)]).toHaveLength(16);
  });

  it('every uuid primary key uses the DB default gen_random_uuid() [A14]', () => {
    const uuidIds = [...schema.matchAll(/^\s+id\s+String\s+@id[^\n]*/gm)].map((m) => m[0]);
    expect(uuidIds.length).toBeGreaterThan(0);
    for (const line of uuidIds) expect(line).toContain('@default(dbgenerated("gen_random_uuid()")) @db.Uuid');
    expect(schema).not.toContain('@default(uuid())');
  });

  it('declares VisitEvent(recordedAt) index and Visit.phoneE164', () => {
    expect(schema).toMatch(/@@index\(\[recordedAt\]\)/);
    expect(schema).toMatch(/phoneE164\s+String\?\s+@db\.VarChar\(16\)/);
  });
});
