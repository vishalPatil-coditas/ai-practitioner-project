export interface SettingsValue {
  readonly id: 1;
  readonly passNumbers: readonly number[];
  readonly graceMinutes: number;
  readonly retentionMonths: number;
  readonly officeDays: readonly number[];
  readonly officeOpenTime: string;
  readonly officeCloseTime: string;
  readonly endOfDayTime: string;
  readonly passesFullAlertMinutes: number;
  readonly officeName: string;
  readonly officeAddress: string;
  readonly reportingInstructions: string;
  readonly privacyNotice: string;
  readonly inviteSubject: string;
  readonly inviteBody: string;
  readonly cancellationSubject: string;
  readonly cancellationBody: string;
  readonly updatedById: string | null;
  readonly version: number;
  readonly updatedAt: Date;
  /** N = passNumbers.length */
  readonly passTotal: number;
}

/** Visible to every role. No idleLockMinutes (REALTIME-Q2: only GET /auth/me serves it). */
export interface PublicSettings {
  readonly graceMinutes: number;
  readonly passTotal: number;
  readonly officeName: string;
  readonly officeOpenTime: string;
  readonly officeCloseTime: string;
  readonly endOfDayTime: string;
  readonly officeDays: readonly number[];
}
