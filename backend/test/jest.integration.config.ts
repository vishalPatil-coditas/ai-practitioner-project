import type { Config } from 'jest';

// Integration suites (real Postgres via Testcontainers). Harness arrives in B4.
const config: Config = {
  rootDir: '..',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.int-spec.ts'],
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.json' }] },
  setupFiles: ['<rootDir>/test/support/set-tz.ts'],
  testTimeout: 30_000,
  passWithNoTests: true,
};

export default config;
