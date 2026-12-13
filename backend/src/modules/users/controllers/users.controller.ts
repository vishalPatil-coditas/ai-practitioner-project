/* eslint-disable @typescript-eslint/no-unused-vars -- bodies on `{}` routes are validated only */
import { Body, Controller, Get, Header, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { IfMatch, IfMatchVersion, RateLimit, Roles, created, ok, paged, zodPipe } from '../../../common';
import { CreateUserBody, EmptyBody, ListUsersQuery, UpdateUserBody, type CreateUserInput, type ListUsersFilters, type UpdateUserInput } from '../dto/user.schemas';
import { UsersService } from '../services/users.service';

@Controller('users')
@Roles('admin')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  async list(@Query(zodPipe(ListUsersQuery)) q: ListUsersFilters) {
    const { items, total } = await this.users.list(q);
    return paged(items, total, q);
  }

  @Post()
  @RateLimit('SENSITIVE_WRITE')
  @Header('Cache-Control', 'no-store')
  async create(@Body(zodPipe(CreateUserBody)) body: CreateUserInput) {
    const r = await this.users.create(body);
    return created(r, `/api/v1/users/${r.user.id}`);
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    return this.users.get(id);
  }

  @Patch(':id')
  @IfMatch({ required: true })
  async update(@Param('id') id: string, @Body(zodPipe(UpdateUserBody)) body: UpdateUserInput, @IfMatchVersion() version: number) {
    return this.users.update(id, body, version);
  }

  @Post(':id/reset-credential')
  @HttpCode(200)
  @RateLimit('SENSITIVE_WRITE')
  @Header('Cache-Control', 'no-store')
  async reset(@Param('id') id: string, @Body(zodPipe(EmptyBody)) _body: unknown) {
    return ok(await this.users.resetCredential(id));
  }

  @Post(':id/unlock')
  @HttpCode(200)
  @RateLimit('SENSITIVE_WRITE')
  async unlock(@Param('id') id: string, @Body(zodPipe(EmptyBody)) _body: unknown) {
    return this.users.unlock(id);
  }

  @Post(':id/deactivate')
  @HttpCode(200)
  async deactivate(@Param('id') id: string, @Body(zodPipe(EmptyBody)) _body: unknown) {
    return this.users.deactivate(id);
  }

  @Post(':id/activate')
  @HttpCode(200)
  async activate(@Param('id') id: string, @Body(zodPipe(EmptyBody)) _body: unknown) {
    return this.users.activate(id);
  }
}
