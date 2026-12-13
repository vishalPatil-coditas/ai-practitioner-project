# Open questions: what the build assumes, and who must confirm

Each row shows what the code does today, so a "no change needed" answer costs nothing. Items marked **Decision needed** change the product or carry legal weight.

| # | Question | Build assumption (current behaviour) | Owner | If the answer differs |
|---|---|---|---|---|
| O1 | Pass pool size and numbers | 15 passes, numbered 1–15, editable by Admin in Settings | Facilities | Admin changes it in the UI; no code change |
| O2 | Default grace before Late | 15 minutes, editable in Settings | TA lead | Settings only |
| O3 | Office hours / days | 09:00–19:00, end-of-day 19:30, days editable in Settings | TA lead | Settings only |
| O4 | Does Security record a government ID? | No. No ID data is collected (privacy default) | Security / Legal | **Decision needed.** Adding it means new fields, consent text and DPDP review |
| O5 | One candidate, two requirements, same day | One visit per candidate per day (the second is rejected) | TA lead | **Decision needed.** Two visits per day affects pass counting and the duplicate check |
| O6 | Pull-forward scope | Same requirement, later today, not arrived, not Ready | TA lead | One function to widen (`findPullForwardCandidates`) |
| O7 | Retention period and deletion-request process | 6 months (Settings). Admin can anonymise a candidate on request (audited) | HR / Legal | **Decision needed.** Confirm 6 months; sign off on the written process in `RELEASE_CHECKLIST.md` §5 |
| O8 | Who is told when passes are full, after how long | Alert on the TA dashboard after 15 minutes (Settings) | TA lead | Settings only; email/other recipients would be new work |
| O9 | Invite sender address and branding | Configurable sender; sample text in Settings; placeholder logo | TA / IT | **Decision needed.** Needs a verified SES sender, SPF/DKIM and the licensed logo |
| O10 | Gate device and Wi-Fi reliability | Any modern browser, tablet or PC; paper log is the fallback (offline banner shown) | Facilities / IT | **Decision needed.** If Wi-Fi is unreliable, offline storage and sync (not built) would be required |
| O11–O16 | Re-entry, walk-in match, pass lost state, EOD by Security, cancel after arrival, offline | Decided and implemented during the build; see rulings in `task.md` | TA lead | Review the rulings in `task.md`; each is a small change |
| O17 | After retention: delete or anonymise? Audit/email logs? | Candidate personal data is anonymised; visit history is kept without personal data; visit events carry no names or phones | HR / Legal | **Decision needed.** Confirm anonymisation is acceptable |
| O18 | Privacy notice in invites; who may export CSV | Notice text is a Setting included in the invite; CSV export is available to TA and Admin and is audited | Legal / TA lead | Restricting to Admin is a role-policy change |
| O19 | PIN length, lockout, session timeout, auto-lock | 6-digit PIN, lockout after repeated failures, idle lock about 9–10 minutes at the gate, 8 h staff sessions | Security / IT | Constants in config; small change |
| O20–O25 | Invite timing, alert ack, concurrency, jobs, real-time, email provider | Decided: immediate send with retry and throttling; alerts need acknowledgement; optimistic concurrency (If-Match) rejects the second change; database-backed job queue; Socket.IO; SES | Engineering | See rulings in `task.md` |
| O26 | Recovery targets and monitoring | Assumed RPO 24 h / RTO 4 h; health endpoint at `/api/health/ready` | IT | **Decision needed.** Backups and monitoring must be set up in the hosting environment |
| O27 | Market check of off-the-shelf visitor tools | Build proceeded | Product owner | **Decision needed** (build vs. buy), now mostly sunk cost |

## Needed from people, in priority order
1. HR / Legal: O7 and O17 (retention and anonymisation), O18 (privacy notice).
2. IT: O9 (sender domain, SES), O26 (backups, monitoring), O10 (gate device and Wi-Fi).
3. TA lead: O5 (two requirements in one day).
4. Product owner: O27, and the licensed logo.

## Decided by the product owner (2026-12-13)
- **O5:** one visit per candidate per day.
- **O7/O17:** anonymise personal data after retention and keep history (HR/Legal still to confirm 6 months).
- **O18:** TA and Admin may export CSV; every export is audited.
- **O10/O16:** paper log is the offline fallback; no offline storage or sync.

## Sign-offs (2026-12-13)
Approved by the owners: retention 6 months with anonymisation (O7/O17); deletion-request process (O7); privacy notice and CSV export by TA and Admin (O18); no government ID at the gate (O4); gate device and paper fallback (O10/O16); pass count, grace, office hours and one visit per day (O1–O3, O5); build over buy (O27).
**Still waiting on real servers:** invite sender domain and SES (O9), backups and monitoring (O26), HTTPS hosting.
