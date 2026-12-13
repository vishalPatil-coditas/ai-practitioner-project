# `src/utils/` — pure helpers

Conforms to `frontend/SPEC.md`. Imports only `types/`. All functions are pure (except `csv.ts` DOM download) and unit-tested.

## Purpose
IST date/time formatting and parsing, duration display, phone validation (India-only, R9) and masking, CSV/file download, error-to-message mapping, enum labels, and the `cn` class helper.

## Requirements traced
N10/A2 (IST), E4 (phone last 4), D26/F-R3 (CSV export), §7.1 timings columns (wait, inside), N8, N12 (plain-language errors), root T1–T3, SP3, ER1, R9 (phone rule), R10 (duration display).

## Planned files
```
utils/time.ts            IST format/parse/combine, istDateOf, addDaysIst, isSameIstDay
utils/durations.ts       formatDuration, formatClock, waitSeverity, liveSeconds
utils/phone.ts           last4, maskPhone, formatPhoneIN, normalisePhoneInput, isValidPhoneIN
utils/csv.ts             downloadBlob, saveCsvResponse, safeFilename
utils/errorMessages.ts   describeApiError(err) → {title, message, severity, action?}
utils/labels.ts          enum → label maps, describeAlert(alert), visit sorting helpers
utils/cn.ts              clsx + tailwind-merge
utils/index.ts
```

## Contracts / interfaces
```ts
// time.ts  — all use Intl with timeZone 'Asia/Kolkata', locale 'en-IN', hourCycle h23
formatTime(iso): string                 // "10:30"
formatDate(isoOrYmd): string            // "Sat 12 Dec"
formatDateLong(ymd): string             // "Saturday, 12 December 2026"
formatDateTime(iso): string             // "12 Dec, 10:30"
formatTimeSeconds(iso): string          // "10:30:05" (audit/last-updated)
istDateOf(epochMs): string              // "2026-12-12"
combineIst(ymd, hhmm): string           // "2026-12-12T10:30:00+05:30"
splitIst(iso): {date: string; time: string}
addDaysIst(ymd, n): string;  isTodayIst(ymd, nowMs): boolean;  compareYmd(a,b): number
// durations.ts
formatDuration(sec: number|null|undefined): string   // R10, FINISHED and AVERAGED durations only: nearest minute, never seconds. null→"—", 30→"<1m", 725→"12m", 2175→"36m", 3900→"1h 5m", 4320→"1h 12m"
formatClock(sec): string                              // RUNNING timers only: "12:05" mm:ss under 1 h, "1:02:03" h:mm:ss from 1 h (gate/dashboard live timers)
liveSeconds(baseSec: number, asOf: string | number, nowMs: number, running: boolean): number   // asOf = DTO `asOf` ISO string (or epoch ms); durations render from asOf + useNow (F6, R11)
waitSeverity(sec): 'ok'|'warn'|'critical'             // [R] thresholds 15 / 30 min constants
// phone.ts
last4(phone: string): string            // "4821"
maskPhone(phone: string): string        // "••••••4821" (default for lists where full number not needed)
formatPhoneIN(e164: string): string     // "+91 98765 43210" (TA/Admin views only)
normalisePhoneInput(raw: string): string | null   // R9 (India-only MVP): returns E.164 "+91XXXXXXXXXX", or null when invalid (the UI shows a field error). Same rule as the API
isValidPhoneIN(raw: string): boolean              // normalisePhoneInput(raw) !== null
// csv.ts
downloadBlob(blob: Blob, filename: string): void
saveCsvResponse(res: {data: Blob; filename?: string}, fallbackName: string): void
// errorMessages.ts
describeApiError(err: unknown): { title: string; message: string; severity: 'info'|'warning'|'error';
                                  action?: 'retry'|'reload'|'relogin'|'reload_entity'; requestId?: string }
```

## Rules
1. All formatting passes `timeZone:'Asia/Kolkata'` explicitly; tests run under `TZ=UTC` and `TZ=America/Los_Angeles` and must produce identical output (T1).
2. `formatTime('2026-12-12T10:30:00+05:30') === '10:30'`; the 24-hour clock is always used; midnight renders `00:00`.
3. Date-only strings (`YYYY-MM-DD`) are never passed to `new Date()`; they are parsed by string/regex or by constructing with the explicit `+05:30` offset (T2). Invalid input returns `'—'`, never `"Invalid Date"`.
4. `combineIst('2026-12-12','09:05')` → `2026-12-12T09:05:00+05:30`; round-trips through `splitIst`.
5. `istDateOf` at `2026-12-11T18:31:00Z` returns `2026-12-12` (IST midnight rollover).
6. `formatDuration` implements R10 for **finished and averaged** durations only (never for a running timer): negative or NaN → `—`; under 60 s → `<1m` (`0`, `30`, `59`); otherwise round total seconds to the **nearest minute** (half up) first, then format: `60 → "1m"`, `89 → "1m"`, `90 → "2m"`, `725 → "12m"`, `2175 → "36m"`, `3600 → "1h 0m"`, `3900 → "1h 5m"`, `4320 → "1h 12m"`; because rounding comes first, `3599 → "1h 0m"`. Seconds are never shown. **No zero-padding** of minutes (or of hours/days) in this style: `1h 5m`, not `1h 05m`; ≥24 h → `"1d 2h"` (unpadded). Minutes are always shown after an hour part (`1h 0m`, not `1h`).
6a. `formatClock` is for **running** timers and keeps seconds: `mm:ss` under one hour (`"12:05"`, `"00:07"`), `h:mm:ss` from one hour (`"1:02:03"`); minutes and seconds are zero-padded to two digits, hours are not. Clock padding is the only padding in this module; negative or NaN → `00:00`.
7. `liveSeconds(base, asOf, now, running)` = `base + max(0, (now − asOf)/1000)` when `running` else `base`; never negative.
8. `last4` returns the last four digits ignoring non-digits; fewer than 4 digits → all digits; empty → `''`. `maskPhone` never reveals more than the last 4 digits (E4) and never throws on `null/undefined` (returns `—`).
8a. `normalisePhoneInput` implements R9: strip spaces and dashes (brackets and other characters are not stripped, so they make the input invalid); accept exactly a 10-digit mobile starting 6-9, optionally prefixed `+91`, `0091` or `0`; return E.164 `+91` plus the 10 digits. **Everything else is invalid and returns `null`**: 9 or 11 digits, a first digit 0-5, other country codes (`+1…`), letters, an empty string. Same rule as the API. Examples: `"98765 43210"`, `"98765-43210"`, `"09876543210"`, `"0091 98765 43210"`, `"+91 98765 43210"` → `"+919876543210"`; `"5876543210"`, `"+14155550123"`, `"98765"`, `"abc"`, `""` → `null`.
9. `formatPhoneIN` is used only where the DTO provides a full phone (TA/Admin); components rendering `GateVisitDTO` use `phoneLast4` directly through `maskPhone`-style display, never reconstruct a full number.
10. `downloadBlob` creates an object URL, clicks a hidden anchor with `download=filename`, revokes the URL in the next tick, and removes the anchor; `safeFilename` strips path separators and control chars and appends the IST date if the server gave no name (`visits_2026-12-12.csv`); in practice the server always sends `Content-Disposition: attachment; filename="visits_<from>_<to>.csv"` (likewise `metrics_…`, `eod_<date>.csv`, R9), which is used as the name. CSV bytes are used as received (server adds BOM and formula-safe escaping, D26) — the client never re-encodes.
11. `describeApiError` has a total mapping for every `ErrorCode` in root §15 (table-driven test iterates all codes); `5xx/UNKNOWN` messages include `requestId`; messages never echo server `details` that may contain PII. Structured `details` fields are read by the owning feature UI, not interpolated by `describeApiError`: `attemptsRemaining` and `retryAfterSeconds` (auth, R12), the QR error details `{visitId, candidateName, visitDate, slotStart, phoneLast4}` (gate, R3), `INVALID_TRANSITION` `details.reason` (admin anonymise, R14). `IMPORT_HAS_ERRORS` (R7) is in the total code table.
12. `labels.ts` exports a label for **every** member of every enum it covers (exhaustiveness checked by `Record<Enum,string>` typing), and `describeAlert(alert)` returns the toast text per `AlertType` from the typed `AlertDTO.payload` (R11), with no lookups (e.g. `visit_late` with `{candidateName, slotStart}` → "K. Das is late for 10:30"; `passes_full {since, inUse, total}` → "All passes in use (15 of 15) since 11:42"; `pass_not_returned {passNumber}` → "Pass #7 not returned"; `eod_open_items {date, count}` → "End of day: 3 open items"; `unscheduled_arrival {name, phoneLast4}` → "Unscheduled arrival: R. Iyer (..0093)").
13. `cn(...)` = `twMerge(clsx(...))`; used as the shadcn `utils` alias.

## Dependencies
`types/*`, `clsx`, `tailwind-merge`. No date library (Intl only), no DOM except `csv.ts`.

## Edge cases
- Browser lacking `hourCycle` support: pass `hour12:false` and verify midnight shows `00` not `24` (known Chrome quirk with `h24`).
- Phone with country code other than +91 or non-digit junk: `normalisePhoneInput` returns `null` (invalid, R9); `last4` still works on stored values; `formatPhoneIN` falls back to raw.
- A duration that rounds up to a whole hour (`3599 s`) renders `1h 0m`, never `60m`.
- Names/labels with long text are not truncated here (UI concern).
- `Content-Disposition` with `filename*=UTF-8''…`: decode before `safeFilename`.
- Huge CSV (≤366-day export): handled as a single blob; memory acceptable (<20 MB expected).
- DST: none in IST; fixed `+05:30` offset is safe for `combineIst`.

## Acceptance criteria
1. **Given** `TZ=America/Los_Angeles`, **when** `formatDateTime('2026-12-12T10:30:00+05:30')`, **then** `"12 Dec, 10:30"`.
2. **Given** `2175` seconds, **then** `formatDuration` returns `"36m"`; `4320` returns `"1h 12m"`; `3900` returns `"1h 5m"` (not `"1h 05m"`); `30` returns `"<1m"`; `null` returns `"—"`; no output ever contains a seconds part (R10).
2a. **Given** `725` seconds on a running timer, **then** `formatClock` returns `"12:05"`; `3723` returns `"1:02:03"` (running timers keep seconds).
2b. **Given** `"98765 43210"`, `"09876543210"`, `"0091-98765-43210"` or `"+91 9876543210"`, **then** `normalisePhoneInput` returns `"+919876543210"`; **given** `"5876543210"`, `"+14155550123"`, `"98765"` or `""`, **then** it returns `null` (R9).
3. **Given** `"+919876543210"`, **then** `maskPhone` returns `"••••••3210"` and contains no other digits.
4. **Given** a Blob and filename, **when** `downloadBlob` runs in jsdom, **then** an anchor with `download` is clicked and the object URL is revoked.
5. **Given** `ApiError{code:'VERSION_CONFLICT'}`, **then** `describeApiError` returns `action:'reload_entity'` and a message that does not mention internal codes.
6. **Given** `istDateOf(Date.parse('2026-12-11T18:31:00Z'))`, **then** `"2026-12-12"`.

## Out of scope
Server-side CSV generation/escaping (backend), date pickers (shadcn calendar), number/currency formatting, i18n frameworks, telemetry.

## Contract gaps
Resolved: R11. `describeAlert` and the alert text use the typed `AlertDTO.payload`; durations use `asOf` (F6).
Resolved: R9 (GATE-Q6, SCHED-Q11). `normalisePhoneInput` accepts only a 10-digit Indian mobile starting 6-9 with optional `+91`/`0091`/`0` prefix, returns E.164 `+91…` or `null`.
Resolved: R10 (REPORTING-Q14). `formatDuration` rounds finished and averaged durations to the nearest minute (`36m`, `1h 12m`, `<1m`, no padding, never seconds); running timers keep `formatClock` `mm:ss` / `h:mm:ss`.
