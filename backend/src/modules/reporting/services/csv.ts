/** P-18: UTF-8 BOM, CRLF, RFC 4180 quoting, formula-injection guard for text cells. */
const E164 = /^\+[0-9]{8,15}$/;
export const CSV_BOM = '\uFEFF';

export function csvText(v: string | null | undefined): string {
  if (v === null || v === undefined || v === '') return '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s) && !E164.test(s)) s = `'${s}`;
  return quote(s);
}

/** Numbers, booleans and pre-formatted timestamps never come from raw user text. */
export function csvRaw(v: string | number | boolean | null | undefined): string {
  if (v === null || v === undefined) return '';
  return quote(String(v));
}

function quote(s: string): string {
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const csvRow = (cells: string[]): string => `${cells.join(',')}\r\n`;
