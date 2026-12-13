import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test('axe: no serious/critical issues on staff routes', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Username').fill(process.env.E2E_ADMIN_USER ?? 'root');
  await page.getByLabel('Password or PIN').fill(process.env.E2E_ADMIN_SECRET ?? 'another long password 99');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  for (const route of ['/dashboard', '/schedule', '/reports', '/admin']) {
    await page.goto(route);
    await page.getByRole('heading').first().waitFor();
    const r = await new AxeBuilder({ page }).analyze();
    const bad = r.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? '')).map((v) => `${route}: ${v.id} (${v.nodes.length})`);
    expect(bad).toEqual([]);
  }
});

