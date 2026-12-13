import { Injectable } from '@nestjs/common';
import type { Candidate } from '@prisma/client';
import { AppError } from '../../../common';
import type { TxClient } from '../../../database';

export interface CandidateInput {
  name: string;
  email: string;
  phone: string; // already E.164
}

@Injectable()
export class CandidatesService {
  /** R8: match by lower-cased e-mail only; latest name/phone win; anonymised rows (null e-mail) never match. */
  async resolve(tx: TxClient, input: CandidateInput): Promise<{ candidate: Candidate; created: boolean; changedFields: string[] }> {
    const email = input.email.toLowerCase();
    const existing = await tx.candidate.findUnique({ where: { email } });
    if (!existing) {
      const candidate = await tx.candidate.create({ data: { name: input.name, email, phone: input.phone } });
      return { candidate, created: true, changedFields: [] };
    }
    const changedFields: string[] = [];
    const data: { name?: string; phone?: string; version?: { increment: number } } = {};
    if (existing.name !== input.name) { data.name = input.name; changedFields.push('candidate.name'); }
    if (existing.phone !== input.phone) { data.phone = input.phone; changedFields.push('candidate.phone'); }
    if (changedFields.length === 0) return { candidate: existing, created: false, changedFields };
    data.version = { increment: 1 };
    const candidate = await tx.candidate.update({ where: { id: existing.id }, data });
    await this.syncVisits(tx, candidate);
    return { candidate, created: false, changedFields };
  }

  /** R12/R86: keep the denormalised phone in sync and bump the version of every visit of the candidate. */
  async syncVisits(tx: TxClient, c: Pick<Candidate, 'id' | 'phone'>): Promise<void> {
    await tx.visit.updateMany({ where: { candidateId: c.id }, data: { phoneE164: c.phone, version: { increment: 1 } } });
  }

  /** PATCH of candidate.email to an address owned by another candidate is rejected (R15). */
  async assertEmailFree(tx: TxClient, email: string, candidateId: string): Promise<void> {
    const other = await tx.candidate.findUnique({ where: { email: email.toLowerCase() }, select: { id: true } });
    if (other && other.id !== candidateId) {
      throw new AppError('VALIDATION_ERROR', { message: 'E-mail belongs to another candidate', details: [{ path: 'candidate.email', message: 'is already used by another candidate' }] });
    }
  }
}
