import { encodeQrPayload, generateQrToken, parseQrPayload, QR_PREFIX } from './qr-token';

describe('QR token', () => {
  it('is random, 256-bit base64url (43 chars) and round-trips with the IVM1. prefix', () => {
    const a = generateQrToken(), b = generateQrToken();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(QR_PREFIX).toBe('IVM1.');
    expect(parseQrPayload(encodeQrPayload(a))).toBe(a);
    expect(parseQrPayload(a)).toBe(a);
  });
  it('rejects malformed input', () => {
    expect(parseQrPayload('IVM1.')).toBeNull();
    expect(parseQrPayload('hello world')).toBeNull();
    expect(parseQrPayload('IVM1.short')).toBeNull();
  });
});
