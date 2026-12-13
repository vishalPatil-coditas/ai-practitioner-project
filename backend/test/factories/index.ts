import { randomUUID } from 'node:crypto';
import type { Candidate, JobRequirement, Prisma, Role, User } from '@prisma/client';
import { getDb } from '../support/db';

let seq = 0;
const next = () => ++seq;

export async function userFactory(o: Partial<Prisma.UserUncheckedCreateInput> & { role?: Role } = {}): Promise<User> {
  const n = next();
  return getDb().user.create({
    data: {
      username: `user${n}-${randomUUID().slice(0, 6)}`,
      displayName: `User ${n}`,
      role: o.role ?? 'ta',
      credentialHash: 'test-hash-not-verifiable',
      ...o,
    },
  });
}

export async function requirementFactory(o: Partial<Prisma.JobRequirementUncheckedCreateInput> = {}): Promise<JobRequirement> {
  const n = next();
  return getDb().jobRequirement.create({ data: { code: `REQ-${n}-${randomUUID().slice(0, 4).toUpperCase()}`, title: `Requirement ${n}`, ...o } });
}

export async function candidateFactory(o: Partial<Prisma.CandidateUncheckedCreateInput> = {}): Promise<Candidate> {
  const n = next();
  const phone = `+9190000${String(10000 + n).slice(-5)}`;
  return getDb().candidate.create({ data: { name: `Candidate ${n}`, email: `cand${n}-${randomUUID().slice(0, 6)}@example.test`, phone, ...o } });
}

/** Test Settings: grace 0 + all 7 office days come from resetDb(); pass overrides here (R15). */
export async function settingsFactory(patch: Partial<Prisma.SettingsUncheckedUpdateInput>) {
  return getDb().settings.update({ where: { id: 1 }, data: { ...patch, version: { increment: 1 } } });
}

/** A valid `scheduled` visit (constraint-safe). Distinct phones per date keep uq_visit_date_phone happy. */
export async function visitFactory(o: Partial<Prisma.VisitUncheckedCreateInput> = {}) {
  const candidate = o.candidateId ? await getDb().candidate.findUniqueOrThrow({ where: { id: o.candidateId } }) : await candidateFactory();
  const requirementId = o.requirementId ?? (await requirementFactory()).id;
  return getDb().visit.create({
    data: {
      candidateId: candidate.id,
      requirementId,
      visitDate: new Date('2026-12-12T00:00:00Z'),
      slotStart: new Date('2026-12-12T05:30:00Z'),
      phoneE164: candidate.phone,
      qrToken: randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '').slice(0, 11),
      ...o,
    },
  });
}
