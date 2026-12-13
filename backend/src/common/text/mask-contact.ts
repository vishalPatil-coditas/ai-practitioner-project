const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// A run of digits (optionally +, spaces, dashes, dots, parentheses) with at least 7 digits in total.
const PHONE = /\+?\d[\d\s().-]{4,}\d/g;

/** AUDIT-Q13: replace email-like and phone-like substrings with [masked]. */
export function maskContactText(s: string): string {
  return s.replace(EMAIL, '[masked]').replace(PHONE, (m) => (m.replace(/\D/g, '').length >= 7 ? '[masked]' : m));
}
