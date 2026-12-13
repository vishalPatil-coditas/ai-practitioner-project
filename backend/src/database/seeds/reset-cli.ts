import { execSync } from 'node:child_process';

// db:reset: dev/test only (migrations spec A8). Refuses in production before touching the DB.
try {
  if (process.env.NODE_ENV === 'production') throw new Error('db:reset refuses to run when NODE_ENV=production');
  execSync('npx prisma migrate reset --force --skip-seed', { stdio: 'inherit' });
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
