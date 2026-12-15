import type { Config } from 'jest';

// Integration suites (real Postgres via Testcontainers). Harness arrives in B4.
const config: Config = {
  rootDir: '..',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.int-spec.ts'],
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.json' }] },
  setupFiles: ['<rootDir>/test/support/set-tz.ts'],
  globalSetup: '<rootDir>/test/support/global-setup.ts',
  globalTeardown: '<rootDir>/test/support/global-teardown.ts',
  maxWorkers: 1, // interim: suites share one database until B4 adds per-worker DBs
  testTimeout: 30_000,
  passWithNoTests: true,
  // Exit once all suites finish: a leftover handle (DB pool / socket) otherwise keeps Jest alive until CI's 6h kill.
  // globalTeardown still runs first, so the per-run database is dropped.
  forceExit: true,
};

export default config;
