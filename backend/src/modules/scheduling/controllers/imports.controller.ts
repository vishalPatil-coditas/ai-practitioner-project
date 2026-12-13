import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query, StreamableFile, UploadedFile, UseInterceptors, Res } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import { Idempotent, RawResponse, Roles, AppError, created, noContent, ok, strictObject, zodPipe } from '../../../common';
import { ImportService } from '../services/import.service';

const TemplateQuery = z.object({ format: z.enum(['csv', 'xlsx']).default('csv') });
const CommitBody = z.preprocess((v) => v ?? {}, strictObject({ skipInvalid: z.boolean().default(false) }));

@Controller('imports/visits')
@Roles('ta')
export class ImportsController {
  constructor(private readonly imports: ImportService) {}

  @Get('template')
  @RawResponse()
  async template(@Query(zodPipe(TemplateQuery)) q: { format: 'csv' | 'xlsx' }, @Res({ passthrough: true }) res: Response) {
    const t = await this.imports.template(q.format);
    res.setHeader('Content-Type', t.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${t.filename}"`);
    return new StreamableFile(t.body);
  }

  @Post('preview')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 16 * 1024 * 1024, files: 1 } }))
  async preview(@UploadedFile() file: { buffer: Buffer; originalname: string } | undefined) {
    if (!file) throw new AppError('IMPORT_INVALID', { message: 'No file was uploaded', details: { reason: 'no_file' } });
    const r = await this.imports.preview(file.buffer, file.originalname);
    return created(r, `/api/v1/imports/visits/${r.batchId}`);
  }

  @Get(':batchId')
  get(@Param('batchId') batchId: string) {
    return this.imports.get(batchId);
  }

  @Post(':batchId/commit')
  @HttpCode(200)
  @Idempotent()
  async commit(@Param('batchId') batchId: string, @Body(zodPipe(CommitBody)) b: { skipInvalid: boolean }) {
    return ok(await this.imports.commit(batchId, b.skipInvalid));
  }

  @Delete(':batchId')
  @Idempotent()
  async discard(@Param('batchId') batchId: string) {
    await this.imports.discard(batchId);
    return noContent();
  }
}
