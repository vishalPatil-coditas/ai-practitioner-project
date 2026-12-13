import { Injectable } from '@nestjs/common';
import type { JobRequirement } from '@prisma/client';
import { AppError, Clock, RequestContext, escapeLike, parseSort, versionConflict } from '../../../common';
import { classifyPrismaError, PrismaService, type TxClient } from '../../../database';
import { AuditService } from '../../audit';
import { toRequirementDto, type RequirementDTO } from '../dto/visit.dto';
import type { CreateRequirementInput, ListRequirementsFilters, UpdateRequirementInput } from '../dto/scheduling.schemas';

@Injectable()
export class RequirementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly ctx: RequestContext,
  ) {}

  async list(f: ListRequirementsFilters): Promise<{ items: RequirementDTO[]; total: number }> {
    const where = {
      ...(f.active === 'all' ? {} : { active: f.active === 'true' }),
      ...(f.q ? { OR: [{ code: { contains: escapeLike(f.q), mode: 'insensitive' as const } }, { title: { contains: escapeLike(f.q), mode: 'insensitive' as const } }] } : {}),
    };
    const terms = parseSort(f.sort, ['title', 'code', 'createdAt'], [{ field: 'title', dir: 'asc' }]);
    const orderBy = terms.map((t) => ({ [t.field]: t.dir }));
    const [rows, total] = await Promise.all([
      this.prisma.jobRequirement.findMany({ where, orderBy, skip: (f.page - 1) * f.pageSize, take: f.pageSize }),
      this.prisma.jobRequirement.count({ where }),
    ]);
    return { items: rows.map(toRequirementDto), total };
  }

  async get(id: string): Promise<RequirementDTO> {
    const r = await this.prisma.jobRequirement.findUnique({ where: { id } });
    if (!r) throw new AppError('NOT_FOUND', { message: 'Requirement not found' });
    return toRequirementDto(r);
  }

  async create(input: CreateRequirementInput): Promise<RequirementDTO> {
    const actor = this.ctx.current()?.actor;
    try {
      return await this.prisma.transaction(async (tx) => {
        const r = await tx.jobRequirement.create({
          data: { code: input.code, title: input.title, hiringManager: input.hiringManager ?? null, panelText: input.panelText ?? null, createdById: actor?.kind === 'user' ? actor.id : null },
        });
        await this.audit.record(tx, { action: 'requirement.created', entityType: 'requirement', entityId: r.id, after: { code: r.code, title: r.title, active: true } });
        return toRequirementDto(r);
      });
    } catch (e) {
      if (!(e instanceof AppError) && classifyPrismaError(e).kind === 'unique') throw new AppError('CODE_TAKEN', { message: 'That code is already used' });
      throw e;
    }
  }

  private async lock(tx: TxClient, id: string): Promise<JobRequirement> {
    await tx.$queryRaw`SELECT "id" FROM "JobRequirement" WHERE "id" = ${id}::uuid FOR UPDATE`;
    const r = await tx.jobRequirement.findUnique({ where: { id } });
    if (!r) throw new AppError('NOT_FOUND', { message: 'Requirement not found' });
    return r;
  }

  async update(id: string, input: UpdateRequirementInput, expectedVersion: number): Promise<RequirementDTO> {
    return this.prisma.transaction(async (tx) => {
      const r = await this.lock(tx, id);
      if (r.version !== expectedVersion) throw versionConflict(toRequirementDto(r));
      const next = {
        title: input.title ?? r.title,
        hiringManager: input.hiringManager === undefined ? r.hiringManager : input.hiringManager || null,
        panelText: input.panelText === undefined ? r.panelText : input.panelText || null,
      };
      const changed = (['title', 'hiringManager', 'panelText'] as const).filter((k) => next[k] !== r[k]);
      if (changed.length === 0) return toRequirementDto(r);
      const updated = await tx.jobRequirement.update({ where: { id }, data: { ...next, version: { increment: 1 } } });
      // R86: visits of this requirement change their ETag.
      await tx.visit.updateMany({ where: { requirementId: id }, data: { version: { increment: 1 } } });
      await this.audit.record(tx, { action: 'requirement.updated', entityType: 'requirement', entityId: id, meta: { changedFields: changed } });
      return toRequirementDto(updated);
    });
  }

  async setArchived(id: string, archived: boolean): Promise<RequirementDTO> {
    return this.prisma.transaction(async (tx) => {
      const r = await this.lock(tx, id);
      if (r.active === !archived) return toRequirementDto(r);
      const updated = await tx.jobRequirement.update({
        where: { id },
        data: { active: !archived, archivedAt: archived ? this.clock.now() : null, version: { increment: 1 } },
      });
      await this.audit.record(tx, {
        action: archived ? 'requirement.archived' : 'requirement.unarchived',
        entityType: 'requirement',
        entityId: id,
        before: { active: !archived },
        after: { active: archived ? false : true },
      });
      return toRequirementDto(updated);
    });
  }
}
