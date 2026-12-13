/** Root backend/SPEC.md §4 enum values, hand-transcribed (drift guard against schema.prisma). */
export const ROOT_ENUMS: Record<string, string[]> = {
  Role: ['admin', 'ta', 'security'],
  VisitStatus: ['scheduled', 'arrived_waiting', 'inside', 'stepped_out', 'exited', 'no_show', 'cancelled', 'rescheduled'],
  VisitSource: ['manual', 'import', 'unscheduled'],
  InviteStatus: ['not_applicable', 'pending', 'sent', 'delivered', 'failed', 'bounced', 'complaint'],
  VisitEventType: ['created', 'updated', 'invite_sent', 'invite_failed', 'late_flagged', 'ready_marked', 'ready_cleared', 'arrived', 'admitted', 'stepped_out', 'exited', 'left_before_admit', 'no_show_confirmed', 'no_show_undone', 'cancelled', 'rescheduled', 'pulled_forward', 'contact_noted', 'unscheduled_linked', 'eod_closed', 'corrected'],
  ActorKind: ['user', 'system'],
  PassState: ['free', 'in_use', 'blocked'],
  PassBlockedReason: ['not_returned', 'lost'],
  PassOutcome: ['returned', 'not_returned', 'lost'],
  AlertType: ['visit_arrived', 'visit_late', 'unscheduled_arrival', 'passes_full', 'pass_not_returned', 'eod_open_items'],
  AlertSeverity: ['info', 'warning', 'critical'],
  ContactOutcome: ['running_late', 'not_reachable', 'withdrawn', 'agreed_earlier_slot', 'declined_earlier_slot', 'other'],
  UnscheduledStatus: ['pending_ta', 'added', 'linked', 'turned_away'],
  EmailKind: ['invite', 'updated_invite', 'reschedule', 'cancellation'],
  EmailStatus: ['queued', 'sending', 'sent', 'delivered', 'bounced', 'complaint', 'failed'],
  ImportBatchStatus: ['previewed', 'committed', 'discarded', 'expired'],
};
