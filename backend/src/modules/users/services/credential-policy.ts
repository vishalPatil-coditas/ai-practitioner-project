import { Injectable } from '@nestjs/common';
import type { Role } from '@prisma/client';

export interface PolicyResult {
  ok: boolean;
  message?: string;
}

@Injectable()
export class CredentialPolicy {
  /** Security: exactly 6 digits. TA/Admin: 10–128 chars, not trimmed, at least one non-space (AUTH-Q12). */
  validate(role: Role, credential: string): PolicyResult {
    if (role === 'security') return /^\d{6}$/.test(credential) ? { ok: true } : { ok: false, message: 'PIN must be exactly 6 digits' };
    if (credential.length < 10 || credential.length > 128) return { ok: false, message: 'Password must be 10 to 128 characters' };
    if (credential.trim().length === 0) return { ok: false, message: 'Password must contain a non-space character' };
    return { ok: true };
  }
}
