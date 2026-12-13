#!/usr/bin/env node
// C3: schema.prisma vs migrations. Needs SHADOW_DATABASE_URL (an empty, creatable database).
const { execSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const shadow = process.env.SHADOW_DATABASE_URL;
if (!shadow) { console.error('SHADOW_DATABASE_URL is required'); process.exit(2); }
const root = path.join(__dirname, '../..');
const allow = fs.readFileSync(path.join(root, 'src/database/migrations/drift-allowlist.txt'), 'utf8')
  .split('\n').filter((l) => l.trim() && !l.startsWith('#')).map((l) => l.split(/\s+/)[1]);

const out = execSync(
  `npx prisma migrate diff --from-migrations src/database/migrations --to-schema-datamodel src/database/schema.prisma --shadow-database-url "${shadow}" --script`,
  { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
);
// split into "-- Heading" blocks and drop blocks that only touch allow-listed objects
const blocks = out.split(/\n(?=-- )/).filter((b) => /[A-Z]{4,}/.test(b.replace(/^-- .*$/m, '')));
const remaining = blocks.filter((b) => !allow.some((name) => b.includes(`"${name}"`)) && !/^-- This is an empty migration/.test(b.trim()));
if (remaining.length) { console.error('Schema drift (not allow-listed):\n' + remaining.join('\n')); process.exit(1); }
console.log('no schema drift');
