import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { IfMatch, IfMatchVersion, Idempotent, Roles, created, ok, paged, zodPipe } from '../../../common';
import {
  CreateRequirementBody, EmptyBody, ListRequirementsQuery, UpdateRequirementBody,
  type CreateRequirementInput, type ListRequirementsFilters, type UpdateRequirementInput,
} from '../dto/scheduling.schemas';
import { RequirementsService } from '../services/requirements.service';

/* eslint-disable @typescript-eslint/no-unused-vars -- bodies on `{}` routes are validated only */
@Controller('requirements')
@Roles('ta')
export class RequirementsController {
  constructor(private readonly requirements: RequirementsService) {}

  @Get()
  async list(@Query(zodPipe(ListRequirementsQuery)) q: ListRequirementsFilters) {
    const { items, total } = await this.requirements.list(q);
    return paged(items, total, q);
  }

  @Post()
  @Idempotent()
  async create(@Body(zodPipe(CreateRequirementBody)) body: CreateRequirementInput) {
    const r = await this.requirements.create(body);
    return created(r, `/api/v1/requirements/${r.id}`);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.requirements.get(id);
  }

  @Patch(':id')
  @IfMatch({ required: true })
  @Idempotent()
  update(@Param('id') id: string, @Body(zodPipe(UpdateRequirementBody)) body: UpdateRequirementInput, @IfMatchVersion() version: number) {
    return this.requirements.update(id, body, version);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @Idempotent()
  async archive(@Param('id') id: string, @Body(zodPipe(EmptyBody)) _b: unknown) {
    return ok(await this.requirements.setArchived(id, true));
  }

  @Post(':id/unarchive')
  @HttpCode(200)
  @Idempotent()
  async unarchive(@Param('id') id: string, @Body(zodPipe(EmptyBody)) _b: unknown) {
    return ok(await this.requirements.setArchived(id, false));
  }
}
