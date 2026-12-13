#!/usr/bin/env node
// C5: header/lint for migrations. Usage: node scripts/db/migration-lint.js [migrationsDir]
const fs = require('node:fs');
const path = require('node:path');

const dir = process.argv[2] ?? path.join(__dirname, '../../src/database/migrations');
const rules = JSON.parse(fs.readFileSync(path.join(dir, '.migration-rules.json'), 'utf8'));
const errors = [];

for (const name of fs.readdirSync(dir).sort()) {
  const file = path.join(dir, name, 'migration.sql');
  if (!fs.existsSync(file)) continue;
  const sql = fs.readFileSync(file, 'utf8');
  const lines = sql.split('\n');
  const code = lines.filter((l) => !l.trim().startsWith('--')).join('\n');

  const handWritten = rules.handWrittenPatterns.some((p) => new RegExp(p, 'i').test(code));
  if (handWritten && !sql.includes(rules.headerMarker)) errors.push(`${name}: hand-written object without "${rules.headerMarker}" header`);

  const destructive = rules.destructivePatterns.some((p) => new RegExp(p, 'i').test(code));
  if (destructive && !sql.includes(rules.destructiveMarker)) errors.push(`${name}: destructive SQL without "${rules.destructiveMarker}"`);

  if (rules.concurrentlyMustBeAlone && /CONCURRENTLY/i.test(code)) {
    const stmts = code.split(';').map((s) => s.trim()).filter(Boolean);
    if (stmts.length > 1) errors.push(`${name}: CREATE INDEX CONCURRENTLY must be the only statement`);
  }
  // hand-written files must quote camelCase identifiers (a bare camelCase word inside DDL folds to lowercase)
  if (sql.includes(rules.headerMarker)) {
    const stripped = code.replace(/"[^"]*"/g, '""').replace(/'[^']*'/g, "''").replace(/\$\$[\s\S]*?\$\$/g, '');
    const bare = stripped.match(/\b[a-z]+[A-Z][A-Za-z]*\b/g);
    if (bare) errors.push(`${name}: unquoted camelCase identifier(s): ${[...new Set(bare)].join(', ')}`);
  }
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log('migration lint ok');
