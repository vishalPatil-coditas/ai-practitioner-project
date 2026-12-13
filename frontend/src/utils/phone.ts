/** India-only (PD-R9): 10-digit mobile starting 6–9, optional +91 / 0091 / 0 → E.164. */
export function normalisePhone(raw: string): string | null {
  const m = /^(?:\+91|0091|0)?([6-9]\d{9})$/.exec(raw.replace(/[\s-]/g, ''));
  return m ? `+91${m[1]}` : null;
}
