import { getDb } from './db';

export async function auditCount(where: { action?: string; entityType?: string; entityId?: string } = {}): Promise<number> {
  return getDb().auditLog.count({ where });
}

export async function auditRows(action?: string) {
  return getDb().auditLog.findMany({ where: action ? { action } : {}, orderBy: { id: 'asc' } });
}

export async function eventsOf(visitId: string) {
  return getDb().visitEvent.findMany({ where: { visitId }, orderBy: { recordedAt: 'asc' } });
}

/** I-pool: in_use ≤ active passes; each in_use pass has a unique holder visit that is inside with that number. */
export async function assertPoolInvariants(): Promise<void> {
  const db = getDb();
  const passes = await db.pass.findMany();
  const inUse = passes.filter((p) => p.state === 'in_use');
  const active = passes.filter((p) => p.active).length;
  if (inUse.length > active) throw new Error(`pool invariant: ${inUse.length} in use > ${active} active`);
  const holders = inUse.map((p) => p.currentVisitId);
  if (holders.some((h) => !h)) throw new Error('pool invariant: in_use pass without holder');
  if (new Set(holders).size !== holders.length) throw new Error('pool invariant: a visit holds two passes');
  for (const p of inUse) {
    const v = await db.visit.findUnique({ where: { id: p.currentVisitId as string } });
    if (!v || v.status !== 'inside' || v.passNumber !== p.number) throw new Error(`pool invariant: pass ${p.number} holder not inside with that pass`);
  }
}
