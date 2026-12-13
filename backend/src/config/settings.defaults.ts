/** D34 defaults, shared by seeds and test factories. B2 extends this folder with AppConfig. */
export const SETTINGS_DEFAULTS = {
  passNumbers: Array.from({ length: 15 }, (_, i) => i + 1),
  graceMinutes: 15,
  retentionMonths: 6,
  officeDays: [1, 2, 3, 4, 5, 6],
  officeOpenTime: '09:00',
  officeCloseTime: '19:00',
  endOfDayTime: '19:30',
  passesFullAlertMinutes: 15,
  officeName: 'Our Office',
  officeAddress: 'Update in Admin → Settings',
  reportingInstructions: 'Please report to the security desk at the main gate and show the QR code in this email.',
  privacyNotice:
    'We collect your name, email and phone number only to manage your interview visit. We keep it for a limited period and then anonymise it.',
  inviteSubject: 'Your interview on {{date}} at {{time}} — {{officeName}}',
  inviteBody:
    'Dear {{candidateName}},\n\nYou are invited for the {{requirementTitle}} interview on {{date}} at {{time}}.\n\n{{officeName}}\n{{officeAddress}}\n\n{{reportingInstructions}}\n\n{{qrImage}}\n\n{{privacyNotice}}',
  cancellationSubject: 'Your interview on {{date}} has been cancelled — {{officeName}}',
  cancellationBody:
    'Dear {{candidateName}},\n\nYour {{requirementTitle}} interview on {{date}} at {{time}} has been cancelled.\n\n{{officeName}}\n{{officeAddress}}\n\n{{privacyNotice}}',
} as const;

/** R15: e2e harness overrides so tests do not depend on the weekday or the grace period. */
export const TEST_SETTINGS_OVERRIDES = {
  graceMinutes: 0,
  officeDays: [1, 2, 3, 4, 5, 6, 7],
} as const;
