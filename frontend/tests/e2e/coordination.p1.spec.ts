// Coordination: P1 cases at UI and UI+API level from backend/src/modules/coordination/test-cases.md (IDs there are TC-COO-nnn).
// The pure API-level cases (and every P2/P3 case) are covered by the backend integration tests, not here.
//
// Cases that need UI that is not built yet (contact notes, alert type filter / History tab / toasts / sound, the three-tab
// walk-in resolution, the pull-forward invite checkbox), two TAs at once, or clock control are listed as `test.fixme`
// with the FCO task from frontend/src/features/coordination/tasks.md, so every P1 case stays visible.
//
// Needs the backend on :3000 and Vite on :5173 (see playwright.config.ts). Each test seeds its own visits; a late case waits
// for the late-check job (up to ~2 minutes) the way flow-b.spec.ts does.
import { test, expect, type Page } from '@playwright/test';
import { seedCoord, signIn, istDate, laterSlotIsFuture, lateSlotIsPast, type Coord } from './helpers/coordination';

const todo = (title: string) => test.fixme(title, async () => { /* not built / not automatable yet */ });

const rowOf = (page: Page, name: string) => page.getByRole('row', { name: new RegExp(name) });
const bell = (page: Page) => page.getByRole('button', { name: /^Alerts, \d+ unacknowledged/ });
const taDashboard = async (page: Page, c: Coord) => { await signIn(page, c.ta.username, c.ta.secret, /\/dashboard/); };
const needsLate = () => test.skip(!lateSlotIsPast(), 'a 10:00 slot is only Late after ~11:00 IST');
const needsLater = () => test.skip(!laterSlotIsFuture(), 'needs a later slot today (before 22:00 IST)');
async function waitLate(page: Page, name: string) {
  await expect(rowOf(page, name).getByRole('button', { name: 'No-show…' })).toBeVisible({ timeout: 120_000 });
}
async function confirmNoShow(page: Page, name: string) {
  await rowOf(page, name).getByRole('button', { name: 'No-show…' }).click();
  await page.getByRole('button', { name: 'Confirm no-show' }).click();
  await expect(rowOf(page, name).getByRole('button', { name: 'Undo no-show' })).toBeVisible();
}

test.describe('1. Ready to admit (F-T1)', () => {
  let c: Coord;
  test.beforeAll(async () => { c = await seedCoord(); });

  test('TC-COO-001: TA marks a scheduled visit ready from the dashboard row', async ({ page }) => {
    needsLater();
    const rq = await c.requirement('Ready');
    const v = await c.visit({ label: 'Tcoo001', hh: '23', requirementId: rq.id });
    await taDashboard(page, c);
    const row = rowOf(page, v.name);
    await row.getByRole('button', { name: 'Mark ready' }).click();
    await expect(row.getByText('Ready to admit')).toBeVisible();
    await expect(row.getByRole('button', { name: 'Unmark ready' })).toBeVisible();
  });

  todo('TC-COO-002: Ready shows in the gate Ready queue within 3 s — needs the gate Ready-queue UI under test (covered by gate specs, TC-G-100)');

  test('TC-COO-004: Unmark ready then mark again', async ({ page }) => {
    needsLater();
    const rq = await c.requirement('Unready');
    const v = await c.visit({ label: 'Tcoo004', hh: '23', requirementId: rq.id });
    await c.taReady(v.id);
    await taDashboard(page, c);
    const row = rowOf(page, v.name);
    await expect(row.getByText('Ready to admit')).toBeVisible();
    await row.getByRole('button', { name: 'Unmark ready' }).click();
    await expect(row.getByText('Ready to admit')).toBeHidden();
    await row.getByRole('button', { name: 'Mark ready' }).click();
    await expect(row.getByText('Ready to admit')).toBeVisible();
    // Gate-queue ordering after re-mark (X behind Y) needs the gate tablet and is covered by the gate specs.
  });

  todo('TC-COO-007: Ready on stepped-out shows a disabled button with a hint; no control for inside/exited/no-show/cancelled — needs FCO-7 (permissions matrix, stepped-out disabled Ready hint)');

  test('TC-COO-009: Ready set before arrival persists when the guard marks the candidate arrived', async ({ page }) => {
    needsLater();
    const rq = await c.requirement('Prearrive');
    const v = await c.visit({ label: 'Tcoo009', hh: '23', requirementId: rq.id });
    await c.taReady(v.id);
    await taDashboard(page, c);
    await c.guardArrive(v.id);
    const row = rowOf(page, v.name);
    await expect(row.getByText('Waiting outside')).toBeVisible({ timeout: 15_000 });
    await expect(row.getByText('Ready to admit')).toBeVisible();
    await expect(row.getByRole('button', { name: 'Unmark ready' })).toBeVisible();
  });

  test('TC-COO-010: Ready is cleared when a ready late visit is confirmed no-show', async ({ page }) => {
    needsLate();
    test.setTimeout(150_000);
    const rq = await c.requirement('Readyclear');
    const v = await c.visit({ label: 'Tcoo010', hh: '10', requirementId: rq.id });
    await c.taReady(v.id);
    await taDashboard(page, c);
    await waitLate(page, v.name);
    await expect(rowOf(page, v.name).getByText('Ready to admit')).toBeVisible();
    await confirmNoShow(page, v.name);
    await expect(rowOf(page, v.name).getByText('Ready to admit')).toBeHidden();
    await expect(rowOf(page, v.name).getByRole('button', { name: /ready/i })).toHaveCount(0);
    // (a) admit, (b) step-out and (c) left-before-admit clearing need the gate flow and are covered by the gate specs.
  });
});

test.describe('2. Late flag (F-T2, job `late-check`)', () => {
  let c: Coord;
  test.beforeAll(async () => { c = await seedCoord(); });

  test('TC-COO-020: a visit past slot + grace gets the LATE chip and a late alert', async ({ page }) => {
    needsLate();
    test.setTimeout(150_000);
    const rq = await c.requirement('Late');
    const v = await c.visit({ label: 'Tcoo020', hh: '10', requirementId: rq.id });
    await taDashboard(page, c);
    await waitLate(page, v.name);
    await expect(rowOf(page, v.name).getByText('Late', { exact: true })).toBeVisible();
    await bell(page).click();
    await expect(page).toHaveURL(/panel=alerts/);
    await expect(page.getByRole('complementary', { name: 'Alerts' }).locator('.alert-item', { hasText: v.name })).toBeVisible();
  });

  todo('TC-COO-021: late flag appears at exactly slot + grace, not before — needs clock control (frozen/fake time) for the S+G-1 / S+G+1 boundary');
  todo('TC-COO-023: lowering grace flags on the next run, raising it never un-flags — needs Admin settings changes plus clock control');

  test('TC-COO-025: arriving a late visit keeps the LATE chip and leaves its alert unacknowledged', async ({ page }) => {
    needsLate();
    test.setTimeout(150_000);
    const rq = await c.requirement('Latearrive');
    const v = await c.visit({ label: 'Tcoo025', hh: '10', requirementId: rq.id });
    await taDashboard(page, c);
    await waitLate(page, v.name);
    await c.guardArrive(v.id);
    const row = rowOf(page, v.name);
    await expect(row.getByText('Waiting outside')).toBeVisible({ timeout: 15_000 });
    await expect(row.getByText('Late', { exact: true })).toBeVisible();
    await bell(page).click();
    const item = page.getByRole('complementary', { name: 'Alerts' }).locator('.alert-item', { hasText: v.name });
    await expect(item.getByRole('button', { name: 'Acknowledge', exact: true })).toBeVisible();
  });

  todo('TC-COO-027: editing a late visit to a later slot clears LATE and resolves its alert — needs the slot-edit UI (scheduling) and clock control');
});

test.describe('3. No-show and undo (F-T3, E9)', () => {
  let c: Coord;
  test.beforeAll(async () => { c = await seedCoord(); });

  test('TC-COO-040: a not-late scheduled visit has no No-show action', async ({ page }) => {
    needsLater();
    const rq = await c.requirement('Notlate');
    const v = await c.visit({ label: 'Tcoo040', hh: '23', requirementId: rq.id });
    await taDashboard(page, c);
    const row = rowOf(page, v.name);
    await expect(row.getByRole('button', { name: 'Mark ready' })).toBeVisible();
    await expect(row.getByRole('button', { name: 'No-show…' })).toHaveCount(0);
  });

  test('TC-COO-041: confirm no-show on a late visit shows the candidate and slot, then the status flips', async ({ page }) => {
    needsLate();
    test.setTimeout(150_000);
    const rq = await c.requirement('Noshow');
    const v = await c.visit({ label: 'Tcoo041', hh: '10', requirementId: rq.id });
    await taDashboard(page, c);
    await waitLate(page, v.name);
    await rowOf(page, v.name).getByRole('button', { name: 'No-show…' }).click();
    const dlg = page.getByRole('dialog');
    await expect(dlg.getByText(`Confirm no-show for ${v.name}?`)).toBeVisible();
    await expect(dlg.getByText(/Slot 10:00/)).toBeVisible();
    await dlg.getByRole('button', { name: 'Confirm no-show' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    const row = rowOf(page, v.name);
    await expect(row.getByText('No-show', { exact: true })).toBeVisible();
    await expect(row.getByRole('button', { name: 'Pull someone forward' })).toBeVisible();
    await expect(row.getByText('Ready to admit')).toBeHidden();
    // "Late since HH:mm", the optional note field and the 500/501-char note limit are not in the current sheet.
  });

  todo('TC-COO-045: guard Mark arrived races TA Confirm no-show, exactly one wins — needs two actors at once (guard tablet + TA) and 10x repetition');
  todo('TC-COO-046: guard scanning a no-show QR sees "TA marked no-show" and the walk-in option — needs the gate scan UI (covered by gate specs, TC-G-010)');

  test('TC-COO-048: the Undo no-show button needs a reason of at least 5 trimmed characters', async ({ page }) => {
    needsLate();
    test.setTimeout(150_000);
    const rq = await c.requirement('Undoreason');
    const v = await c.visit({ label: 'Tcoo048', hh: '10', requirementId: rq.id });
    await taDashboard(page, c);
    await waitLate(page, v.name);
    await confirmNoShow(page, v.name);
    await rowOf(page, v.name).getByRole('button', { name: 'Undo no-show' }).click();
    const dlg = page.getByRole('dialog');
    const undo = dlg.getByRole('button', { name: 'Undo no-show' });
    const reason = dlg.getByLabel(/Reason/);
    await expect(undo).toBeDisabled();
    await reason.fill('abcd');
    await expect(undo).toBeDisabled();
    await reason.fill('      ');
    await expect(undo).toBeDisabled();
    await reason.fill('  abcd  ');
    await expect(undo).toBeDisabled();
    await reason.fill('abcde');
    await expect(undo).toBeEnabled();
    await dlg.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    // API boundaries (missing, 3, 4, 501 chars -> 422) are covered by backend integration tests.
  });

  test('TC-COO-049: undo a no-show with a reason, confirm again, undo again', async ({ page }) => {
    needsLate();
    test.setTimeout(150_000);
    const rq = await c.requirement('Undoagain');
    const v = await c.visit({ label: 'Tcoo049', hh: '10', requirementId: rq.id });
    await taDashboard(page, c);
    await waitLate(page, v.name);
    for (let i = 0; i < 2; i++) {
      await confirmNoShow(page, v.name);
      await rowOf(page, v.name).getByRole('button', { name: 'Undo no-show' }).click();
      await page.getByRole('dialog').getByLabel(/Reason/).fill('Arrived at gate');
      await page.getByRole('dialog').getByRole('button', { name: 'Undo no-show' }).click();
      const row = rowOf(page, v.name);
      await expect(row.getByText('Scheduled', { exact: true })).toBeVisible();
      await expect(row.getByText('Late', { exact: true })).toBeVisible(); // late stays true after undo
      await expect(row.getByRole('button', { name: 'No-show…' })).toBeVisible();
    }
  });

  todo('TC-COO-054: history and Admin audit feed show one event each for confirm and undo with actor and reason — needs the visit history drawer on the dashboard and the Admin audit feed UI');
});

test.describe('4. Pull-forward (F-T4, E13)', () => {
  let c: Coord;
  test.beforeAll(async () => { c = await seedCoord(); });

  test('TC-COO-060: suggestions list same-requirement later visits, not ready ones or other requirements', async ({ page }) => {
    needsLate();
    needsLater();
    test.setTimeout(150_000);
    const rq = await c.requirement('Pullsame');
    const other = await c.requirement('Pullother');
    const a = await c.visit({ label: 'Tcoo060a', hh: '10', requirementId: rq.id });
    const b = await c.visit({ label: 'Tcoo060b', hh: '23', requirementId: rq.id });
    const ready = await c.visit({ label: 'Tcoo060c', hh: '22', requirementId: rq.id });
    const d = await c.visit({ label: 'Tcoo060d', hh: '23', requirementId: other.id });
    await c.taReady(ready.id);
    await taDashboard(page, c);
    await waitLate(page, a.name);
    await confirmNoShow(page, a.name);
    await rowOf(page, a.name).getByRole('button', { name: 'Pull someone forward' }).click();
    const dlg = page.getByRole('dialog');
    await expect(dlg.getByText(b.name)).toBeVisible();
    await expect(dlg.getByText(ready.name)).toHaveCount(0);
    await expect(dlg.getByText(d.name)).toHaveCount(0);
  });

  test('TC-COO-066: moving a suggestion forward changes its slot on the dashboard', async ({ page }) => {
    needsLate();
    needsLater();
    test.setTimeout(150_000);
    const rq = await c.requirement('Pullmove');
    const a = await c.visit({ label: 'Tcoo066a', hh: '10', requirementId: rq.id });
    const b = await c.visit({ label: 'Tcoo066b', hh: '23', requirementId: rq.id });
    await taDashboard(page, c);
    await waitLate(page, a.name);
    await confirmNoShow(page, a.name);
    await rowOf(page, a.name).getByRole('button', { name: 'Pull someone forward' }).click();
    const move = page.getByRole('button', { name: /^Move to \d\d:\d\d/ });
    const newTime = /(\d\d:\d\d)/.exec(await move.innerText())![1]!;
    await move.click();
    await expect(page.getByRole('dialog')).toBeHidden();
    const row = rowOf(page, b.name);
    await expect(row).toContainText(newTime);
    await expect(row).not.toContainText('23:00');
  });

  todo('TC-COO-067: "Email updated invite" sends the updated invite only when checked — needs FCO-9 (pull-forward invite checkbox; the sheet always sends notify) and Mailpit');
  todo('TC-COO-068: stale If-Match shows "This candidate was just changed" with refresh — needs two TAs changing the same visit and FCO-6 (conflict message and refetch)');

  test('TC-COO-076: the proposed pull-forward time is rounded up to 5 minutes and never in the past', async ({ page }) => {
    needsLate();
    needsLater();
    test.setTimeout(150_000);
    const rq = await c.requirement('Pullround');
    const a = await c.visit({ label: 'Tcoo076a', hh: '10', requirementId: rq.id });
    await c.visit({ label: 'Tcoo076b', hh: '23', requirementId: rq.id });
    await taDashboard(page, c);
    await waitLate(page, a.name);
    await confirmNoShow(page, a.name);
    const nowParts = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }).formatToParts(new Date());
    const nowMin = Number(nowParts.find((p) => p.type === 'hour')!.value) * 60 + Number(nowParts.find((p) => p.type === 'minute')!.value);
    await rowOf(page, a.name).getByRole('button', { name: 'Pull someone forward' }).click();
    const [, hh, mm] = /(\d\d):(\d\d)/.exec(await page.getByRole('button', { name: /^Move to \d\d:\d\d/ }).innerText())!;
    expect(Number(mm) % 5).toBe(0);
    expect(Number(hh) * 60 + Number(mm)).toBeGreaterThanOrEqual(nowMin);
    expect(`${hh}:${mm}`).not.toBe('10:00'); // never the vacated slot
  });

  todo('TC-COO-079: two TAs pull the same candidate forward at once, one wins, loser sees a conflict — needs two TAs at once');
  todo('TC-COO-083: proposal for a slot 2 min away and for the same minute as the proposed time — needs clock control (frozen time) for the boundary cases');
});

test.describe('5. Contact notes (F-T5)', () => {
  todo('TC-COO-090: log each of the 6 contact outcomes (running_late with ETA) and see them newest first — needs FCO-2 (VisitContactNotes / ContactNoteDialog) and FCO-9 (six spec outcomes)');
  todo('TC-COO-095: note text stays out of history, audit feed and socket frames — needs FCO-2 (contact notes UI) and the history drawer');
});

test.describe('6. Resolving unscheduled arrivals (F-T6, D13, D25)', () => {
  let c: Coord;
  test.beforeAll(async () => { c = await seedCoord(); });
  const resolveFor = (page: Page, name: string) => page.getByText(name).locator('..').getByRole('button', { name: 'Resolve…' });

  todo('TC-COO-113: preselected Link / Add radio by number of matches, confirm disabled when nothing chosen — needs FCO-9 (three resolve-walk-in tabs) and FCO-5 (resolution dialog)');

  test('TC-COO-114: add a walk-in to today as a new waiting visit that is not ready', async ({ page }) => {
    const rq = await c.requirement('Walkadd');
    const name = `Tcoo114 Walk ${c.tag}`;
    await c.walkIn({ name, phone: `96${c.tag}1` });
    await taDashboard(page, c);
    await resolveFor(page, name).click();
    const dlg = page.getByRole('dialog');
    await expect(dlg.getByText(`Resolve ${name}`)).toBeVisible();
    await dlg.getByLabel('Add as a new visit today').selectOption(rq.id);
    await dlg.getByRole('button', { name: 'Add to today' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    const row = rowOf(page, name);
    await expect(row.getByText('Waiting outside')).toBeVisible();
    await expect(row.getByText('Ready to admit')).toBeHidden();
    await expect(row.getByRole('button', { name: 'Mark ready' })).toBeVisible();
  });

  todo('TC-COO-116: adding a phone that already has an active visit pre-selects Link to the existing visit — needs FCO-9/FCO-5 (duplicate-visit handling in the resolution dialog)');

  test('TC-COO-119: link a walk-in to the matching scheduled visit', async ({ page }) => {
    needsLater();
    const rq = await c.requirement('Walklink');
    const phone = `95${c.tag}1`;
    const v = await c.visit({ label: 'Tcoo119', hh: '23', requirementId: rq.id, phone });
    const walk = `Tcoo119 Walk ${c.tag}`;
    await c.walkIn({ name: walk, phone });
    await taDashboard(page, c);
    await resolveFor(page, walk).click();
    const dlg = page.getByRole('dialog');
    const match = dlg.locator('.grow-row', { hasText: v.name });
    await expect(match).toBeVisible();
    await match.getByRole('button', { name: 'Link' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(rowOf(page, v.name).getByText('Waiting outside')).toBeVisible();
  });

  todo('TC-COO-120: linking to a no-show shows "Undo no-show and mark arrived" — needs FCO-5/FCO-9 (link labels per target state)');
  todo('TC-COO-121: linking to a tomorrow visit shows the reschedule banner and "Reschedule to today and mark arrived" — needs FCO-5 (other-date link warning)');

  test('TC-COO-124: turn away a walk-in leaves no visit behind', async ({ page }) => {
    const name = `Tcoo124 Walk ${c.tag}`;
    await c.walkIn({ name, phone: `94${c.tag}1` });
    await taDashboard(page, c);
    await resolveFor(page, name).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Turn away' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByText(name)).toHaveCount(0);
    await expect(rowOf(page, name)).toHaveCount(0);
    // Turn-away reason (300/301 chars) is not in the current sheet.
  });

  todo('TC-COO-127: two TAs resolve the same walk-in at once (add vs turn away) — needs two TAs at once');
  todo('TC-COO-129: after add/link the guard sees Waiting with Admit disabled until TA marks Ready — needs the gate tablet flow (covered by gate specs, TC-G-100)');

  test('TC-COO-132: pending walk-in strip lists the walk-in with a Resolve action and clears when resolved', async ({ page }) => {
    const name = `Tcoo132 Walk ${c.tag}`;
    const phone = `93${c.tag}1`;
    await c.walkIn({ name, phone });
    await taDashboard(page, c);
    const strip = page.getByRole('status').filter({ hasText: /walk-ins? waiting for a decision/ });
    await expect(strip).toContainText(name);
    await expect(strip).toContainText(phone);
    await resolveFor(page, name).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Turn away' }).click();
    await expect(page.getByText(name)).toHaveCount(0);
    // The "..last4" phone mask and "waiting Nm" suffix are not in the current strip.
  });
});

test.describe('7. Alerts (F-T7, D27, D34)', () => {
  let c: Coord;
  test.beforeAll(async () => { c = await seedCoord(); });

  todo('TC-COO-150: visit_arrived info alert with toast and sound, badge unchanged — needs FCO-4 (AlertsListener toast and sound)');
  todo('TC-COO-151: visit_late alert with Log-contact shortcut, one toast and one sound — needs FCO-4 (toast and sound) and FCO-2 (Log contact)');
  todo('TC-COO-152: unscheduled_arrival alert with a Resolve shortcut and toast — needs FCO-3/FCO-4 (alert actions, toast and sound)');
  todo('TC-COO-153: passes_full alert after the threshold, one only — needs a full pass pool, clock control and FCO-4 (toast and sound)');
  todo('TC-COO-154: no repeat passes_full while unresolved, resolved but unacked once a pass frees — needs a full pass pool, job runs over time and FCO-8 (alert titles)');
  todo('TC-COO-157: pass_not_returned alert with Open visit shortcut — needs the gate exit flow and FCO-8 (alert title and Open visit action)');
  todo('TC-COO-159: eod_open_items alert once per date plus carry-over — needs clock control for the end-of-day job and FCO-8 (eod vs carry-over titles)');

  test('TC-COO-160: acknowledging an alert removes its Acknowledge button and lowers the bell count', async ({ page }) => {
    const name = `Tcoo160 Walk ${c.tag}`;
    await c.walkIn({ name, phone: `92${c.tag}1` });
    await taDashboard(page, c);
    await expect(bell(page)).toBeVisible();
    const count = async () => Number(/(\d+) unacknowledged/.exec((await bell(page).getAttribute('aria-label')) ?? '')?.[1] ?? 0);
    await bell(page).click();
    const item = page.getByRole('complementary', { name: 'Alerts' }).locator('.alert-item', { hasText: name });
    await expect(item).toBeVisible();
    const before = await count();
    await item.getByRole('button', { name: 'Acknowledge', exact: true }).click();
    await expect(item.getByRole('button', { name: 'Acknowledge', exact: true })).toHaveCount(0);
    await expect.poll(count).toBeLessThan(before);
    // "Acknowledged by TA-1, HH:mm" for a second TA/Admin needs FCO-3 and two actors.
  });

  test('TC-COO-164: Acknowledge all clears the bell badge', async ({ page }) => {
    await c.walkIn({ name: `Tcoo164 Walk ${c.tag}`, phone: `91${c.tag}1` });
    await c.walkIn({ name: `Tcoo164 Walx ${c.tag}`, phone: `91${c.tag}2` });
    await taDashboard(page, c);
    await bell(page).click();
    const panel = page.getByRole('complementary', { name: 'Alerts' });
    await expect(panel.locator('.alert-item', { hasText: `Tcoo164 Walk ${c.tag}` })).toBeVisible();
    await panel.getByRole('button', { name: 'Acknowledge all' }).click();
    await expect(bell(page)).toHaveAccessibleName('Alerts, 0 unacknowledged');
    // The confirm dialog with the server-side count (and cancel) is not built: needs FCO-3.
  });

  todo('TC-COO-171: one toast and one sound per alert, burst shares one sound, critical differs — needs FCO-4 (AlertsListener toast and sound)');
  todo('TC-COO-173: reconnect/reload shows correct badge and list with no toast or sound for existing alerts — needs FCO-4 (no toast on resync)');
  todo('TC-COO-174: TA-1, TA-2 and Admin see the same alert list while Security gets no alert frames — needs three actors at once and WebSocket frame inspection');
});

test.describe('8. TA dashboard views and real-time effects', () => {
  let c: Coord;
  test.beforeAll(async () => { c = await seedCoord(); });

  test('TC-COO-200: row actions match the visit state (scheduled, late, waiting)', async ({ page }) => {
    needsLate();
    needsLater();
    test.setTimeout(150_000);
    const rq = await c.requirement('Actions');
    const sched = await c.visit({ label: 'Tcoo200s', hh: '23', requirementId: rq.id });
    const waiting = await c.visit({ label: 'Tcoo200w', hh: '23', requirementId: rq.id });
    const late = await c.visit({ label: 'Tcoo200l', hh: '10', requirementId: rq.id });
    await c.guardArrive(waiting.id);
    await taDashboard(page, c);
    await waitLate(page, late.name);
    await expect(rowOf(page, sched.name).getByRole('button', { name: 'Mark ready' })).toBeVisible();
    await expect(rowOf(page, sched.name).getByRole('button', { name: 'No-show…' })).toHaveCount(0);
    await expect(rowOf(page, late.name).getByRole('button', { name: 'Mark ready' })).toBeVisible();
    await expect(rowOf(page, late.name).getByRole('button', { name: 'No-show…' })).toBeVisible();
    await expect(rowOf(page, waiting.name).getByRole('button', { name: 'Mark ready' })).toBeVisible();
    await expect(rowOf(page, waiting.name).getByRole('button', { name: 'No-show…' })).toHaveCount(0);
    // inside, exited, cancelled, rescheduled, stepped-out rows need the gate flow / scheduling actions (FCO-7 permissions matrix).
  });

  test('TC-COO-201: other days are read-only (no row actions), bell still available', async ({ page }) => {
    const rq = await c.requirement('Tomorrow');
    const v = await c.visit({ label: 'Tcoo201', hh: '10', requirementId: rq.id, dayOffset: 1 });
    await taDashboard(page, c);
    await page.getByRole('button', { name: 'Next day' }).click();
    await expect(page).toHaveURL(new RegExp(`date=${istDate(1)}`));
    await expect(rowOf(page, v.name)).toBeVisible();
    await expect(rowOf(page, v.name).getByRole('button')).toHaveCount(0);
    await expect(bell(page)).toBeVisible();
  });

  todo('TC-COO-203: every other screen updates within 3 s after Ready, no-show, undo, pull-forward, note, resolve, ack — needs two TA screens plus the guard tablet and FCO-2 (notes)');
  todo('TC-COO-206: gate tablet reflects each TA action (Ready queue, "TA marked no-show", moved slot, resolved walk-in) — needs the gate tablet flow (covered by gate specs, TC-G-010/100)');
});

test.describe('9. Roles, data scope, audit', () => {
  let c: Coord;
  test.beforeAll(async () => { c = await seedCoord(); });

  test('TC-COO-222: Security cannot open the TA dashboard and has no bell; TA does not stay on /gate', async ({ page, browser }) => {
    await signIn(page, c.guard.username, c.guard.pin, /\/gate/);
    await page.goto('/dashboard?panel=alerts');
    await expect(page).not.toHaveURL(/\/dashboard/);
    await expect(page.getByRole('button', { name: /^Alerts, \d+ unacknowledged/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Mark ready' })).toHaveCount(0);

    const ta = await (await browser.newContext({ timezoneId: 'Asia/Kolkata' })).newPage();
    await signIn(ta, c.ta.username, c.ta.secret, /\/dashboard/);
    await ta.goto('/gate');
    await expect(ta).not.toHaveURL(/\/gate/);
    await ta.context().close();
  });

  todo('TC-COO-231: exactly one history/audit event per mutating action (ready, no-show, undo, pull-forward, note, resolve, ack) — needs the visit history drawer, Admin audit feed UI and FCO-2 (notes)');
});

test.describe('10. Connectivity', () => {
  todo('TC-COO-240: offline disables Ready, no-show, note, resolve and ack with no silent queue, then refetches — needs an offline banner and disabled-when-offline actions on the dashboard (no FCO task yet; see FCO-1 extraction)');
});

test.describe('11. Concurrency — two actors (manual, repeat 10x)', () => {
  todo('TC-COO-250: guard admits a Ready visit while TA un-readies it, never admitted when not ready — needs two actors at once (guard pass picker + TA) and 10x repetition');
});
