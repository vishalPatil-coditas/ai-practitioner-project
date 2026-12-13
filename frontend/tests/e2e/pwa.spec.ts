import { test, expect } from '@playwright/test';
import fs from 'node:fs';

// Reads the production build (run `npm run build` first); the dev server does not emit the manifest.
test('PWA: built manifest is installable and the precache has no /api URLs', () => {
  const m = JSON.parse(fs.readFileSync('dist/manifest.webmanifest', 'utf8'));
  expect(m.display).toBe('standalone');
  expect(m.theme_color).toBe('#12263F');
  expect(m.icons.map((i: { sizes: string }) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
  const sw = fs.readFileSync('dist/sw.js', 'utf8');
  expect(sw).not.toMatch(/precacheAndRoute\([^)]*\/api\//);
  expect(sw).toMatch(/denylist|NavigationRoute/);
});
