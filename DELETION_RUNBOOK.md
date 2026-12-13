# Candidate deletion-request runbook (DPDP)

Approved approach: personal data is **anonymised**, not row-deleted; visit history stays for reports without personal data.

## When a candidate asks for their data to be removed
1. **Receive and log** the request (who, when, how verified). Respond within the period HR/Legal set (record the agreed number of days here: ____).
2. **Verify identity** by matching the requester to the candidate's email or phone on file.
3. **Admin** opens Admin and anonymises the candidate (API: `POST /api/v1/admin/candidates/:id/anonymise`). Name, email and phone are wiped; the action is written to the audit log with the Admin's name and a reason.
4. **Confirm** by searching the candidate in Reports: the name shows as anonymised and phone/email are gone. Visit events carry no personal data.
5. **Reply** to the requester that the data has been removed. Note in the log: date, Admin, request reference.
6. Exports already downloaded as CSV are outside the app; ask the TA team to delete any copies they hold.

## Automatic retention
- The retention job anonymises candidates whose last visit is older than the retention period (default 6 months, Settings > Retention).
- Admins can trigger it manually (`POST /api/v1/admin/retention/run`). Run once on a copy of production-shaped data before go-live (dry run still open; needs a server copy).

## Not covered by the app
Backups keep older data until they expire (30 days). Tell requesters that anonymised data leaves backups within that window.
