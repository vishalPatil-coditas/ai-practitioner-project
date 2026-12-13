import { getDb } from './db';

/** Reads the visit's QR token straight from SQL (no test-only endpoints). Returns the full `IVM1.<token>` string. */
export async function qrTokenOf(visitId: string): Promise<string> {
  const v = await getDb().visit.findUniqueOrThrow({ where: { id: visitId }, select: { qrToken: true } });
  if (!v.qrToken) throw new Error("visit has no qrToken");
  return `IVM1.${v.qrToken}`;
}
