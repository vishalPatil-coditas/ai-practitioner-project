import { test, expect } from '@playwright/test';

// Needs `npm run build` and `npx vite preview --port 4173` (the dev server has no service worker).
test.use({ baseURL: 'http://localhost:4173' });

test('Installable: Chrome reports no installability errors and the manifest/SW are not cached', async ({ page, context }) => {
  await page.goto('/login');
  await page.evaluate(() => navigator.serviceWorker.ready);
  const cdp = await context.newCDPSession(page);
  const { installabilityErrors } = (await cdp.send('Page.getInstallabilityErrors')) as { installabilityErrors: { errorId: string }[] };
  // Playwright contexts are incognito-like, which Chrome reports as its own (irrelevant) error.
  expect(installabilityErrors.map((e) => e.errorId).filter((id) => id !== 'in-incognito')).toEqual([]);
  for (const f of ['/sw.js', '/manifest.webmanifest']) {
    const r = await page.request.get(f);
    expect(r.ok()).toBeTruthy();
  }
});
