import { ALL_STATUSES, TRANSITIONS, findTransition, isCloseOnly } from './visit-state-machine';

describe('visit state machine table', () => {
  const ops = Object.keys(TRANSITIONS) as (keyof typeof TRANSITIONS)[];

  it('every (op × from-status) cell is either one declared transition or undefined', () => {
    for (const op of ops) {
      for (const from of ALL_STATUSES) {
        const declared = TRANSITIONS[op].filter((t) => t.from === from);
        expect(declared.length).toBeLessThanOrEqual(1);
        expect(findTransition(op, from)?.from).toBe(declared[0]?.from);
      }
    }
  });

  it('terminal and cancelled/rescheduled statuses have no outgoing table transition except no_show undo', () => {
    for (const from of ['exited', 'cancelled', 'rescheduled'] as const) {
      for (const op of ops) expect(findTransition(op, from)).toBeUndefined();
    }
    expect(findTransition('no_show_undo', 'no_show')?.to).toBe('scheduled');
  });

  it('T14 (exit from stepped_out) is close-only; T4 under close-open reports eod_closed', () => {
    const t14 = findTransition('exit', 'stepped_out')!;
    expect(isCloseOnly(t14)).toBe(true);
    expect(findTransition('exit', 'inside')!.event).toBe('exited');
    expect(findTransition('exit', 'inside', { closeOpen: true })!.event).toBe('eod_closed');
  });

  it('matches root §5.1 for the named ops', () => {
    const cell = (op: keyof typeof TRANSITIONS, from: Parameters<typeof findTransition>[1]) => { const t = findTransition(op, from); return t && `${t.from}>${t.to}:${t.event}`; };
    expect(cell('arrive', 'scheduled')).toBe('scheduled>arrived_waiting:arrived');
    expect(cell('arrive', 'stepped_out')).toBe('stepped_out>arrived_waiting:arrived');
    expect(cell('admit', 'arrived_waiting')).toBe('arrived_waiting>inside:admitted');
    expect(cell('step_out', 'inside')).toBe('inside>stepped_out:stepped_out');
    expect(cell('left_before_admit', 'arrived_waiting')).toBe('arrived_waiting>exited:left_before_admit');
    expect(cell('no_show', 'scheduled')).toBe('scheduled>no_show:no_show_confirmed');
    expect(cell('cancel', 'scheduled')).toBe('scheduled>cancelled:cancelled');
    expect(cell('cancel', 'arrived_waiting')).toBeUndefined();
  });
});
