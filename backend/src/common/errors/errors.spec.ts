import { AppError, versionConflict } from './app-error';
import { ERROR_STATUS } from './error-codes';

// Root §6.8, hand-transcribed (drift guard).
const ROOT_6_8: Record<number, string[]> = {
  400: ['MALFORMED_REQUEST', 'DEVICE_ID_REQUIRED'],
  401: ['UNAUTHENTICATED', 'INVALID_CREDENTIALS'],
  403: ['FORBIDDEN', 'ACCOUNT_DEACTIVATED', 'CREDENTIAL_CHANGE_REQUIRED', 'WEBHOOK_SIGNATURE_INVALID'],
  404: ['NOT_FOUND', 'QR_UNKNOWN'],
  410: ['IMPORT_EXPIRED'],
  409: ['IMPORT_HAS_ERRORS', 'INVALID_TRANSITION', 'NOT_READY_TO_ADMIT', 'POOL_FULL', 'PASS_IN_USE', 'PASS_BLOCKED', 'VISIT_NOT_TODAY', 'DUPLICATE_VISIT', 'QR_WRONG_DATE', 'QR_INVALIDATED', 'QR_CANCELLED', 'REQUIREMENT_ARCHIVED', 'CODE_TAKEN', 'USERNAME_TAKEN', 'LAST_ADMIN', 'INVITE_NOT_APPLICABLE', 'ALREADY_SCHEDULED_TODAY', 'IDEMPOTENCY_IN_PROGRESS'],
  412: ['VERSION_CONFLICT'],
  422: ['VALIDATION_ERROR', 'IMPORT_INVALID', 'PASS_INVALID', 'BACKDATE_INVALID', 'CORRECTION_INVALID', 'VISIT_DATE_INVALID', 'SLOT_NOT_EARLIER', 'IDEMPOTENCY_KEY_REUSED', 'INVALID_CURSOR'],
  423: ['ACCOUNT_LOCKED', 'SESSION_LOCKED'],
  428: ['PRECONDITION_REQUIRED'],
  429: ['RATE_LIMITED'],
  500: ['INTERNAL_ERROR'],
  503: ['SERVICE_UNAVAILABLE'],
};

describe('error catalogue', () => {
  it('equals root §6.8 as a set of (code, status) pairs', () => {
    const expected = Object.entries(ROOT_6_8).flatMap(([s, codes]) => codes.map((c) => `${c}:${s}`)).sort();
    const actual = Object.entries(ERROR_STATUS).map(([c, s]) => `${c}:${s}`).sort();
    expect(actual).toEqual(expected);
  });

  it('AppError derives status from the code and carries details', () => {
    const e = new AppError('POOL_FULL', { details: { free: 0, total: 15 } });
    expect(e).toMatchObject({ code: 'POOL_FULL', status: 409, details: { free: 0, total: 15 }, message: 'POOL_FULL' });
  });

  it('versionConflict is 412 with current', () => {
    expect(versionConflict({ version: 3 })).toMatchObject({ code: 'VERSION_CONFLICT', status: 412, current: { version: 3 } });
  });
});
