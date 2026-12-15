import type { Config } from 'jest';

// End-to-end suites: the full AppModule over HTTP (and Socket.IO) against a per-run database.
const config: Config = {
  rootDir: '..',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.e2e-spec.ts'],
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.json' }] },
  setupFiles: ['<rootDir>/test/support/set-tz.ts'],
  globalSetup: '<rootDir>/test/support/global-setup.ts',
  globalTeardown: '<rootDir>/test/support/global-teardown.ts',
  maxWorkers: 1,
  testTimeout: 60_000,
  passWithNoTests: true,
  // Exit once all suites finish: a leftover handle (DB pool / socket) otherwise keeps Jest alive until CI's 6h kill.
  // globalTeardown still runs first, so the per-run database is dropped.
  forceExit: true,
};

export default config;
