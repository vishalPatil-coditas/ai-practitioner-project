import { config as loadDotenv } from 'dotenv';

/** Non-production only; never overrides real env vars. Call before loadConfig(). */
export function loadEnvFile(env: Record<string, string | undefined> = process.env): void {
  process.env.TZ ||= 'Asia/Kolkata';
  if (env.NODE_ENV === 'production') return;
  loadDotenv({ path: env.NODE_ENV === 'test' ? '.env.test' : '.env', override: false, quiet: true });
}
