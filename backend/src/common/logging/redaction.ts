/** Root §10.5 / common §4.12. Request/response bodies are never logged. */
export const REDACT_PATHS = [
  'req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]',
  '*.secret', '*.currentSecret', '*.newSecret', '*.initialCredential', '*.token', '*.qrToken',
  '*.email', '*.toEmail', '*.phone', '*.name', '*.note', '*.notes', '*.panelText',
];

/** Query-string `q` (free-text search) is replaced before it reaches a log line. */
export function redactUrl(url: string): string {
  return url.replace(/([?&]q=)[^&]*/g, '$1[REDACTED]');
}
