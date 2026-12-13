import { randomBytes } from 'node:crypto';

export const QR_PREFIX = 'IVM1.';

/** Random 256-bit, base64url, opaque, no PII (W2). */
export function generateQrToken(): string {
  return randomBytes(32).toString('base64url');
}

export const encodeQrPayload = (token: string): string => `${QR_PREFIX}${token}`;

/** Full `IVM1.<token>` or a bare token (R3). Returns null for malformed input. */
export function parseQrPayload(input: string): string | null {
  const raw = input.trim();
  const token = raw.startsWith(QR_PREFIX) ? raw.slice(QR_PREFIX.length) : raw;
  return /^[A-Za-z0-9_-]{16,64}$/.test(token) ? token : null;
}
