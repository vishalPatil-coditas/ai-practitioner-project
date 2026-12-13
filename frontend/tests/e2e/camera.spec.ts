import { test, expect } from '@playwright/test';
import { seed, type Seed } from './helpers/api';

// Chrome's fake camera shows a test pattern (no QR), so we only prove the camera path starts and stays quiet.
test.use({ launchOptions: { channel: 'chrome', args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }, permissions: ['camera'] });

let s: Seed;
test.beforeAll(async () => { s = await seed(); });

test('Camera scan sheet starts the camera or falls back to typed input without errors', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Username').fill(s.security.username);
  await page.getByLabel('Password or PIN').fill(s.security.pin);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: 'Scan QR' }).click();
  await expect(page.getByLabel('QR code text')).toBeVisible();
  const supported = await page.evaluate(() => 'BarcodeDetector' in window);
  if (supported) {
    await expect(page.getByLabel('Camera view')).toBeVisible();
    await page.waitForTimeout(1000);
  }
  await expect(page.getByRole('alert')).toHaveCount(0);
});
