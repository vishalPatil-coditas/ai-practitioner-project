const KEY = 'ivm.deviceId';

/** One stable id per browser, sent as X-Device-Id (format ^[A-Za-z0-9-]{8,64}$). */
export function deviceId(): string {
  try {
    const existing = localStorage.getItem(KEY);
    if (existing && /^[A-Za-z0-9-]{8,64}$/.test(existing)) return existing;
    const fresh = crypto.randomUUID();
    localStorage.setItem(KEY, fresh);
    return fresh;
  } catch {
    return 'device-no-storage-0001';
  }
}
