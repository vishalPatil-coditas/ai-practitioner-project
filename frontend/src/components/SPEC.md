# `src/components/` — shadcn primitives and shared composites

Conforms to `frontend/SPEC.md`. Presentational layer: no `apiClient`, no query hooks, no feature imports (root A1/A2). Data arrives by props.

## Purpose
One consistent, accessible UI kit for staff (desktop) and gate (tablet) screens: shadcn/ui primitives in `ui/` and composites that encode domain display rules (status, flags, pass counter) once.

## Requirements traced
§4.1 statuses & flags, §7.1/§7.2 screens, F-G5 (passes free X of N), D24 (Left sub-count), D27 (alert badge), D32 (offline banner), E4 (phone last 4), N5, N12 (large targets), AC1–AC5.

## Planned files
```
components/ui/                    shadcn primitives (generated via components.json, then customised via tokens only)
  button, input, label, textarea, select, checkbox, radio-group, switch, form (RHF glue), dialog, alert-dialog,
  sheet, popover, dropdown-menu, tabs, table, badge, card, tooltip, sonner (toaster), skeleton, separator,
  calendar, alert, scroll-area, pagination, progress
components/StatusBadge.tsx        FlagChips.tsx       PassCounter.tsx     DataTable.tsx
components/ConfirmDialog.tsx      ReasonDialog.tsx    AlertBell.tsx       OfflineBanner.tsx
components/EmptyState.tsx         ErrorState.tsx      LiveIndicator.tsx   PageHeader.tsx
components/index.ts               barrel for composites (ui/* imported by path)
```

## Contracts / interfaces
```ts
StatusBadge   { status: VisitStatus; size?: 'sm'|'md'|'lg'; className? }             // label + icon + tokenised colour
FlagChips     { late?: boolean; ready?: boolean; backEntered?: boolean; leftBeforeAdmit?: boolean;
                inviteStatus?: InviteStatus; dense?: boolean }                         // renders only the true/relevant flags
PassCounter   { summary: PassSummary; variant?: 'header'|'gate'|'compact'; staleSince?: string }
              // shows "free X of N" (gate: "X of N passes free"), plus inUse/blocked; free = summary.free
DataTable<T>  { columns: Column<T>[]; rows: T[]; rowKey:(r)=>string; sort?: {key,dir}; onSortChange?;
                page?: {page,pageSize,total}; onPageChange?; loading?; error?: ApiError; emptyState?: ReactNode;
                onRowClick?; density?:'comfortable'|'touch'; rowClassName?; caption: string }
ConfirmDialog { open; title; description?; confirmLabel; cancelLabel?; tone?:'default'|'destructive';
                onConfirm: () => void|Promise<void>; onOpenChange; pending? }
ReasonDialog  { open; title; description?; label; minLength: number; required?: true; confirmLabel; extra?: ReactNode;
                onSubmit:(reason:string)=>void|Promise<void>; onOpenChange; pending?; error?: ApiError }
AlertBell     { count: number; onClick:()=>void; hasCritical?: boolean }               // badge shows count (99+); shared, presentational (F3)
OfflineBanner { variant: 'gate'|'staff' }                                                // reads useOnlineStatus()
EmptyState    { icon?; title; description?; action?: ReactNode }
ErrorState    { error: ApiError|Error; onRetry?:()=>void }                              // uses describeApiError
LiveIndicator { state: 'live'|'reconnecting'|'offline'|'idle' }
PageHeader    { title; subtitle?; actions?: ReactNode }
```
Status presentation (single mapping in `StatusBadge`, colours from `styles/tokens.css`): `scheduled` "Scheduled" · `arrived_waiting` "Waiting outside" · `inside` "Inside" · `stepped_out` "Stepped out" · `exited` "Exited" · `no_show` "No-show" · `cancelled` "Cancelled" · `rescheduled` "Rescheduled". Flag chips: `late` "Late" (clock icon), `ready` "Ready to admit" (check icon), `backEntered` "Back-entered" (pencil icon), `leftBeforeAdmit` "Left before admit", invite `failed|bounced|complaint` "Invite failed/bounced" (mail-x icon, E14).

## Rules
1. `StatusBadge` renders icon + text for all 8 `VisitStatus` values; unknown values render "Unknown" (forward compat) without throwing.
2. `FlagChips` never renders a chip for a falsy/absent flag; order is Late, Ready, Back-entered, Left before admit, Invite problem; each chip has an accessible name.
3. Colour is never the only differentiator (AC2); every colour pair meets ≥4.5:1 (checked by a token-contrast unit test).
4. `PassCounter` displays `summary.free` of `summary.total`; when `inUse > total` (E8) it shows `free 0 of N` and an "N+k in use" note; `blocked > 0` adds a "k blocked" chip; `variant:'gate'` uses ≥32 px numerals and the `.gate-ui` target sizes.
5. `DataTable` always renders a `<caption>` (visually hidden), sortable headers as `<button aria-sort>`, loading as skeleton rows (same row count as `pageSize`, max 10), error via `ErrorState`, empty via `emptyState`; `density:'touch'` gives rows ≥72 px.
6. `DataTable` rows are `React.memo`-friendly: `rowKey` stable, cell renderers do not create new objects per render by contract; supports ≥300 rows without virtualisation within PF3.
7. `ConfirmDialog` focuses the cancel button for `destructive` tone; Esc/overlay click cancels unless `pending`; `onConfirm` rejection keeps the dialog open.
8. `ReasonDialog` disables submit until `trim().length >= minLength`; shows a live character requirement ("min 5 characters"); preserves text if `onSubmit` rejects and shows `error` inline (supports `VALIDATION_ERROR`).
9. `AlertBell` is the single shared bell (coordination exports none, F3). It is presentational: `StaffLayout` passes `count`/`hasCritical` from `hooks/useAlertSummary` and an `onClick` that navigates to `/dashboard?panel=alerts`; the component itself has no hook, route or feature import. It is a `<button>` with `aria-label="Alerts, N unacknowledged"`; count 0 hides the badge; `hasCritical` adds a pulsing ring disabled under `prefers-reduced-motion`.
10. `OfflineBanner` renders nothing when `online`; `offline` ⇒ `role="alert"`, gate copy "Offline: use paper log", staff copy "Connection lost — reconnecting…"; `degraded` ⇒ `role="status"` "Live updates delayed".
11. `EmptyState`/`ErrorState` use headings at the correct level supplied by the parent (`as` prop) — no skipped levels.
12. All composites accept `className` and use `cn()`; no inline hex colours; sizes via tokens (`min-h-touch`).
13. Every interactive component forwards refs and supports `disabled` + `aria-disabled` with a description id for the reason (OF3).

## Dependencies
`utils/cn`, `utils/labels`, `utils/errorMessages`, `types/enums`+`types/api`, `hooks/useOnlineStatus`, `class-variance-authority`, Radix, `lucide-react`, `sonner`, `react-day-picker`. Styles from `styles/tokens.css`.

## Edge cases
- Very long candidate/requirement names: truncate with `title` tooltip, never break row height at the gate.
- RTL/locale: English only (A6).
- `PassCounter` with `total=0` (misconfigured): shows "No passes configured" warning.
- `DataTable` row click vs inner buttons: inner interactive elements stop propagation.
- Toaster stacking: max 3 visible; critical alerts not dropped.
- Dialog opened while the session locks: overlay unmounts it (parent responsibility; dialogs close on unmount without callbacks).

## Acceptance criteria
1. **Given** `status='arrived_waiting'`, `ready=true`, `late=true`, **then** the row shows "Waiting outside", "Ready to admit" and "Late" with icons, passing axe.
2. **Given** `summary={total:15,inUse:11,free:4,blocked:0}`, **then** `PassCounter` shows "4 of 15 free"; with `inUse:16,total:15` shows "0 of 15 free" and "16 in use".
3. **Given** `ReasonDialog minLength=5`, **when** the user types 3 chars, **then** submit is disabled; at 5 chars it enables and calls `onSubmit(trimmed)`.
4. **Given** `useOnlineStatus()='offline'` at the gate, **then** `OfflineBanner` has `role="alert"` with "Offline: use paper log".
5. **Given** 300 rows, **when** one row prop changes, **then** only that row re-renders (render-count test).
6. **Given** `AlertBell` with `count=3`, **when** clicked, **then** only the passed `onClick` runs; the component imports nothing from `features/` or `hooks/useAlertSummary`.

## Out of scope
Domain pages, data fetching, forms with business validation (features), charts, visit detail drawer (feature-owned; promote here only if two features need it — raise in a spec change).

## Contract gaps
Resolved: F3. One shared `AlertBell`; its count comes from `hooks/useAlertSummary` via `StaffLayout`.
