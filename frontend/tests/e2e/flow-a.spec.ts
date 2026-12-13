import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { seed, type Seed } from './helpers/api';

let s: Seed;
test.beforeAll(async () => { s = await seed(); });

async function guardLogin(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(s.security.username);
  await page.getByLabel('Password or PIN').fill(s.security.pin);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/gate/);
}

test('Flow A: arrive, admit with pass, exit (pass returned)', async ({ page }) => {
  await guardLogin(page);
  await page.getByLabel('Search name or phone').fill(s.candidate.name);
  await page.getByRole('listbox').getByText(s.candidate.name).first().click();

  const tapAt = Date.now();
  await page.getByRole('button', { name: 'Mark arrived' }).click();
  await expect(page.getByRole('button', { name: 'Admit: choose pass' })).toBeVisible();
  expect(Date.now() - tapAt).toBeLessThan(1000 + 500); // tap→confirmed ≤1.0 s (+ CI jitter)

  await s.markReady();
  await expect(page.getByRole('button', { name: 'Admit: choose pass' })).toBeEnabled();
  await page.getByRole('button', { name: 'Admit: choose pass' }).click();
  await page.getByRole('button', { name: /^Admit with pass #\d+/ }).click();
  await expect(page.getByText(/Inside with pass/)).toBeVisible();

  await page.getByRole('button', { name: 'Exit', exact: true }).click();
  await page.getByRole('button', { name: 'Pass returned' }).click();
  await expect(page.getByText(/Inside with pass/)).toBeHidden();
});

test('Gate: wrong PIN keeps the lock', async ({ page }) => {
  await guardLogin(page);
  await page.getByRole('button', { name: 'Lock', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Gate locked' })).toBeVisible();
  for (const d of '000000') await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.getByRole('dialog', { name: 'Gate locked' })).toBeVisible();
});

test('Unknown QR is rejected', async ({ page }) => {
  await guardLogin(page);
  await page.getByRole('button', { name: 'Scan QR' }).click();
  await page.getByLabel('QR code text').fill('IVM1.not-a-real-token');
  await page.getByRole('button', { name: 'Look up' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
});

test('axe: no serious/critical issues on login and gate', async ({ page }) => {
  await page.goto('/login');
  let r = await new AxeBuilder({ page }).analyze();
  expect(r.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([]);
  await guardLogin(page);
  r = await new AxeBuilder({ page }).analyze();
  expect(r.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([]);
});

test('Offline: banner appears within 2 s', async ({ page, context }) => {
  await guardLogin(page);
  await expect(page.getByRole('button', { name: 'Scan QR' })).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByRole('alert').filter({ hasText: 'You are offline' })).toBeVisible({ timeout: 2000 });
  await context.setOffline(false);
});
