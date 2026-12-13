# `src/assets/` — alert sound, logo, icon sources

Conforms to `frontend/SPEC.md`. Bundled (hashed, precached) static assets imported from code; un-hashed files for the manifest live in `public/`.

## Purpose
Hold the small binary/vector assets the app imports: the in-app alert sound (D17/D27), the logo, and the master icon sources from which `public/` PWA icons are generated.

## Requirements traced
D17 (sound), D27 (sound plays once), F-T7, PW1/PW2 (precache), N8 (no third-party hosting), SP4 (CSP `media-src 'self'`).

## Planned files
```
assets/sounds/alert.mp3         ≤ 40 kB, 1.0–1.5 s, mono 44.1 kHz, peak −3 dBFS, no leading silence
assets/logo.svg                 full logo (header, login)
assets/logo-mark.svg            square mark (favicon + icon source, safe-zone for maskable)
assets/icons/                   app-specific SVG only if lucide-react lacks one (e.g. pass-card.svg); otherwise empty
```
Icon library: **lucide-react** (shadcn default) — no local icon files for standard glyphs.

## Contracts / interfaces
- `import alertUrl from '@/assets/sounds/alert.mp3?url'` consumed only by `hooks/useAlertSound`.
- `import Logo from '@/assets/logo.svg?react'` (via `vite-plugin-svgr`) or `?url` for `<img>`; `LogoMark` source for `pwa-assets.config.ts` (`@vite-pwa/assets-generator`) producing `public/pwa-192x192.png`, `public/pwa-512x512.png`, `public/maskable-icon-512x512.png`, `public/apple-touch-icon-180x180.png`, `public/favicon.ico`.
- Sound spec: a short, non-startling two-tone chime distinct from OS notification sounds; same file for all severities (severity is conveyed visually).

## Rules
1. Sound file ≤ 50 kB and ≤ 2 s; test asserts size and that the build includes it in the precache manifest (PW2).
2. Only `useAlertSound` imports the sound; it is loaded lazily on first `alert.created` or first user gesture, not at boot.
3. All assets are license-clear (own/Creative Commons CC0/MIT); provenance and license of the sound are recorded here when added (**currently: to be sourced — placeholder file allowed in dev, blocked in CI release build**).
4. SVGs are optimised (SVGO), have `viewBox`, no embedded raster or external references, no scripts; logos carry `<title>` for accessibility when rendered as images (`alt` text "IVM").
5. `logo-mark.svg` keeps the symbol inside the central 80 % (maskable safe zone).
6. No asset > 100 kB is allowed in `assets/` without a spec note (bundle budget, A3).
7. No remote asset URLs anywhere in `src/` (CSP, offline).

## Dependencies
Vite asset pipeline, `vite-plugin-svgr` (optional), `@vite-pwa/assets-generator` (dev), SVGO.

## Edge cases
- Autoplay blocked: handled by `useAlertSound` (gesture unlock); asset itself unaffected.
- Safari/iOS tablets without mp3 issues: mp3 is universally supported by Chrome/Edge targets; no `.ogg` needed.
- Muted device: visual badge/toast still present (AC4).
- Corrupt/missing sound in a build: `useAlertSound` fails silently; a build check verifies the file exists.

## Acceptance criteria
1. **Given** a production build, **then** `alert.mp3` appears in the Workbox precache manifest and is ≤ 50 kB.
2. **Given** an `alert.created` event after a user gesture, **then** the audio element plays the imported URL exactly once.
3. **Given** `npm run icons`, **then** the four PNG icons and `favicon.ico` are regenerated from `logo-mark.svg` into `public/`.
4. **Given** a grep for `http://` or `https://` in `src/assets/**`, **then** no matches.

## Out of scope
Brand design work, illustration, email assets (backend), per-severity sounds, vibration/haptics.

## Contract gaps
None.
