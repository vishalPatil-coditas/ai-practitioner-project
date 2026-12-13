/** `%`, `_` and `\` in user input are literal characters in LIKE/ILIKE patterns (REPORTING-Q3, USERS-Q9). */
export const escapeLike = (s: string): string => s.replace(/[\\%_]/g, (m) => `\\${m}`);
