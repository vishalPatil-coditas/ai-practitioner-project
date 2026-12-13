# `src/utils/` — pure helpers

Conforms to `frontend/SPEC.md`. Imports only `types/`. All functions are pure (except `csv.ts` DOM download) and unit-tested.

## Purpose
IST date/time formatting and parsing, duration display, phone masking, CSV/file download, error-to-message mapping, enum labels, and the `cn` class helper.

## Requirements traced
N10/A2 (IST), E4 (phone last 4), D26/F-R3 (CSV export), §7.1 timings columns (wait, inside), N8, N12 (plain-language errors), root T1–T3, SP3, ER1.

## Planned files
```
utils/time.ts            IST format/parse/combine, istDateOf, addDaysIst, isSameIstDay
utils/durations.ts       formatDuration, formatClock, waitSeverity, liveSeconds
utils/phone.ts           last4, maskPhone, formatPhoneIN, normalisePhoneInput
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
formatDuration(sec: number|null|undefined): string   // null→"—", <60→"<1m", 725→"12m", 3900→"1h 05m"
formatClock(sec): string                              // "12:05" mm:ss for gate live timers
liveSeconds(baseSec: number, asOf: string | number, nowMs: number, running: boolean): number   // asOf = DTO `asOf` ISO string (or epoch ms); durations render from asOf + useNow (F6, R11)
waitSeverity(sec): 'ok'|'warn'|'critical'             // [R] thresholds 15 / 30 min constants
// phone.ts
last4(phone: string): string            // "4821"
maskPhone(phone: string): string        // "••••••4821" (default for lists where full number not needed)
formatPhoneIN(e164: string): string     // "+91 98765 43210" (TA/Admin views only)
normalisePhoneInput(raw: string): string// strips spaces/dashes/brackets; a 10-digit Indian mobile becomes +91 E.164; otherwise E.164 as typed (same rule as the server, R7)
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
6. `formatDuration`: negative or NaN → `—`; `0 → "<1m"`; `59 → "<1m"`; `60 → "1m"`; `3599 → "59m"`; `3600 → "1h 00m"`; ≥24 h → `"1d 02h"`.
7. `liveSeconds(base, asOf, now, running)` = `base + max(0, (now − asOf)/1000)` when `running` else `base`; never negative.
8. `last4` returns the last four digits ignoring non-digits; fewer than 4 digits → all digits; empty → `''`. `maskPhone` never reveals more than the last 4 digits (E4) and never throws on `null/undefined` (returns `—`).
9. `formatPhoneIN` is used only where the DTO provides a full phone (TA/Admin); components rendering `GateVisitDTO` use `phoneLast4` directly through `maskPhone`-style display, never reconstruct a full number.
10. `downloadBlob` creates an object URL, clicks a hidden anchor with `download=filename`, revokes the URL in the next tick, and removes the anchor; `safeFilename` strips path separators and control chars and appends the IST date if the server gave no name (`visits_2026-12-12.csv`); in practice the server always sends `Content-Disposition: attachment; filename="visits_<from>_<to>.csv"` (likewise `metrics_…`, `eod_<date>.csv`, R9), which is used as the name. CSV bytes are used as received (server adds BOM and formula-safe escaping, D26) — the client never re-encodes.
11. `describeApiError` has a total mapping for every `ErrorCode` in root §15 (table-driven test iterates all codes); `5xx/UNKNOWN` messages include `requestId`; messages never echo server `details` that may contain PII. Structured `details` fields are read by the owning feature UI, not interpolated by `describeApiError`: `attemptsRemaining` and `retryAfterSeconds` (auth, R12), the QR error details `{visitId, candidateName, visitDate, slotStart, phoneLast4}` (gate, R3), `INVALID_TRANSITION` `details.reason` (admin anonymise, R14). `IMPORT_HAS_ERRORS` (R7) is in the total code table.
12. `labels.ts` exports a label for **every** member of every enum it covers (exhaustiveness checked by `Record<Enum,string>` typing), and `describeAlert(alert)` returns the toast text per `AlertType` from the typed `AlertDTO.payload` (R11), with no lookups (e.g. `visit_late` with `{candidateName, slotStart}` → "K. Das is late for 10:30"; `passes_full {since, inUse, total}` → "All passes in use (15 of 15) since 11:42"; `pass_not_returned {passNumber}` → "Pass #7 not returned"; `eod_open_items {date, count}` → "End of day: 3 open items"; `unscheduled_arrival {name, phoneLast4}` → "Unscheduled arrival: R. Iyer (..0093)").
13. `cn(...)` = `twMerge(clsx(...))`; used as the shadcn `utils` alias.

## Dependencies
`types/*`, `clsx`, `tailwind-merge`. No date library (Intl only), no DOM except `csv.ts`.

## Edge cases
- Browser lacking `hourCycle` support: pass `hour12:false` and verify midnight shows `00` not `24` (known Chrome quirk with `h24`).
- Phone with country code other than +91 or non-digit junk: `last4` still works; `formatPhoneIN` falls back to raw.
- Names/labels with long text are not truncated here (UI concern).
- `Content-Disposition` with `filename*=UTF-8''…`: decode before `safeFilename`.
- Huge CSV (≤366-day export): handled as a single blob; memory acceptable (<20 MB expected).
- DST: none in IST; fixed `+05:30` offset is safe for `combineIst`.

## Acceptance criteria
1. **Given** `TZ=America/Los_Angeles`, **when** `formatDateTime('2026-12-12T10:30:00+05:30')`, **then** `"12 Dec, 10:30"`.
2. **Given** `3900` seconds, **then** `formatDuration` returns `"1h 05m"`; `null` returns `"—"`.
3. **Given** `"+919876543210"`, **then** `maskPhone` returns `"••••••3210"` and contains no other digits.
4. **Given** a Blob and filename, **when** `downloadBlob` runs in jsdom, **then** an anchor with `download` is clicked and the object URL is revoked.
5. **Given** `ApiError{code:'VERSION_CONFLICT'}`, **then** `describeApiError` returns `action:'reload_entity'` and a message that does not mention internal codes.
6. **Given** `istDateOf(Date.parse('2026-12-11T18:31:00Z'))`, **then** `"2026-12-12"`.

## Out of scope
Server-side CSV generation/escaping (backend), date pickers (shadcn calendar), number/currency formatting, i18n frameworks, telemetry.

## Contract gaps
Resolved: R11. `describeAlert` and the alert text use the typed `AlertDTO.payload`; durations use `asOf` (F6).
