import type { VisitEventType, VisitStatus } from '@prisma/client';

export type VisitOp =
  | 'arrive' | 'admit' | 'exit' | 'step_out' | 'left_before_admit' | 'no_show' | 'no_show_undo' | 'cancel'
  | 'ready_mark' | 'ready_clear' | 'late_flag' | 'pull_forward' | 'correct';

export interface Transition {
  id: string;
  from: VisitStatus;
  to: VisitStatus;
  event: VisitEventType;
}

/** Root §5.1 as data. The only place a status change is declared (R51). T10 (reschedule), T11–T13 (unscheduled) and T15 (correct) are composed elsewhere. */
export const TRANSITIONS: Record<'arrive' | 'admit' | 'exit' | 'step_out' | 'left_before_admit' | 'no_show' | 'no_show_undo' | 'cancel', readonly Transition[]> = {
  arrive: [
    { id: 'T1', from: 'scheduled', to: 'arrived_waiting', event: 'arrived' },
    { id: 'T2', from: 'stepped_out', to: 'arrived_waiting', event: 'arrived' },
  ],
  admit: [{ id: 'T3', from: 'arrived_waiting', to: 'inside', event: 'admitted' }],
  exit: [
    { id: 'T4', from: 'inside', to: 'exited', event: 'exited' },
    { id: 'T14', from: 'stepped_out', to: 'exited', event: 'eod_closed' },
  ],
  step_out: [{ id: 'T5', from: 'inside', to: 'stepped_out', event: 'stepped_out' }],
  left_before_admit: [{ id: 'T6', from: 'arrived_waiting', to: 'exited', event: 'left_before_admit' }],
  no_show: [{ id: 'T7', from: 'scheduled', to: 'no_show', event: 'no_show_confirmed' }],
  no_show_undo: [{ id: 'T8', from: 'no_show', to: 'scheduled', event: 'no_show_undone' }],
  cancel: [{ id: 'T9', from: 'scheduled', to: 'cancelled', event: 'cancelled' }],
};

export const ALL_STATUSES: readonly VisitStatus[] = ['scheduled', 'arrived_waiting', 'inside', 'stepped_out', 'exited', 'no_show', 'cancelled', 'rescheduled'];

export function findTransition(op: keyof typeof TRANSITIONS, from: VisitStatus, opts: { closeOpen?: boolean } = {}): Transition | undefined {
  const list = TRANSITIONS[op];
  const hit = list.find((t) => t.from === from);
  if (hit) {
    // T4 from inside under close-open is still T14 semantics (eod_closed).
    return op === 'exit' && opts.closeOpen ? { ...hit, id: 'T14', event: 'eod_closed' } : hit;
  }
  return undefined;
}

/** `exit` from stepped_out exists only as the EOD close (T14). */
export const isCloseOnly = (t: Transition): boolean => t.id === 'T14';
