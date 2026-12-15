# IVM Frontend — Design System

**Status:** v1.0 · **Date:** 2026-12-13 · **Visual source of truth:** [layout.html](layout.html) (open it in a browser; the top bar switches screens)
**Builds on:** [SPEC.md](SPEC.md) (§3 stack, §5.5 routes, §6.7 a11y, §12 gate), [src/styles/SPEC.md](src/styles/SPEC.md) (token names), [src/components/SPEC.md](src/components/SPEC.md) (component contracts), `requirement.md` §4.1 and §7 (statuses, screens), `plan.md` tasks F1–F10.

This file says **how everything looks and behaves**. `layout.html` shows it. If the two disagree, fix whichever is wrong and keep them identical. The `:root` block in `layout.html` is the token set and is copied unchanged into `src/styles/tokens.css` in task F1.

---

## 1. Principles

1. **Colour means something.** Chrome (header, buttons, cards) is neutral navy and grey. Colour appears only for visit status, flags, alert severity, connection state and pass state. If something is coloured, it carries information.
2. **Never colour alone.** Every status, flag and state has an icon *and* a text label (AC2). A user who cannot see colour loses nothing.
3. **One pattern per job.** One status badge, one flag chip, one pass counter, one table, one dialog pair. Screens are assembled from the shared kit; a screen never restyles a component.
4. **Two audiences, two densities.** Staff (desktop, TA/Admin) get a compact, scannable layout. The gate (tablet, Security) gets the same visual language at larger scale: one decision per screen, big targets, no hover.
5. **The server is the authority.** The UI shows what the server allows (`actions`, `admitBlockedReason`) and the reason when something is blocked. It never guesses a status.
6. **Calm under load.** Live updates change numbers and rows in place; nothing jumps, nothing animates for more than 200 ms, and sound plays once per alert.
7. **Plain language.** Short, concrete, no jargon, no blame ("Waiting for TA to mark Ready", not "Admit failed: NOT_READY_TO_ADMIT").

## 2. Foundations

All tokens are CSS variables on `:root`; Tailwind maps to them (§11). Light theme only (FD-8). System fonts only: no web-font or CDN requests.

### 2.1 Semantic colours (shadcn set)

| Token | Hex | Use | Contrast |
|---|---|---|---|
| `background` / `foreground` | `#F6F7F9` / `#0F172A` | Page, body text | 16.7 |
| `card` / `card-foreground` | `#FFFFFF` / `#0F172A` | Cards, tables, sheets | 17.9 |
| `primary` / `primary-foreground` | `#12263F` / `#FFFFFF` | Primary buttons, active nav, selected tab, Scan | 15.3 |
| `secondary` / `secondary-foreground` | `#EDF0F4` / `#1E293B` | Quiet buttons, skeletons | 12.8 |
| `muted-foreground` | `#4B5768` | Secondary text on card | 7.3 |
| `accent` / `accent-foreground` | `#E3EAF3` / `#12263F` | Hover and focus-within surfaces | 12.6 |
| `destructive` / `-foreground` | `#B42318` / `#FFFFFF` | Destructive buttons, field errors | 6.6 |
| `border` | `#DDE2E9` | Dividers, card outlines (decorative) | n/a |
| `input` | `#738094` | Control borders (must be ≥ 3:1) | 4.0 |
| `ring` | `#1D4ED8` | Focus ring, 2 px, offset 2 px | 6.7 |
| `radius` | `8px` | Base radius | |

`border` is decorative only. Anything the user must *find* (input, checkbox, tab underline) uses `input` or `primary`.

### 2.2 Visit status (pill, icon + label)

Enum value → token → label → icon (lucide). Background and text colours are a fixed pair; all pairs ≥ 4.5:1 (computed live in the Foundations screen).

| Enum | Token | Label | Icon | bg | text |
|---|---|---|---|---|---|
| `scheduled` | `status.scheduled` | Scheduled | calendar | `#EAEEF3` | `#334155` |
| `arrived_waiting` | `status.waiting` | Waiting outside | hourglass | `#DCF0FB` | `#075985` |
| `inside` | `status.inside` | Inside | door-in | `#E2E6FC` | `#3730A3` |
| `stepped_out` | `status.stepped_out` | Stepped out | arrow-left-right | `#ECE3FA` | `#5B21B6` |
| `exited` | `status.exited` | Exited | log-out | `#DAEEEC` | `#115E59` |
| `no_show` | `status.no_show` | No-show | user-x | `#FCE1E1` | `#991B1B` |
| `cancelled` | `status.cancelled` | Cancelled (label struck through) | ban | `#ECECEC` | `#4B5563` |
| `rescheduled` | `status.rescheduled` | Rescheduled | refresh | `#E1EAF2` | `#3B5772` |
| any other value | — | Unknown | info | `muted` | `muted-foreground` |

The enum is `arrived_waiting`, the token is `status.waiting` (SPEC naming). Keep the mapping in one place (`StatusBadge`).

### 2.3 Flags (rounded rectangle, never a pill)

| Flag | Token | Label | Icon | bg | text |
|---|---|---|---|---|---|
| late | `flag.late` | Late | clock | `#FEEFC3` | `#7A3E00` |
| ready | `flag.ready` | Ready to admit | check | `#DAF3E2` | `#14602F` |
| back-entered | `flag.back_entered` | Back-entered | pencil | `#EAE6E1` | `#57534E` |
| invite problem | `flag.invite_problem` | Invite failed / bounced | mail-x | `#FFE4D1` | `#9A3412` |

Shape separates meaning: **status is a pill, a flag is a square-cornered chip.** Flags render in this order: Late, Ready, Back-entered, Left before admit, Invite problem. Only true flags render. A late row also gets a 4 px amber left edge (`flag.late` text colour), on top of the chip, never instead of it.

### 2.4 Severity, connection, passes

| Group | Token | bg | text | Notes |
|---|---|---|---|---|
| Severity | `severity.info` | `#DCEBFB` | `#0B4A8F` | Information, no ack needed |
| | `severity.warning` | `#FEEFC3` | `#7A3E00` | Late, unscheduled arrival, pass not returned |
| | `severity.critical` | `#FBD7D7` | `#7F1D1D` | All passes in use |
| | `severity.critical-solid` | `#B42318` | `#FFFFFF` | Bell badge, FULL tag, pulse ring |
| Connection | `conn.live` | `#DAF3E2` | `#14602F` | Pulsing dot |
| | `conn.reconnecting` | `#FEEFC3` | `#7A3E00` | |
| | `conn.offline` | `#FBD7D7` | `#7F1D1D` | |
| Pass | `pass.free` | `#DAF3E2` | `#14602F` | Green, selectable |
| | `pass.in_use` | `#EAEEF3` | `#334155` | Neutral, disabled |
| | `pass.blocked` | `#FBD7D7` | `#7F1D1D` | Red diagonal stripes + "Blocked" label |

Chips and badges also get a 1 px border in 28 % of their text colour so they stay distinguishable in forced-colours / high-contrast mode (styles SPEC edge case).

### 2.5 Typography

System stack: `ui-sans-serif, system-ui, "Segoe UI", Roboto, "Noto Sans", sans-serif`. Tabular numerals (`font-variant-numeric: tabular-nums`) on every number that changes: counters, timers, slots, pass numbers.

| Token | Size / weight | Use |
|---|---|---|
| `fs-num` | 32 / 700 | Counter tiles, pass counter |
| `fs-h1` | 28 / 700 | Page title |
| `fs-h2` | 24 / 600 | Section title (groups, gate card name) |
| `fs-h3` | 20 / 600 | Card and sheet titles |
| `fs-lead` | 18 / 600 | Gate list names, gate primary button text |
| `fs-base` | 16 / 400 | Body, table cells, inputs, buttons |
| `fs-meta` | 14 / 500 | Column headers, hints, timestamps, chip text (13 px for chips) |

Gate scope (`.gate-ui`) raises the base to **18 px**, meta to 16, lead to 20, h3 to 22, h2 to 26. Line height 1.5 for text, 1.2 for headings and numbers. Never below 14 px, never below 16 px for anything the user must read to act (see §12, decision 2).

### 2.6 Spacing, radius, elevation, motion

- **Spacing:** 4 px base; allowed steps 4, 8, 12, 16, 20, 24, 32, 48. Page padding 24 px; card padding 16–20 px; gap between cards 12–20 px; gate target spacing ≥ 8 px (`--gap-touch`).
- **Radius:** 6 chips and flags · 8 controls (`--radius`) · 12 cards and tables · 16 gate sheets and the scan button · pill for statuses and live indicator.
- **Elevation:** `shadow-1` cards (1 px + 1 px, 6 % black) · `shadow-2` toasts, scan button · `shadow-3` dialogs, sheets. No shadows on table rows.
- **Motion:** `--dur-fast` 120 ms hover/press, `--dur-base` 200 ms sheet and switch, easing `cubic-bezier(.2,.7,.2,1)`. The live dot pulses (2 s) and the critical bell ring pulses (1.6 s). **`prefers-reduced-motion` disables all of it** (rule 5 in the styles SPEC).
- **Z-order:** appbar 30 · scrim 40 · sheet/dialog 50 · lock overlay 60 · toasts above all (Sonner). Max 3 toasts visible; critical ones are never dropped.

### 2.7 Icons

lucide-react, 24 px grid, 2 px stroke, round caps, `currentColor`, sized `1.125em` so they scale with text. Always `aria-hidden` when next to a label; an icon-only button gets `aria-label`. `layout.html` uses a sprite with the same shapes; the real app imports lucide components by name (clock, check, pencil, mail-x, bell, search, qr-code, user, user-plus, user-x, users, lock, wifi-off, calendar, door-open, log-out, hourglass, arrow-left-right, ban, refresh-cw, triangle-alert, info, x, chevron-*, download, upload, plus, ellipsis, layout-dashboard, list, file-text, sliders-horizontal, delete, ticket).

## 3. Target sizes

| Thing | Staff (desktop) | Gate (`.gate-ui`) |
|---|---|---|
| Root font | 16 px | 18 px |
| Control height `--touch-min` | **36 px** | **48 px** |
| Primary action `--touch-primary` | 40 px | **64 px** |
| List row `--row-min` | 40 px (table), 44 px tolerated | **72 px** |
| Scan button | n/a | 96 px tall, full width |
| Pass-picker key | n/a | 56 px square |
| Gap between targets | 8 px | ≥ 8 px |
| Behaviour | hover allowed | no hover-only affordance; `touch-action: manipulation` |

Rationale (plan decision 13): N12's "large touch targets" is a gate requirement; 36 px staff controls clear WCAG 2.2 AA's 24 px minimum. Under `.gate-ui` any `button`, `[role=button]`, `a`, `input`, `select`, `[role=tab]` is ≥ 48 px, and anything with `data-primary` is ≥ 64 px (asserted by a Playwright layout test at 1280×800).

## 4. Layout shells

Three shells; every route renders inside exactly one. Shells own chrome; pages own content.

### 4.1 AuthLayout — `/login`

Full-viewport neutral wash, one centred card (max 420 px, 32 px padding): logo mark, product name, optional error alert, **Username**, **Password or PIN** (single field, no mode toggle), full-width primary **Sign in**, one line of help. No nav, no footer. Error copy never reveals whether the account exists.

### 4.2 StaffLayout — TA and Admin

```
┌ appbar 56px ───────────────────────────────────────────────────────────┐
│ [IVM] Interview & Visitor Mgmt  Dashboard Schedule Requirements Reports [Admin]   ● Live  🔔3  (PN) Priya Nair TA ▾ │
├────────────────────────────────────────────────────────────────────────┤
│ page, 24px padding, full-bleed (no max-width container)                │
│   PageHeader: h1 + subtitle (left) · actions (right)                   │
│   content …                                                            │
└────────────────────────────────────────────────────────────────────────┘
```

- **App bar:** sticky, 56 px, white, 1 px bottom border. Left: logo mark + name + nav. Right (in this order): `LiveIndicator`, `AlertBell`, user menu. **One** `AlertBell`, here only (decision 12).
- **Nav:** one item per top-level route, icon + label, 36 px tall. Active item = solid `primary` with white text and `aria-current="page"`. Admin item is shown to Admin only (cosmetic; the server enforces).
- **Offline/degraded banner:** a full-width strip directly under the app bar, pushing content down, not overlaying it.
- **Page:** full-bleed. Wide tables scroll inside their own container with a visible focus ring. At ≤ 1100 px the alerts panel stacks below the table and counters go 4-up; below 640 px counters go 2-up and the nav collapses (staff is desktop-first, this is only a safety net).
- **Detail** opens in a right-hand **sheet** (440 px, full height, scrim) driven by `?visit=<id>`, not a new route. Confirmations use a centred dialog (480 px).

### 4.3 GateLayout — Security (`.gate-ui` on `<html>`)

```
┌ gate bar 88px ──────────────────────────────────────────────────────────┐
│ [IVM] Gate   Ramesh K.   4 of 15 passes free ▮▮▮▮▮▮▮▮▮▮▮▯▯▯▯   ● Live [End of day] [🔒 Lock] │
├──────────────────────────────────────────┬──────────────────────────────┤
│ [        ▣  Scan QR   (96px)        ]    │ Selected candidate card      │
│ [ 🔍 Search name or phone (64px)    ]    │  status + flags              │
│ [Ready queue 3][Waiting 7][Inside 11][Next hour 9] (56px)               │
│ list rows ≥72px …                        │  ONE primary action (64px)   │
│                                          │  Record unscheduled arrival  │
└──────────────────────────────────────────┴──────────────────────────────┘
```

- **Landscape (≥ 1100 px):** two columns, list `1fr` and a 400 px card column that stays in view. **Portrait / phone:** one column; selecting a row opens the card as a bottom sheet.
- **Pass counter** lives in the bar, large, always visible (F-G5).
- **After a scan or search, any action takes at most two taps** (F-G7): tap the candidate, tap the one primary button. The card shows exactly one primary action chosen from `GateVisitDTO.actions` (Mark arrived, or Admit). Exit and step-out use the pass-outcome picker (returned / not returned / lost, no default).
- **Disabled Admit** is never silent: the reason sits next to it in a warning-tinted line ("Waiting for TA to mark Ready", "0 of 15 passes free").
- **Pass picker** is a bottom sheet with a 5-column grid of 56 px keys: free = green, in use = neutral and disabled, blocked = red stripes and disabled, selected = navy with a ring. The confirm button names the pass ("Admit with pass #4").
- **Lock screen** is an overlay: dark scrim over a blurred page, centred card, six PIN dots, a 3×4 keypad of 64 px keys, **Switch user**, and **Unlock**. The page behind is `inert`, candidate data is purged, the camera is off.
- **Offline:** a 56 px red banner "Offline: use paper log" under the bar; every action is disabled with an `aria-describedby` reason; the scanner is paused.

## 5. Screen patterns

Each screen below exists in `layout.html`. Build new screens by reusing these regions in this order.

| Screen (route) | Regions, top to bottom |
|---|---|
| **Dashboard** `/dashboard` | PageHeader (title, date picker, `PassCounter`) → **CounterStrip** (7 tiles) → **PendingUnscheduledStrip** (only when there is one) → toolbar (search, requirement, status, result count, alerts toggle) → **VisitTable** + **AlertsPanel** (360 px, right) |
| **Schedule** `/schedule` | PageHeader (day stepper, Import, **Add visit** primary) → invite-problem alert (only when relevant) → one **group per requirement** (h2 + code chip + count, then table) → **VisitDetails sheet** on `?visit=` |
| **Reports** `/reports` | PageHeader (two export buttons) → tabs (History & metrics · End of day) → filter toolbar → **metrics grid** (4×2 tiles) → history table → pager |
| **Admin settings** `/admin/settings` | PageHeader → tabs → two-column cards (Passes, Office hours) → full-width card (Invite email) → **sticky save bar** (state chip · last-saved · Discard · Save) |
| **Gate** `/gate` | see §4.3 |
| **Login** `/login` | see §4.1 |

**CounterStrip** tiles (left to right): Scheduled · Arrived · Waiting outside (sub-count "n ready") · Inside ("of N passes") · Stepped out · Left (sub-count "n left before admit") · No-show / Late. Each tile: 4 px top accent in the matching status text colour, icon + label, 32 px number, one 14 px sub-line (reserve the line so tiles align). The identity `arrived = waiting + inside + stepped out + left` must hold on screen.

**VisitTable columns:** Name · Requirement · Slot · Arrived · Status (badge + flags) · Waiting · Pass · Actions. Names never wrap. Waiting is a live timer. Row actions are contextual and few: Mark/Unmark ready, Note, **No-show…** (destructive, only when Late and today), Undo no-show… Everything else sits in the overflow menu.

**Metric tiles:** label, 32 px value, optional sub-line. Rates are shown to one decimal, half-up (`0.0625 → 6.3 %`); no data shows `—`, never `0 %`. Durations use the short form (`11m 40s`, `1h 04m`).

## 6. Components

Contracts and props live in `src/components/SPEC.md`; this table adds the look and the rules.

| Component | Look | Rules |
|---|---|---|
| **Button** | 36 px (gate 48), radius 8, 600 weight. Variants: `primary` navy · `outline` white + `input` border · `secondary` grey · `ghost` · `destructive` red · icon-only square. `data-primary` raises to 40 px (gate 64) and 18 px text | One primary per surface. Disabled = grey fill, muted text, `not-allowed`, plus a visible reason nearby. Focus: 2 px `ring`. Destructive needs a ConfirmDialog |
| **Input / Select / Textarea** | 36 px, 1 px `input` border, radius 8, 12 px side padding; search input has a leading icon | Always a visible `<label>` above. Error: red border + 1 px ring + message with icon directly below, `aria-invalid`, linked by `aria-describedby`. Hints sit below in 14 px muted |
| **Card** | white, 1 px `border`, radius 12, `shadow-1`; header (h3 + actions), body | No nested cards |
| **Tabs** | text tabs with a 3 px `primary` underline when selected; counts in a grey pill | Staff tabs are `role=tab`; gate tabs are 56 px blocks that fill navy when selected |
| **StatusBadge** | pill, 28 px (`sm` 24, `lg` 36), icon + label | One mapping (§2.2). Unknown → "Unknown", never throws |
| **FlagChips** | rounded-rect, 24 px (gate 28) | Order and truthiness rules in §2.3 |
| **PassCounter** | big number = **free**, "of N free" (gate: "of N passes free"), a segmented bar of N cells (navy = in use, green = free, red stripes = blocked), then "k in use · j blocked" | At 0 free: number and label turn `destructive` and a solid **FULL** tag appears. Over capacity (E8): "0 of 15 free" + "+k in use". `total = 0`: "No passes configured" warning |
| **DataTable** | white card container, sticky 40 px header on `#F1F4F8`, 1 px row dividers, hover `#F8FAFC` | Visually-hidden `<caption>`; sortable headers are buttons with `aria-sort`; skeleton rows while loading (≤ 10); touch density = 72 px rows; late row amber edge; numbers right-aligned only in report tables |
| **ConfirmDialog / ReasonDialog** | centred 480 px, radius 14, `shadow-3`; footer on a tinted bar, **cancel left of confirm** | Destructive focuses Cancel. ReasonDialog's submit stays disabled until `minLength` and shows "min N characters · n typed"; text survives a failed submit |
| **Sheet** | right-hand 440 px (staff) or bottom (gate), `shadow-3`, header · scrollable body · footer actions | Opens by search param; Esc and scrim close unless a mutation is pending |
| **Toast** | white card, 6 px left edge in severity colour, icon tile, title + one meta line, optional **View** button | Bottom-right, auto-hide 8 s, max 3, never steals focus. Sound plays once per alert id, never for alerts found via snapshot or reconnect |
| **AlertsPanel item** | severity icon tile, title (600), one meta line (type · time), **Acknowledge** | `visit_arrived` is information only (no button, no badge count). "Acknowledge all" at the panel head. Ack is shared state |
| **AlertBell** | 36 px icon button; red count badge (99+); critical adds a pulsing ring | `aria-label="Alerts, N unacknowledged"`; count 0 hides the badge; ring off under reduced motion |
| **LiveIndicator** | 28 px pill, pulsing dot + "Live" / "Reconnecting…" / "Offline" | Reconnecting after 3 s without the socket |
| **OfflineBanner** | full-width strip. Gate: red "Offline: use paper log". Staff: red "Connection lost — reconnecting…". Degraded: amber "Live updates delayed" | `role="alert"` (degraded: `status`); not dismissible while offline |
| **EmptyState / ErrorState** | centred in a card: 48 px tinted icon tile, h3, one muted sentence, one action | Error shows a short request id under "Details" for 5xx/unknown; never a stack trace |
| **Skeleton** | `muted` rounded bars matching the real cell widths | No spinners over content; keep layout height stable |
| **Switch / Checkbox / Pill toggle** | 44×26 switch; 20 px checkbox; 36 px pill toggle (days of week) | On = `primary`. Label always adjacent |
| **Timeline** | 2 px vertical rule, 10 px navy dots, bold tabular time + event text | Newest first; times in IST |
| **Key/Value list** | 130 px label column (muted) + value | Used in sheets and the gate card |
| **Placeholder chip** | monospace, `accent` fill | Email-template tokens such as `{{privacyNotice}}` |

## 7. State and feedback

| Situation | What the user sees |
|---|---|
| Loading | Skeleton with the final layout; counters show `—` until the first snapshot |
| Empty | EmptyState with one clear next action (Add visit, Import) |
| Request failed | ErrorState with **Retry**; inline field errors for validation; toast for background failures |
| Stale write (412) | Inline banner above the form: "This record was changed by someone else." with **Load latest** and **Reapply my changes** (keeps only the fields the user edited); never overwrites silently. Decided 2026-12-15 (PR #7 review): the feature specs win over the earlier dialog wording |
| Network lost | Banner under the bar; actions disabled with the reason; lists stay visible with "Last updated HH:mm:ss IST" |
| Reconnect | Banner clears, one snapshot refetch, no replayed toasts or sounds |
| Idle at the gate | Lock screen after 10 min; unlock restores route and search text |
| Mutation pending | Button disabled with a short label change ("Admitting…"); no optimistic status guess at the gate |
| Success | Row or card updates in place; a toast only when the change is not visible where the user is looking |

## 8. Content and voice

- **Sentence case** everywhere. Buttons start with a verb: **Mark arrived**, **Admit — choose pass**, **Confirm no-show**, **Undo no-show…**. A trailing ellipsis means a dialog follows.
- **Times** are 24-hour `HH:mm` in IST, dates `Sat 12 Dec`; the page says "times in IST" once. Phones show last 4 digits wherever the backend sends only that; full numbers appear only in staff views that receive them; names and phones are never put in URLs, logs or storage.
- **Fixed strings** (from the specs; do not paraphrase): "Offline: use paper log" · "Connection lost — reconnecting…" · "Live updates delayed" · "Waiting for TA to mark Ready" · "0 of N passes free" · "Scheduled for Mon 14 Dec" · "Invite cancelled" · "Invite replaced" · "Invite no longer valid" · "QR not recognised" · "Wrong PIN — n attempts left" · "Account disabled — contact Admin" · "This record was changed by someone else."
- **Errors** say what happened, then what to do, in one or two short sentences, and render through `describeApiError()`. Network errors on a mutation say the action **may not have been recorded** and to check the list before retrying.
- **Numbers over adjectives:** "12m waiting", "4 of 15 free", not "a while", "some".

## 9. Accessibility checklist (every screen)

- [ ] Text contrast ≥ 4.5:1, UI and focus ≥ 3:1 (token test enforces; Foundations screen shows live ratios)
- [ ] Visible 2 px focus ring on everything focusable; keyboard-complete on staff pages
- [ ] Status/flag/pass state = icon + text (never colour alone)
- [ ] Landmarks: `header`, `nav`, `main`; one `h1` per page, no skipped levels (`as` prop on EmptyState/ErrorState)
- [ ] Every control has a visible label or `aria-label`; errors tied with `aria-describedby`
- [ ] Alerts announced in an `aria-live` region (`assertive` for critical); sound is never the only signal
- [ ] Dialogs/sheets trap and restore focus; toasts never steal focus
- [ ] Gate scope: ≥ 48 px targets, ≥ 64 px primary, ≥ 8 px gaps, rows ≥ 72 px, base text ≥ 18 px
- [ ] `prefers-reduced-motion` honoured; pinch zoom allowed; works at 200 % zoom without horizontal scroll except wide tables
- [ ] axe: 0 serious/critical on every route (CI)

## 10. Do and don't

| Do | Don't |
|---|---|
| Use `bg-status-no_show text-status-no_show-fg` | Use `bg-red-500` or a hex value in a component (lint fails) |
| Reuse `StatusBadge` / `FlagChips` / `PassCounter` | Re-draw a status as coloured text or a dot |
| Put the reason next to a disabled button | Disable something with no explanation |
| One primary action per card or sheet | Two navy buttons side by side |
| Keep tables 40 px dense on staff, 72 px at the gate | Use the gate scale on staff pages or the reverse |
| Show `—` for missing data | Show `0` or blank for "unknown" |
| Format times via `utils/time.ts` (IST) | Use the browser zone or `toLocaleString()` without a zone |
| Update rows in place | Re-mount lists on every live event |

## 11. Implementation mapping

| This document | Code |
|---|---|
| §2 tokens, the `:root` block of `layout.html` | `src/styles/tokens.css` (copy unchanged) |
| `.gate-ui` block of `layout.html` | `src/styles/gate.css`, class set on `<html>` by `GateLayout` |
| Base, focus ring, reduced motion, system font stack | `src/styles/globals.css` |
| `status.*`, `flag.*`, `severity.*`, `conn.*`, `pass.*` | Tailwind colours with `DEFAULT` and `fg` (`bg-status-waiting text-status-waiting-fg`); `tailwind.config.ts` |
| `--touch-min`, `--touch-primary`, `--row-min` | Tailwind `min-h-touch`, `min-h-touch-lg`, `min-h-row` |
| §6 components | `src/components/` (shadcn primitives in `ui/`, composites beside them) via `cva` variants; only tokens, no raw colours |
| §4 shells | `src/app/layouts/{AuthLayout,StaffLayout,GateLayout}.tsx` |
| §5 screens | `src/features/*/pages/*` composed from the kit; dashboard slots wired only in `app/routes/DashboardRoute.tsx` |

Note: `layout.html` uses `px` so it renders the same with no build. The app uses `rem` with a 16 px root (18 px under `.gate-ui`), so one root change scales the gate.

**Which task uses what:** F1 tokens, gate sizes, status colour test · F4 every component in §6 · F5 the three shells, lock screen, login · F6 Schedule · F7 Dashboard, alerts, coordination dialogs · F8 Gate · F9 Reports · F10 Admin · F11 axe and target-size tests.

**Enforcement** (already in `plan.md` P0/F1): no raw colour in `components/` or `features/` (ESLint on class strings); contrast ≥ 4.5:1 unit test over every `status/flag/severity/conn/pass` pair; built CSS contains no external URLs; Playwright asserts gate target sizes at 1280×800.

## 12. Decisions made in this document (all approved by the product owner, 2026-12-13)

These fill gaps the specs leave open. Anything not listed here follows the specs. Where a decision differs from a spec (item 2), this file governs.

1. **Neutral navy primary (`#12263F`), no company branding (confirmed by the product owner, 2026-12-13).** Keeps colour for meaning (principle 1) and avoids clashing with the indigo and violet status colours. The "IVM" tile in the mock-up is a placeholder wordmark; the licensed logo remains a release blocker. **Proposal for the PWA `theme_color` blocker: `#12263F`.**
2. **14 px "meta" text.** The frontend SPEC §12.4 says text ≥ 16 px on staff screens. This design keeps **all content at 16 px** and uses 14 px (13 px inside chips) only for supplementary labels: column headers, hints, timestamps, chip text. If you want a strict 16 px minimum, raise `--fs-meta` and the chip size and re-check row heights.
3. **Staff primary action 40 px**, staff table rows 40 px (the specs set only the 36 px minimum and the 40 px row).
4. **PassCounter always leads with free passes** ("4 of 15 free"), with in-use shown beneath. The requirement text says "Passes in use: 11 / 15"; the component spec (F-G5, "free X of N") wins and the bar shows the in-use side.
5. **Dashboard Alerts panel is open by default in the mock-up** (the route supports `?panel=alerts`); it is a toggle, not a fixed column.
6. **Counter tiles carry a 4 px status-coloured top edge** as a quick visual key, in addition to icon and label.
7. **Gate landscape layout is list + persistent card** (not a modal per candidate), to meet the two-tap rule.
8. **No dark theme, no charts, no illustrations** in the MVP (FD-8; charts are a later phase in `requirement.md` §10).

## 13. Changing this design

1. Change `layout.html` first, look at it, then update this file in the same commit.
2. Token change → update `tokens.css` and re-run the contrast test; the Foundations screen shows every ratio live.
3. New component or pattern → add it to the Components screen, add a row to §6, and note the owning task. If two features need it, it belongs in `src/components/`.
4. If a spec and this file disagree, raise it as an open issue in `task.md` rather than choosing silently.
