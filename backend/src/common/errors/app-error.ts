import { ERROR_STATUS, type ErrorCode } from './error-codes';

export interface AppErrorOptions {
  message?: string;
  details?: unknown;
  /** Present only for VERSION_CONFLICT: the current resource so the UI can merge. */
  current?: unknown;
  cause?: unknown;
  /** Rare override of the code's default HTTP status (the SNS webhook answers VALIDATION_ERROR with 400). */
  status?: number;
}

/** The only thing services throw. HTTP status is derived from the code, never passed by callers. */
export class AppError extends Error {
  readonly status: number;
  readonly details?: unknown;
  readonly current?: unknown;

  constructor(
    readonly code: ErrorCode,
    opts: AppErrorOptions = {},
  ) {
    super(opts.message ?? code, opts.cause === undefined ? undefined : { cause: opts.cause });
    this.name = 'AppError';
    this.status = opts.status ?? ERROR_STATUS[code];
    this.details = opts.details;
    this.current = opts.current;
  }
}

/** 412 carrying the current resource. */
export const versionConflict = (current: unknown): AppError =>
  new AppError('VERSION_CONFLICT', { message: 'The resource was changed by someone else', current });
