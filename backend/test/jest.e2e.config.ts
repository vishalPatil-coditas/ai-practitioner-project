import type { Config } from 'jest';

// End-to-end suites (full AppModule over HTTP + Socket.IO). Harness arrives in B4.
const config: Config = {
  rootDir: '..',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.e2e-spec.ts'],
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.json' }] },
  setupFiles: ['<rootDir>/test/support/set-tz.ts'],
  testTimeout: 60_000,
  passWithNoTests: true,
};

export default config;
