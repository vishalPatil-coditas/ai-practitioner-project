import { defineConfig } from '@playwright/test';

// Uses the locally installed Chrome (no browser download). Needs the backend on :3000 and Vite on :5173.
export default defineConfig({
  testDir: 'tests/e2e',
  workers: 1,
  timeout: 60_000,
  use: { baseURL: 'http://localhost:5173', timezoneId: 'Asia/Kolkata', channel: 'chrome', headless: true },
});
