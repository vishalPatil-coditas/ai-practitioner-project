# Interview & Visitor Management System — Requirements

**Status:** Draft v1 · **Date:** 2026-12-12

## How to read this document

Every requirement and statement is tagged with where it came from:

| Tag | Meaning |
|-----|---------|
| **[C]** Confirmed | Stated in the original problem statement, or decided by the product owner during requirements discussion. |
| **[R]** Recommendation | Proposed by the analyst to fill a gap. Accept, change or reject before build. |
| **[A]** Assumption | Taken as true for now, without confirmation. Must be validated. |
| **[O]** Open | Unresolved. Needs an answer from the product owner, HR, Legal or Security. |

---

## 1. Problem & goals

### 1.1 Problem
- [C] The TA team receives job requirements and schedules candidates for interviews.
- [C] Candidates visit the office on their scheduled day.
- [C] The office has a limited number of visitor passes, so the number of candidates inside at once must be controlled.
- [C] Security records candidate arrivals, entries and exits.
- [C] When a candidate doesn't appear, TA checks with Security whether they're waiting outside and contacts the candidate if needed. If the candidate is confirmed as a no-show, TA contacts the next candidate in the schedule.
- [R] The underlying problem is **coordination**. TA can't see the gate and Security can't see the schedule. Today the gap is bridged with phone calls, and the pass limit turns every delay into a queue.

### 1.2 Goals
1. [C] One centralised, real-time view of the day: scheduled, arrived, waiting outside, inside and left, with timings.
2. [C] Enforce the pass limit for candidates.
3. [C] Give Security a fast, accurate way to record arrival, entry and exit.
4. [C] Support the no-show process: confirm, contact, then pull the next candidate forward.
5. [R] Reduce TA ↔ Security phone calls for routine status questions to near zero.

### 1.3 Non-goals (MVP)
- [C] Tracking interview rounds, feedback or hiring outcomes. The app tracks the **visit only**.
- [C] Managing non-candidate visitors (vendors, guests). Candidates have their own pass pool.
- [C] Multiple office locations. One office only.
- [R] Integration with an ATS or calendar. TA schedules inside this app.

### 1.4 Anti-goals (would count as failure even if it "works")
- [R] Check-in at the gate is slower than the current paper or phone process.
- [R] The dashboard shows stale or wrong counts, so people go back to phoning each other.
- [R] Security ends up making hiring-side decisions, for example admitting unscheduled people.

---

## 2. Decisions log (confirmed during discussion)

| # | Topic | Decision |
|---|-------|----------|
| D1 | Pass pool | [C] Candidates have a dedicated pass pool, separate from other visitors. |
| D2 | Why candidates wait outside | [C] Either no pass is free, **or** the interview panel isn't ready. |
| D3 | Scheduling source | [C] TA schedules inside the new app. It is the single source of truth. |
| D4 | Scale | [C] One office, **100+ candidates per day**. |
| D5 | Who signals "send in" | [C] TA marks the candidate **Ready to admit** in the app. Interviewers do not use the app in the MVP. |
| D6 | No-show rule | [C] The app flags a candidate as **Late** after a configurable grace period. TA confirms **No-show** by hand. |
| D7 | Replacing a no-show | [C] TA **pulls a later-slot candidate forward**. The app suggests who. |
| D8 | Gate identification | [C] **QR code in the invite**, with name or phone search as a fallback. |
| D9 | Invite channel | [C] **Email only**. |
| D10 | Scope of tracking | [C] **Visit only**. No rounds and no outcomes. |
| D11 | Pass tracking | [C] The **pass number is recorded at entry** and marked returned at exit. An end-of-day report lists open items. |
| D12 | Security login | [C] **Individual accounts** (username + PIN or password) on a shared gate device. |
| D13 | Unscheduled arrival | [C] Security records it and alerts TA. **TA decides** whether to add the candidate to today's schedule or turn them away. Security can't admit anyone who isn't scheduled. |
| D14 | Re-entry | [C] Allowed. The candidate is marked **Stepped out** (pass returned) and goes through the normal waiting → admit flow when they come back. |
| D15 | TA/Admin login | [C] **App-managed username/password.** No SSO. |
| D16 | Data retention | [C] Configurable, **default 6 months**. After that, personal data is deleted or anonymised and aggregate statistics are kept. |
| D17 | TA alerts | [C] **Live dashboard plus in-app alerts** (toast, badge and sound). No email alerts. |
| D18 | Reporting | [C] **Date-range history plus CSV export**, with key metrics. |
| D19 | Settings | [C] A separate **Admin** role manages users and settings. |
| D20 | Tech constraints | [C] None. The analyst recommends the stack. |

---

## 3. User roles & permissions

| Role | Who | Can do | Cannot do |
|------|-----|--------|-----------|
| **Admin** [C] | TA lead or ops owner (1–2 people) | Everything TA can do, plus: manage users (TA, Security, Admin), set pass pool size, grace period, retention, office details and email template | — |
| **TA** [C] | TA team members | Manage job requirements; schedule, reschedule and cancel candidates; send and resend invites; mark Ready to admit; confirm No-show; pull candidates forward; decide on unscheduled arrivals; view dashboard and reports; export CSV | Change settings or users |
| **Security** [C] | Gate guards (may be contractors without company email) | View today's gate list; scan QR or search; record arrival, entry (with pass number), exit and stepped-out; record unscheduled arrivals; answer TA's "is X outside?" by looking at the shared view | Schedule candidates, admit unscheduled candidates, change settings, view history beyond today [R] |
| **Candidate** [C] | External | Receives the invite email with QR code. **No login.** | — |

- [R] Interviewers and panel members have no access in the MVP. TA relays panel readiness (D5).
- [R] Every action is recorded against the individual user who performed it (this is why D12 uses individual accounts).

---

## 4. Candidate visit lifecycle

### 4.1 Statuses

| Status | Meaning | Set by |
|--------|---------|--------|
| **Scheduled** | Slot booked; invite sent (or pending) | TA |
| **Late** *(flag, not a separate state)* | The grace period after the slot start has passed and the candidate hasn't arrived | System [C] |
| **Arrived – Waiting outside** | Checked in at the gate; not yet admitted | Security |
| **Ready to admit** *(flag on Waiting or Scheduled)* | TA says the panel is ready; Security should admit once a pass is free | TA [C] |
| **Inside** | Admitted; holds pass #N | Security |
| **Stepped out** | Left temporarily and returned the pass; expected back today | Security [C] |
| **Exited** | Visit finished; pass returned | Security |
| **No-show** | TA confirmed the candidate is not coming | TA [C] |
| **Cancelled** | TA cancelled the slot before the day or time | TA [R] |
| **Rescheduled** | Moved to another date. The old visit closes and a new one is created | TA [R] |
| **Unscheduled arrival – Pending TA** | Someone not on today's list is at the gate | Security [C] |
| **Turned away** | TA declined an unscheduled arrival | TA [C] |

### 4.2 Allowed transitions

```
Scheduled ──(arrive at gate)──▶ Arrived–Waiting ──(admit, pass #)──▶ Inside ──(exit)──▶ Exited
    │                               ▲      │                         │
    │                               │      └──(left before admit)──▶ Exited [R]
    │                               └───────(returns)─── Stepped out ◀┘
    ├──(grace expires)──▶ [Late flag] ──(TA confirms)──▶ No-show
    ├──(TA)──▶ Cancelled
    └──(TA)──▶ Rescheduled (new visit created)

Unscheduled arrival–Pending TA ──(TA adds to today)──▶ Arrived–Waiting
                               └─(TA declines)───────▶ Turned away
```

- [R] **Admit** is allowed only when the candidate is flagged **Ready to admit** and **at least one pass is free**. Both conditions are checked at the moment Security taps Admit.
- [R] A candidate flagged **Late** who then arrives goes to Arrived–Waiting as normal. The Late flag stays on the record for reporting.
- [R] If a candidate marked **No-show** later turns up, TA can undo the No-show, with a logged reason.
- [R] Admin can correct any status or timestamp, with a mandatory reason. The original values are kept in the audit log.

---

## 5. Workflows

### W1. Create job requirement & schedule candidates (TA)
1. [R] TA creates or selects a **job requirement** (title, internal ID, hiring manager or panel as free text).
2. [C] TA adds candidates with an interview date and time slot: name, email, phone, requirement, panel or interviewer name (text) [R], notes [R].
3. [R] For bulk days, TA uploads a **CSV/Excel file** using a downloadable template. The app validates every row and shows errors before importing.
4. [C] The app emails each candidate an invite (W2).

### W2. Invite email (System)
1. [C] Sent by email. Contains date, time, office address, reporting instructions and a **QR code**.
2. [R] The QR code holds a random, unguessable visit token, not personal data. It is valid only for that visit's date.
3. [R] TA can resend the invite. Rescheduling sends a new invite and invalidates the old QR code. Cancelling sends a cancellation email.
4. [R] Bounced or failed emails show on the candidate row so TA can phone them instead.

### W3. Arrival at gate (Security)
1. [C] Security scans the QR code on the gate tablet, or searches today's list by name or phone if there's no code.
2. [R] The scan shows the candidate's name, slot time, requirement and status. Security taps **Mark arrived** and the status becomes Arrived–Waiting.
3. [R] If the QR code is for another date, or was invalidated, the app says so clearly ("Scheduled for 14 Dec", "Invite cancelled") and offers **Record unscheduled arrival**.
4. [C] TA sees the arrival on the dashboard in real time.

### W4. Admit (TA → Security)
1. [C] TA marks the candidate **Ready to admit** once the panel is ready. TA can do this before the candidate arrives [R].
2. [R] Security's screen shows a **ready queue**: candidates who are Arrived and Ready. Each pass that frees up goes to the next candidate in the queue, oldest Ready mark first, then earliest slot time.
3. [C] Security taps **Admit**, enters or picks the **pass number**, and the status becomes Inside.
4. [R] If every pass is in use, Admit is disabled and shows "0 of N passes free".
5. [R] The same pass number can't be held by two people at once.

### W5. Exit / step out (Security)
1. [C] Security records **Exit**. The pass is marked returned and the status becomes Exited.
2. [C] Or Security records **Stepped out**. The pass is returned, and when the candidate comes back they start again at W3, step 2.
3. [R] If the pass is **not returned**, Security records that, and it appears in the end-of-day report.

### W6. Late → No-show → Pull forward (TA)
1. [C] Once *slot start + grace period* passes without an arrival, the app flags the candidate **Late**. TA gets an alert and Security sees the flag on the list.
2. [C] TA checks the live view first (has the candidate arrived but not been matched?). If needed, TA asks Security, who check outside and use **Record unscheduled arrival** or search again.
3. [C] TA phones the candidate outside the app, using the number shown on the candidate's row. [R] TA records the call outcome as a short note ("Running late, ETA 30 min" / "Not reachable" / "Withdrawn").
4. [C] TA confirms **No-show**.
5. [C] The app **suggests candidates to pull forward**: later today, same requirement [R], not yet arrived, ordered by slot time. TA phones them, and if they agree, TA changes their slot time [R]. An optional updated email is sent [R].

### W7. Unscheduled arrival (Security → TA)
1. [C] Security records the name and phone of the person at the gate. TA gets an alert.
2. [C] TA either **adds them to today's schedule**, which makes them Arrived–Waiting (and they then follow W4), or **turns them away**.
3. [R] The app warns TA if a matching candidate exists on another date ("Scheduled 14 Dec — reschedule to today?").

### W8. End-of-day reconciliation (Security / TA)
1. [C] Report of anyone still **Inside** or **Stepped out**, and any **pass not returned**.
2. [R] Security resolves each item (marks exit with the actual time, or marks the pass as lost). Unresolved items carry over as alerts the next morning.
3. [R] Candidates still Scheduled with no arrival and no No-show at day end are listed for TA to close.

### W9. Data retention (System)
1. [C] Once the configured period passes (default 6 months), candidate personal data is deleted or anonymised. Aggregate counts and timings are kept.

---

## 6. Functional requirements

### 6.1 Scheduling (TA)
| ID | Requirement | Tag |
|----|-------------|-----|
| F-S1 | Create, edit and archive job requirements | R |
| F-S2 | Add, edit, reschedule and cancel a candidate visit (name, email, phone, requirement, date, slot, panel text, notes) | C/R |
| F-S3 | Bulk import visits from CSV/Excel with row-level validation and a preview | R |
| F-S4 | Detect duplicates (same email or phone on the same date) and warn | R |
| F-S5 | Day view of the schedule grouped by requirement and time | R |

### 6.2 Invites (System)
| ID | Requirement | Tag |
|----|-------------|-----|
| F-I1 | Send invite email with a QR code on schedule; resend on demand | C |
| F-I2 | Send an updated invite on reschedule (old QR invalidated) and a cancellation email on cancel | R |
| F-I3 | Show delivery status (sent / failed or bounced) per visit | R |
| F-I4 | Admin can edit the email template (office address, instructions) | R |

### 6.3 Gate (Security)
| ID | Requirement | Tag |
|----|-------------|-----|
| F-G1 | Scan QR code with the device camera | C |
| F-G2 | Search today's visits by name or phone (partial match) | C |
| F-G3 | Mark arrived, admit (with pass number), exit, stepped out, pass not returned | C |
| F-G4 | Block admission unless the candidate is Ready to admit and a pass is free | C/R |
| F-G5 | Show a live "passes free: X of N" counter and the ready queue | C/R |
| F-G6 | Record unscheduled arrival (name, phone) | C |
| F-G7 | Any gate action in ≤ 2 taps after a scan or search | R |

### 6.4 Coordination (TA)
| ID | Requirement | Tag |
|----|-------------|-----|
| F-T1 | Mark and unmark Ready to admit | C |
| F-T2 | Late flag raised automatically after the grace period | C |
| F-T3 | Confirm No-show; undo with a reason | C/R |
| F-T4 | Pull-forward suggestions after a No-show | C |
| F-T5 | Log candidate contact notes | R |
| F-T6 | Decide on unscheduled arrivals (add to today / turn away) | C |
| F-T7 | In-app alerts (toast, badge, sound) for arrival, Late, unscheduled arrival, all passes in use | C/R |

### 6.5 Admin
| ID | Requirement | Tag |
|----|-------------|-----|
| F-A1 | Manage users: create, deactivate, reset password or PIN, assign role | C |
| F-A2 | Settings: pass pool size N, valid pass numbers, grace period (minutes), retention period, office hours | C/R |
| F-A3 | Correct a status or timestamp with a mandatory reason (audited) | R |
| F-A4 | View the audit log | R |

### 6.6 Reporting
| ID | Requirement | Tag |
|----|-------------|-----|
| F-R1 | Date-range history of visits with filters (date, requirement, status) | C |
| F-R2 | Metrics: scheduled, arrived, no-show rate, late rate, average and max wait outside, average time inside, peak passes in use | C/R |
| F-R3 | CSV export of the filtered list and metrics | C |
| F-R4 | End-of-day reconciliation report (W8) | C |

---

## 7. Dashboard

### 7.1 TA live dashboard (today) [C]
```
┌─────────────────────────────────────────────────────────────────────────┐
│ Today · Sat 12 Dec        Passes in use: 11 / 15        🔔 3 alerts    │
├──────────┬─────────┬──────────────┬─────────┬────────────┬─────────────┤
│Scheduled │ Arrived │ Waiting out  │ Inside  │ Left       │ No-show/Late│
│   112    │   64    │   7 (3 ready)│   11    │   46       │  5 / 4      │
├──────────┴─────────┴──────────────┴─────────┴────────────┴─────────────┤
│ [Filter: requirement ▾] [status ▾] [search…]                           │
│ Name        Req        Slot   Arrived Status          Wait   Pass Act. │
│ A. Sharma   Java Sr    10:00  09:48   Inside          —      #4   …    │
│ R. Iyer     QA         10:30  10:21   Waiting ●Ready  12m    —    …    │
│ K. Das      Java Sr    10:30  —       Scheduled ⚠Late —      —    …    │
└─────────────────────────────────────────────────────────────────────────┘
```
- [C] Counters for scheduled, arrived, waiting outside, inside, left and no-show, with **timings** per candidate: slot, arrived, admitted, exited, wait outside, time inside.
- [R] Passes in use versus the limit, shown prominently.
- [R] Alerts panel: Late, unscheduled arrival, all passes in use for more than X minutes, pass not returned.
- [R] Updates in real time, with no manual refresh.

### 7.2 Security gate screen (tablet) [C/R]
- Large **Scan QR** button, a search box and the "passes free X of N" counter.
- Tabs: **Ready queue** · **Waiting outside** · **Inside** · **Expected next hour**.
- Late candidates highlighted, so Security can spot them outside when TA asks.

---

## 8. Non-functional requirements

| ID | Area | Requirement | Tag |
|----|------|-------------|-----|
| N1 | Real-time | Status changes visible on all open screens within **≤ 3 seconds** | R |
| N2 | Gate speed | Scan-to-arrived in **≤ 5 seconds** on a mid-range tablet | R |
| N3 | Consistency | Pass allocation is atomic. Two guards admitting at once can never exceed N or reuse a pass number | R |
| N4 | Capacity | Comfortably handles 300 visits/day and 30 concurrent users (3× current peak) | R |
| N5 | Availability | 99.5% during office hours. If the app or network is down at the gate, Security falls back to a paper log and back-enters times later; back-entered times are flagged | R |
| N6 | Security | HTTPS only; hashed passwords; account lockout after repeated failures; session timeout; role-based access enforced on the server | R |
| N7 | Audit | Every status change records who, when, old → new value and device | R |
| N8 | Privacy | Collect only name, email and phone (no ID numbers or photos in the MVP); retention job per D16; align with India's DPDP Act 2023 (purpose limitation, deletion on request) | C/R |
| N9 | Devices | Gate: tablet or phone browser with a camera. TA and Admin: desktop browser. Latest Chrome or Edge | R |
| N10 | Time | All times in the office time zone (IST) | A |
| N11 | Backup | Daily database backups, kept 30 days; restore tested | R |
| N12 | Usability | Gate screen usable by non-technical staff after 10 minutes of training; large touch targets | R |

---

## 9. Edge cases

| # | Scenario | Handling | Tag |
|---|----------|----------|-----|
| E1 | Candidate arrives very early (e.g. 2 h before slot) | Mark arrived as normal; they wait outside until TA marks them Ready | R |
| E2 | QR code is for a different date or was cancelled | Clear message; offer to record an unscheduled arrival | R |
| E3 | Candidate lost the email / has no phone | Search by name or phone | C |
| E4 | Two candidates with the same name | Search results show phone (last 4 digits), requirement and slot to tell them apart | R |
| E5 | All passes in use and several candidates are Ready | Ready queue order; alert TA if passes have been full for more than X minutes | R |
| E6 | Security forgets to record exit | End-of-day report; Security or Admin corrects with the actual time and a reason | C/R |
| E7 | Pass lost or not returned | Marked "not returned"; pass number blocked until Admin clears it | R |
| E8 | Admin lowers N while more people than the new N are inside | Allowed; admissions are blocked until the count falls below the new N | R |
| E9 | No-show candidate turns up later | TA undoes the No-show with a reason, then the normal flow continues | R |
| E10 | Candidate scheduled for two requirements on the same day | See open question O5 | O |
| E11 | Gate device offline | Paper fallback; back-entry with flagged timestamps (N5) | R |
| E12 | Candidate leaves before being admitted | Security marks Exited from Waiting; recorded as "left before admit" | R |
| E13 | Pulled-forward candidate can't come earlier | TA leaves their slot unchanged and tries the next suggestion | R |
| E14 | Invite email bounces | Delivery-failed flag on the row; TA phones the candidate | R |
| E15 | Guard's shift changes mid-day | Each guard logs in and out on the shared device; actions are attributed per user | C/R |

---

## 10. MVP scope

### In MVP
- Roles: Admin, TA, Security (§3)
- Job requirements and scheduling, including bulk CSV/Excel import (W1)
- Email invites with QR code; resend, reschedule and cancel emails (W2)
- Gate app: scan or search, arrive, admit with pass number, exit, stepped out, unscheduled arrival (W3–W5, W7)
- Ready-to-admit, Late flag, No-show confirmation, pull-forward suggestions (W4, W6)
- Live TA dashboard and Security gate screen with in-app alerts (§7)
- End-of-day reconciliation (W8)
- History, metrics and CSV export (§6.6)
- Admin settings, user management, audit log, retention job

### Later phases (candidates, not committed) [R]
- SMS or WhatsApp invites and day-of reminders
- Interviewer or panel access to mark "ready" themselves
- Tracking interview rounds
- ATS integration or calendar sync
- Charts and trend analytics
- Self check-in kiosk at reception
- Multiple office locations
- SSO for TA and Admin

### Explicitly out of scope [C]
- Interview feedback, outcomes and hiring decisions
- Non-candidate visitor management

---

## 11. Recommended technology & architecture [R]

### 11.1 Approaches considered
| Option | Trade-off | Verdict |
|--------|-----------|---------|
| **A. Custom web app: single deployable backend + responsive web frontend + one relational DB, real-time push** | Full control over the specific workflow (Ready to admit, Late → No-show, pull forward, pass atomicity); modest build effort | **Recommended** |
| B. Low-code (Power Apps / AppSheet) | Fast to start, but per-user licensing for contractor guards, weak real-time updates and QR scanning, hard to enforce atomic pass allocation | Rejected |
| C. Off-the-shelf visitor management SaaS | Gate logging and passes work out of the box; lacks TA coordination (Ready to admit, no-show → pull forward) | Rejected as the main solution, but **worth a short market check before build** |
| D. Microservices / separate services per module | Unnecessary complexity at 100–300 visits/day | Rejected |

### 11.2 Recommended stack
| Layer | Choice | Why |
|-------|--------|-----|
| Frontend | **React + TypeScript** single-page app, responsive; installable as a PWA on the gate tablet | One UI codebase for desktop (TA) and tablet (gate); in-browser camera QR scanning (e.g. a maintained JS QR library) |
| Backend | **Node.js + TypeScript (NestJS)** modular monolith | Same language end to end; modules map to Scheduling, Gate, Coordination, Reporting, Admin |
| Real-time | **WebSockets (Socket.IO)** or Server-Sent Events | Pushes status changes to every dashboard within seconds (N1) |
| Database | **PostgreSQL** | Transactions and row locks for atomic pass allocation (N3); strong reporting queries |
| Jobs | In-process scheduler (or a DB-backed job queue) | Late-flag checks every minute, end-of-day report, retention purge |
| Email | Managed transactional email service (e.g. AWS SES / SendGrid) | Deliverability and bounce webhooks (F-I3) |
| Hosting | Single cloud region close to the office (e.g. AWS Mumbai): one container service + managed PostgreSQL + daily backups | Low operational load for a small team |
| Auth | App-managed accounts (D12, D15): bcrypt/argon2-hashed password or PIN, server-side sessions, role guards | No SSO dependency |

*If the build team is stronger in Python or Java, swap the backend for Django or Spring Boot. The architecture stays the same.*

### 11.3 High-level architecture
```
 TA / Admin (desktop browser)      Security (gate tablet, PWA + camera)
            │  HTTPS + WebSocket                │
            └───────────────┬───────────────────┘
                            ▼
              ┌───────────────────────────────┐
              │  Web app / API (modular monolith)
              │  Scheduling · Invites · Gate ·  │
              │  Coordination · Reporting ·     │
              │  Admin · Audit · Realtime hub   │
              │  Scheduled jobs: late flag,     │
              │  end-of-day, retention purge    │
              └──────┬──────────────────┬──────┘
                     ▼                  ▼
              PostgreSQL           Email service ──▶ Candidate inbox (QR)
           (visits, passes,         (bounce webhook back to API)
            audit log, users)
```

### 11.4 Core data entities (high level)
- **User** (role: Admin / TA / Security, active flag)
- **JobRequirement** (title, internal ID, panel text, active)
- **Candidate** (name, email, phone)
- **Visit** (candidate, requirement, date, slot, status, flags: late / ready, QR token, invite status)
- **VisitEvent** (visit, event type, timestamp, user, notes). This is the source of all timings and the audit trail.
- **Pass** (number, state: free / in use / not returned, current visit)
- **Settings** (pass pool size, grace period, retention, office hours, email template)

---

## 12. Open questions

| # | Question | Owner | Why it matters |
|---|----------|-------|----------------|
| O1 | What is the candidate pass pool size (N) and the list of pass numbers? | Admin / Facilities | Initial configuration |
| O2 | What should the default grace period before flagging Late be (minutes)? | TA lead | Drives alert noise versus speed |
| O3 | Office hours and working days? | TA lead | Scheduling validation, end-of-day job time |
| O4 | Does Security need to record or verify a government ID? (Currently excluded for privacy) | Security / Legal | Adds data collection and DPDP obligations |
| O5 | Can one candidate have interviews for two requirements on the same day? If so, is it one visit or two? | TA lead | Data model and pass counting |
| O6 | Should pull-forward suggestions be limited to the same requirement, or cover any requirement with the same panel? | TA lead | Suggestion logic |
| O7 | Confirm the 6-month retention default with HR or Legal, and the process for a candidate's deletion request | HR / Legal | Compliance |
| O8 | Who should be told when passes are full for a long time, and after how many minutes? | TA lead | Alert configuration |
| O9 | Sender address and branding for invite emails? | TA / IT | Email setup and deliverability (SPF/DKIM) |
| O10 | What device(s) will the gate use, and is Wi-Fi coverage at the gate reliable? | Facilities / IT | Offline fallback design (N5) |

### 12.1 Raised by the build-readiness review (2026-12-12)

| # | Question | Owner | Why it matters |
|---|----------|-------|----------------|
| O11 | When a candidate steps out, is **Ready to admit** cleared, so TA must mark them ready again when they return? | TA lead | Re-entry rule (D14, W5.2) and the admit check (§4.2) |
| O12 | When Security uses **Record unscheduled arrival** for someone already on today's list (W6.2), how is it matched to the existing visit? W7.3 only checks other dates. | TA lead | Avoids duplicate visits and wrong dashboard counts |
| O13 | Does a pass need a **lost / blocked** state (W8.2, E7)? Today §11.4 has only free, in use and not returned. Who clears it: Security or Admin? | Admin / Facilities | Pass data model, and how "passes free X of N" is counted (E8) |
| O14 | Can Security resolve end-of-day items (mark exit with the actual time, mark a pass lost), and see items carried over from earlier days? §3 limits Security to today, and E6 / F-A3 give corrections to Admin. | Security / TA lead | Role permissions for W8 |
| O15 | Can a visit be cancelled after the candidate has arrived? And what does the dashboard's **Left** counter include: Exited only, or also left before admit (E12) and Stepped out? | TA lead | Status transitions (§4.2) and dashboard counts (§7.1) |
| O16 | If the gate loses its connection, must the app keep working and sync later, or is the paper log (N5) the only fallback? | Facilities / IT | Whether the PWA needs offline storage and sync |
| O17 | After the retention period, is personal data **deleted or anonymised**? Does this also cover names and phone numbers in the audit log and email logs? | HR / Legal | Schema design (Candidate vs Visit vs VisitEvent) and DPDP compliance (N8) |
| O18 | Does the invite email need a privacy notice? Who may export CSV files containing personal data: all TA users or Admin only? | Legal / TA lead | DPDP compliance (N8) and export permissions (F-R3) |
| O19 | Security values for N6: PIN length, lockout threshold, session timeout, and auto-lock on the shared gate device? | Security / IT | Login and session design (D12) |
| O20 | When is an invite sent: as soon as the visit is saved, or in a batch? What is the retry policy for failed sends, and are there sending limits for bulk imports of 100+ rows? | TA lead / IT | Invite job design (F-I1, F-S3) |
| O21 | Do alerts need to be acknowledged, and do they repeat until someone does? | TA lead | Alert design (F-T7) |
| O22 | When two TA users edit the same visit, or the same QR code is scanned twice at once, should the app reject the second change or let the last one win? | Engineering / TA lead | Concurrency rules beyond pass allocation (N3) |
| O23 | Background jobs: in-app scheduler or a database-backed queue? An in-app scheduler runs the Late and end-of-day jobs twice if a second instance is added. | Engineering | Job design (§11.2) |
| O24 | Real-time: Socket.IO or Server-Sent Events? Will the backend ever run more than one instance (which needs a message broker such as Redis)? | Engineering | Real-time design (N1, §11.2) |
| O25 | Email provider: AWS SES or SendGrid? The bounce webhook needs a public, signature-verified endpoint. | IT / Engineering | Email setup and delivery status (F-I3) |
| O26 | What are the recovery targets after an outage: maximum data loss (RPO) and maximum downtime (RTO)? What monitoring of the app itself is needed? | IT | Hosting, backups (N11) and availability (N5) |
| O27 | Will the short market check of off-the-shelf visitor management tools (§11.1, option C) be done before the build starts? | Product owner | Confirms the build-vs-buy decision |

## 13. Assumptions

| # | Assumption | Tag |
|---|------------|-----|
| A1 | All interviews are in person at the office; remote interviews are not tracked | A |
| A2 | The office runs in a single time zone (IST) | A |
| A3 | Passes are physical, numbered cards that Security hands out | A |
| A4 | TA phones candidates outside the app (no telephony integration) | A |
| A5 | Candidates have a valid email address at scheduling time | A |
| A6 | Interface language is English | A |

---

## 14. Decisions from build-readiness Q&A (2026-12-12)

These close the open questions below. Tag [C]: decided by the product owner.

| # | Closes | Decision |
|---|--------|----------|
| D21 | O5 / E10 | [C] **One visit per candidate per day.** A second visit for the same email/phone on the same date is blocked by the duplicate check (F-S4). TA notes extra interviews in the panel/notes text. |
| D22 | O11 | [C] **Stepping out clears Ready to admit.** TA must mark the candidate Ready again after they return. |
| D23 | O13 / O14 / E7 | [C] Pass states: **free / in_use / blocked** (blocked reason: not_returned / lost). Blocked passes are not free. Security can mark a pass not returned and resolve **today's** end-of-day items (actual exit time + reason). Only **Admin** can unblock a pass or correct earlier days. |
| D24 | O15 / E12 | [C] **Cancel only while Scheduled.** After arrival, a visit closes via Exit. Dashboard **Left** = Exited + left-before-admit (shown as a sub-count); Stepped out is counted separately. |
| D25 | O12 | [C] **Auto-suggest matches** on unscheduled arrival: as Security types a name or phone, matching visits (today and other dates) are suggested. Picking one goes to the normal flow; otherwise an Unscheduled arrival record is created. TA sees possible matches when deciding. |
| D26 | O18 | [C] **All TA and Admin can export CSV**; every export is audited. The invite template includes an editable **privacy notice** block. |
| D27 | O21 | [C] **Alerts need acknowledgement, with no repeat.** An alert stays in the panel with a badge until any TA acknowledges it (shared state, audited). The sound plays once and the toast auto-hides. |
| D28 | O19 | [C] Security: **6-digit PIN**. TA/Admin: **password of 10+ characters**. Lockout after **5 failures for 15 min**. TA/Admin session **8h**. Gate device **auto-locks after 10 min idle** (re-enter PIN). Server-side sessions with an httpOnly, Secure, SameSite cookie. |
| D29 | O23 / O24 | [C] Jobs: **pg-boss** (Postgres-backed queue), covering the Late check (every minute), end-of-day, retention purge and email sends. Real-time: **Socket.IO**, single instance (add the Redis adapter if scaled out). |
| D30 | — | [C] ORM: **Prisma**. Atomic pass allocation uses a conditional UPDATE in a transaction (raw SQL where needed). |
| D31 | O25 / O20 | [C] Email: an **EmailProvider adapter**, AWS SES first (Mailpit locally). Each saved visit queues an invite job, throttled to fit SES rate limits, with 3 retries and exponential backoff. The SES bounce/complaint webhook (via SNS) is signature-verified. |
| D32 | O16 / E11 | [C] **Paper fallback only.** The PWA shows an "Offline: use paper log" banner and blocks actions. Back-entered events are flagged. No offline sync in the MVP. |
| D33 | — | [C] Frontend: **Vite + React + TypeScript**, React Router, TanStack Query, Tailwind + shadcn/ui, React Hook Form + Zod, socket.io-client, a maintained QR scanner library, vite-plugin-pwa. |
| D34 | O1 / O2 / O3 / O8 | [C] Placeholder defaults, all editable by Admin: pass pool **N=15** (passes 1–15), grace period **15 min**, office hours **Mon–Sat 09:00–19:00 IST**, end-of-day job at **19:30 IST**, "passes full" alert after **15 min** to all TA users. |
| D35 | — | [C] Specs: a **SPEC.md in every source folder**, using the same sections: Purpose · Requirements traced · Data / API contracts · Business rules · Events · Edge cases · Acceptance criteria · Out of scope. |

### Decisions from QA open-question review (2026-12-13)

These close the 162 open questions found by QA in the module `test-cases.md` files. Tag [C]: decided by the product owner. The full text of each rule, and the row-level decisions (`GATE-Q1` … `REALTIME-Q13`), are in `product-decisions.md`; the R-numbers below are its global rules.

| # | Closes | Decision |
|---|--------|----------|
| D36 | R1 / R3 | [C] **Order of checks and `If-Match`.** Every request is checked in a fixed order (session, device id, role, unknown id, missing `If-Match`, validation, stale version, business rule). `If-Match` must be `"<n>"` or `W/"<n>"`; missing → 428, malformed → 422, stale → 412. See `product-decisions.md` R1, R3. |
| D37 | R2 / O22 | [C] **Strict validation.** Unknown keys in a request body → 422; unknown query parameters are ignored; a malformed id in the path → 404; text fields are trimmed and whitespace-only counts as empty. Concurrency stays **optimistic locking** (O22). See R2. |
| D38 | R4 | [C] **Lists.** Default 25 per page, maximum 100 (audit and report feeds: 50 / 200); bad paging values → 422; a page past the end is empty; descending sort is `-field`; empty values sort last in both directions. See R4. |
| D39 | R5 | [C] **A save that changes nothing** returns the current data and writes no new version, audit row or event. See R5. |
| D40 | R6 | [C] **Rate limits.** 300/min per user by default, 20/min per IP for login, 120/min for gate scan and search, 10/min for sensitive writes, 6/min shared across the three CSV exports, 60/min for admin routes. A throttled request is not a failed login and is not audited. See R6. |
| D41 | R7 / AUDIT-Q12 | [C] **What is audited.** Successful changes and security events (failed login, lockout, unlock, device mismatch, session revoked or locked). Not audited: refused or failed business requests, requests rejected while locked, CSRF rejections. See R7. |
| D42 | R8 / AUTH-Q10 | [C] **Device id.** Format `^[A-Za-z0-9-]{8,64}$`. Required for Security; for TA and Admin a malformed value is ignored. A device mismatch is 401 and the real session is kept, but it is audited. See R8. |
| D43 | R9 | [C] **Phone numbers (MVP: India only).** A 10-digit mobile starting 6–9, optionally prefixed `+91`, `0091` or `0`; stored as `+91…`. Anything else is rejected, in the UI and the API. To be confirmed with the TA lead. See R9. |
| D44 | R10 | [C] **Duration display.** Rounded to the nearest minute (`36m`, `1h 12m`, `<1m`); seconds are never shown. See R10. |
| D45 | R11 | [C] **QA tooling on staging only, never production:** run or reset a job, seed past visits, short idle-lock and session presets, mail fault injection, a signed-SNS tool, and a clock switch. See R11. |
| D46 | R12 | [C] **Response time.** Anything driven by a background job appears on screen within **2 minutes** of its threshold; the first invite email within 2 minutes of saving; a 100-row import fully sent within 10 minutes. See R12. |
| D47 | AUDIT-Q14 / O17 | [C] **Staff names in audit rows** are read at read time; once a staff user is anonymised, old rows show **"Former user"**. Needs Legal confirmation under O17. See AUDIT-Q14. |
| D48 | AUDIT-Q13 | [C] **Audit reasons:** a hint "Don't enter phone numbers or emails" under every free-text reason, and the server masks email- and phone-like values. Needs Legal confirmation. See AUDIT-Q13. |
| D49 | USERS-Q5 / USERS-Q7 | [C] **Self-actions are blocked.** An Admin cannot reset, deactivate or change the role of their own account (409 `SELF_ACTION`); the last-active-Admin protection stays. See USERS-Q5. |
| D50 | AUTH-Q14 / USERS-Q10 / AUTH-Q2 | [C] **Sessions end on risky changes.** A role change revokes that user's sessions; changing a credential signs out the user's other devices. See AUTH-Q14, AUTH-Q2. |
| D51 | COORD-Q1 | [C] **Pull-forward default slot** is "now rounded up to the next 5 minutes", never earlier than now (not the vacated slot); if that is not earlier than the current slot the action is disabled with a reason. See COORD-Q1. |
| D52 | REPORTING-Q11 | [C] **Walk-ins are never rows in the dashboard visit table**; they have their own Unscheduled section, so the Scheduled tile and its list agree. See REPORTING-Q11. |
| D53 | COORD-Q12 / ADMIN-Q2 | [C] **"Passes full" alert minutes** are editable by Admin as an integer **1–240** (default 15), under Settings → Alerts & operations. The clock runs from the last change of any pass. See COORD-Q12, ADMIN-Q2. |
| D54 | ADMIN-Q11 | [C] **Idle-lock time** stays environment-only (10 min, D28); it is not editable by Admin in the MVP. See ADMIN-Q11. |
| D55 | ADMIN-Q3 | [C] **Privacy notice** is required in the Settings form and the API (D26). See ADMIN-Q3. |
| D56 | REALTIME-Q11 / REALTIME-Q1 | [C] **Lock is Security-only** (the shared gate device); a locked session stays connected for lock notices only. See REALTIME-Q11, REALTIME-Q1. |
| D57 | SCHED-Q6 | [C] **Duplicate protection by phone** is enforced in the database (one visit per phone per day, D21), so two parallel saves cannot both succeed. See SCHED-Q6. |
| D58 | ADMIN-Q14 | [C] **Anonymised people stay anonymised:** a later visit with the same email or phone creates a new candidate record. See ADMIN-Q14. |

Still open: O4 (ID verification: excluded for now), O6 (pull-forward: same requirement only, per W6.5), O7 / O17 (retention: **anonymise** personal fields in Candidate, Visit, VisitEvent notes and email logs; keep aggregates, pending Legal; D47 and D48 add the "Former user" label and reason masking, also pending Legal), O9 (sender address), O10 (gate device), O22 (concurrency: closed, **optimistic locking with a version column; reject the stale write**, see D37), O26 (RPO 24h / RTO 4h [R]), O27 (market check). O17 (staff names in the audit log) is answered by D47 and still needs Legal confirmation.
