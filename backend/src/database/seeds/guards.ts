import { BaselineSeedError } from './baseline';

type Env = Record<string, string | undefined>;

/** Dev fixtures refuse to run in production (seeds spec rule 3). */
export function assertDevFixturesAllowed(env: Env): void {
  if (env.NODE_ENV === 'production') throw new BaselineSeedError('db:seed:dev refuses to run when NODE_ENV=production');
}

/** --reset truncates application tables: only development/test. */
export function assertResetAllowed(env: Env): void {
  if (env.NODE_ENV !== 'development' && env.NODE_ENV !== 'test') {
    throw new BaselineSeedError('--reset is allowed only when NODE_ENV is development or test');
  }
}
