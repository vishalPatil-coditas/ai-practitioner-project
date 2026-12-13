# `src/styles/` — Tailwind, design tokens, status colours, gate sizes

Conforms to `frontend/SPEC.md`. `tailwind.config.ts` lives at `frontend/` root and reads tokens defined here.

## Purpose
One place for visual tokens: shadcn semantic variables, visit-status/flag/severity colours, spacing for the gate's large touch targets, and global base styles. Keeps components free of raw colours/sizes.

## Requirements traced
N12 (large touch targets), N9 (tablet + desktop), §4.1 statuses, §7.1/§7.2 screens, F-T7 (alert severity), AC1–AC5, FD-8.

## Planned files
```
styles/globals.css      @tailwind layers, base resets, focus ring, reduced-motion, font stack, imports tokens/gate
styles/tokens.css       :root CSS variables: shadcn semantic set + status/flag/severity/connection tokens
styles/gate.css         .gate-ui scope overrides (font size, touch sizes, density)
(frontend/tailwind.config.ts, postcss.config.js — config files, documented here)
```

## Contracts / interfaces

**Tailwind config (`tailwind.config.ts`):** `content: ['./index.html','./src/**/*.{ts,tsx}']`; `darkMode: 'class'` (unused in MVP); theme extends: `colors` mapped to CSS variables (`background, foreground, card, popover, primary, secondary, muted, accent, destructive, border, input, ring` per shadcn, plus `status.*`, `flag.*`, `severity.*`, `conn.*` each with `DEFAULT` and `fg`); `fontFamily.sans = system-ui stack` (`ui-sans-serif, system-ui, "Segoe UI", Roboto, "Noto Sans", sans-serif`); `spacing`/`minHeight`/`minWidth`: `touch` = `var(--touch-min)` (3rem), `touch-lg` = `var(--touch-primary)` (4rem), `touch-xl` = `6rem`, `row` = `var(--row-min)`; `borderRadius` from `--radius`; plugin `tailwindcss-animate`. Container: none (full-bleed layouts).

**Status colour mapping (tokens in `tokens.css`; bg / fg pairs, all ≥4.5:1; icon + label always accompany, AC2):**

| Token | Used for | Hue (default) |
|---|---|---|
| `status.scheduled` | `scheduled` | slate |
| `status.waiting` | `arrived_waiting` | sky/blue |
| `status.inside` | `inside` | indigo |
| `status.stepped_out` | `stepped_out` | violet |
| `status.exited` | `exited` | teal-grey |
| `status.no_show` | `no_show` | red |
| `status.cancelled` | `cancelled` | grey (strikethrough label) |
| `status.rescheduled` | `rescheduled` | grey-blue |
| `flag.late` | Late chip, late row accent | amber |
| `flag.ready` | Ready to admit chip | green |
| `flag.back_entered` | Back-entered chip | stone |
| `flag.invite_problem` | invite failed/bounced chip | orange |
| `severity.info` / `warning` / `critical` | alert toast/badge (`info`=blue, `warning`=amber, `critical`=red) | |
| `conn.live` / `reconnecting` / `offline` | `LiveIndicator`, banners (green / amber / red) | |
| `pass.free` / `in_use` / `blocked` | pass grid buttons (green / neutral / red-striped) | |

**Gate sizes (`.gate-ui`, set on `<html>` by `GateLayout`):**
`--touch-min: 3rem (48px)`, `--touch-primary: 4rem (64px)`, `--row-min: 4.5rem (72px)`, root `font-size: 18px`, `--gap-touch: 0.5rem`, pass-picker key `3.5rem (56px)`, scan button min `6rem × 100%` (96 px tall). Staff defaults: `--touch-min: 2.25rem (36px)`, `--row-min: 2.5rem`, root 16 px.

## Rules
1. No raw hex/rgb/Tailwind palette class (e.g. `bg-red-500`) in components outside `styles/`; components use semantic tokens (`bg-status-no_show`), enforced by an ESLint `no-restricted-syntax` pattern on class strings in `components/` and `features/`.
2. Every `status.*`/`flag.*`/`severity.*`/`conn.*` bg+fg pair passes a unit test computing WCAG contrast ≥ 4.5:1; focus ring (`ring`) ≥ 3:1 against adjacent colours.
3. Under `.gate-ui`, computed `min-height` of `button`, `[role=button]`, `a`, `input`, `select`, `[role=tab]` is ≥ 48 px and primary buttons (`data-primary`) ≥ 64 px; asserted in a Playwright layout test on the gate tablet viewport.
4. Interactive elements at the gate are separated by ≥ 8 px; the pass-picker grid uses `gap-2` minimum.
5. `prefers-reduced-motion: reduce` disables transitions/animations (including bell pulse) globally.
6. `:focus-visible` shows a 2 px ring in all themes; `outline: none` is never applied without a replacement.
7. `touch-action: manipulation` on `.gate-ui button, .gate-ui [role=button]` (no 300 ms delay/double-tap zoom); text selection is not disabled globally.
8. Fonts: system stack only — no external font requests (offline-safe, CSP `font-src 'self'`).
9. Print styles: `@media print` hides nav/banners and expands tables for the EOD report page.

## Dependencies
`tailwindcss`, `postcss`, `autoprefixer`, `tailwindcss-animate`, shadcn base tokens; consumed by `components/`, `app/layouts`.

## Edge cases
- High-contrast / forced-colors mode: status chips keep icon + text and a 1 px border so they remain distinguishable.
- Very small phones (≤360 px) at the gate: layout stacks; targets never shrink below 48 px.
- Orientation change: gate layout uses flex/grid only (no fixed heights); lists scroll, header stays.
- Browser zoom 200 %: no horizontal scroll on staff pages except wide tables (scroll container with visible focus).
- Dark mode OS preference is ignored in MVP (`color-scheme: light`).

## Acceptance criteria
1. **Given** the gate tablet viewport (1280×800), **when** `GatePage` renders, **then** all buttons measure ≥48×48 px and Scan/Admit ≥64 px tall.
2. **Given** each status token pair, **then** the contrast test returns ≥ 4.5:1.
3. **Given** `prefers-reduced-motion`, **then** no CSS animation runs (computed `animation-name: none` on the bell).
4. **Given** a built CSS bundle, **then** it contains no external `@import url(http…)` or font URLs.
5. **Given** a component containing `bg-red-500`, **then** lint fails.

## Out of scope
Branding/illustration, dark theme, per-component styling (components own variants via `cva`), email styling (backend).

## Contract gaps
None.
