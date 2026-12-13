/** Rule 10: keep structured filters, replace free-text `q` by `hasQuery`. No other free text survives. */
export function sanitizeExportFilters(filters: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(filters)) {
    if (v === undefined || v === null) continue;
    if (k === 'q') {
      out.hasQuery = typeof v === 'string' && v.trim().length > 0;
      continue;
    }
    if (typeof v === 'boolean' || typeof v === 'number') out[k] = v;
    else if (typeof v === 'string' && /^[A-Za-z0-9_.:+\-, ]{0,60}$/.test(v) && !v.includes('@')) out[k] = v;
  }
  return out;
}
