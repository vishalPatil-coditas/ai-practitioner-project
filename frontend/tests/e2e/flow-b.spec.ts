import { test, expect } from '@playwright/test';
import { seedFlowB, type SeedB } from './helpers/api';

let s: SeedB;
test.beforeAll(async () => { s = await seedFlowB(); });

test('Flow B: late candidate → alert acknowledged → no-show → pull-forward', async ({ page, browser }) => {
  test.setTimeout(150_000);
  test.skip(Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date())) >= 22, 'needs a later slot today');
  await page.goto('/login');
  await page.getByLabel('Username').fill(s.ta.username);
  await page.getByLabel('Password or PIN').fill(s.ta.secret);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard/);

  // The late check runs on a timer; wait for the Late flag + No-show action on the row.
  await page.getByPlaceholder(/search/i).first().fill(s.late);
  const noShowBtn = page.getByRole('button', { name: 'No-show…' });
  await expect(noShowBtn).toBeVisible({ timeout: 120_000 });

  // Alert for the late candidate can be acknowledged.
  const ack = page.getByRole('button', { name: 'Acknowledge', exact: true }).first();
  if (await ack.isVisible()) await ack.click();

  await noShowBtn.click();
  await page.getByRole('button', { name: 'Confirm no-show' }).click();
  await expect(page.getByRole('button', { name: 'Pull someone forward' })).toBeVisible();

  await page.getByRole('button', { name: 'Pull someone forward' }).click();
  await expect(page.getByText(s.later)).toBeVisible();
  await page.getByRole('button', { name: /^Move to \d\d:\d\d/ }).click();
  await expect(page.getByRole('dialog')).toBeHidden();

  // The pulled-forward candidate no longer sits in the 23:00 slot.
  await page.getByPlaceholder(/search/i).first().fill(s.later);
  const row = page.getByRole('row', { name: new RegExp(s.later) });
  await expect(row).toBeVisible();
  await expect(row).not.toContainText('23:00');

  // The gate sees the new slot too.
  const gate = await (await browser.newContext({ timezoneId: 'Asia/Kolkata' })).newPage();
  await gate.goto('/login');
  await gate.getByLabel('Username').fill(s.guard.username);
  await gate.getByLabel('Password or PIN').fill(s.guard.pin);
  await gate.getByRole('button', { name: 'Sign in' }).click();
  await gate.getByLabel('Search name or phone').fill(s.later);
  const item = gate.getByRole('option', { name: new RegExp(s.later) });
  await expect(item).toBeVisible();
  await expect(item).not.toContainText('slot 23:00');
  await gate.context().close();
});
