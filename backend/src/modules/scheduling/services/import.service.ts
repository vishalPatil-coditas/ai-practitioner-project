import { Inject, Injectable } from '@nestjs/common';
import { parse as parseCsv } from 'csv-parse/sync';
import ExcelJS from 'exceljs';
import type { Prisma } from '@prisma/client';
import type { AppConfig } from '../../../config/app-config';
import {
  AppError, Clock, Email, EventBus, HousekeepingTasks, IsoDate, Phone, RequestContext, combineIst, isOfficeDay, todayIst, toIstIso, isValidIsoDate,
} from '../../../common';
import { SettingsService } from '../../../config';
import { PrismaService, type TxClient } from '../../../database';
import { AuditService } from '../../audit';
import { VisitCreatedEvent } from '../events/visit-events';
import { DuplicateCheckService } from './duplicate-check.service';
import { VisitsService } from './visits.service';

export const IMPORT_COLUMNS = ['name', 'email', 'phone', 'requirementCode', 'visitDate', 'slotStart', 'slotEnd', 'panelText', 'notes'] as const;
type Column = (typeof IMPORT_COLUMNS)[number];
type Cells = Record<Column, string>;

export interface RowError { field: string; code: 'REQUIRED' | 'INVALID_FORMAT' | 'DUPLICATE_IN_FILE' | 'DUPLICATE_VISIT' | 'UNKNOWN_REQUIREMENT' | 'PAST_DATE'; message: string }
export interface PreviewRow {
  rowNumber: number;
  status: 'valid' | 'invalid' | 'duplicate';
  errors: RowError[];
  data: { name: string; email: string; phone: string; requirementCode: string; requirementId: string | null; visitDate: string; slotStart: string; slotEnd: string | null; panelText: string | null; notes: string | null };
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const EMAIL = Email;

const invalidFile = (reason: string, extra: Record<string, unknown> = {}) => new AppError('IMPORT_INVALID', { message: 'The file cannot be imported', details: { reason, ...extra } });

/** Excel cells → text. Dates become IST dates, times become HH:mm. */
function cellText(v: ExcelJS.CellValue, hint: 'date' | 'time' | 'text'): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    if (hint === 'time') return `${String(v.getUTCHours()).padStart(2, '0')}:${String(v.getUTCMinutes()).padStart(2, '0')}`;
    return v.toISOString().slice(0, 10);
  }
  if (typeof v === 'number') {
    if (hint === 'time' && v >= 0 && v < 1) {
      const mins = Math.round(v * 1440);
      return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
    }
    return String(v);
  }
  if (typeof v === 'object') {
    const o = v as { text?: string; result?: unknown; richText?: { text: string }[] };
    if (o.richText) return o.richText.map((r) => r.text).join('');
    if (o.text) return o.text;
    if (o.result !== undefined) return cellText(o.result as ExcelJS.CellValue, hint);
  }
  return String(v);
}

@Injectable()
export class ImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visits: VisitsService,
    private readonly duplicates: DuplicateCheckService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly bus: EventBus,
    private readonly clock: Clock,
    private readonly ctx: RequestContext,
    private readonly housekeeping: HousekeepingTasks,
    @Inject('APP_CONFIG') private readonly config: AppConfig,
  ) {
    this.housekeeping.register({ name: 'import-batches', run: ({ at }) => this.purge(at) });
  }

  // ───────── parsing ─────────
  async parse(buffer: Buffer, filename: string): Promise<{ rows: { rowNumber: number; cells: Cells }[]; extraColumns: string[] }> {
    if (buffer.length === 0) throw invalidFile('empty_file');
    if (buffer.length > this.config.imports.maxBytes) throw invalidFile('too_large');
    const lower = filename.toLowerCase();
    let grid: string[][];
    try {
      if (lower.endsWith('.xlsx')) grid = await this.readXlsx(buffer);
      else if (lower.endsWith('.csv')) grid = parseCsv(buffer, { bom: true, skip_empty_lines: false, relax_column_count: true, delimiter: ',' }) as string[][];
      else throw invalidFile('unsupported_type');
    } catch (e) {
      if (e instanceof AppError) throw e;
      throw invalidFile('unreadable');
    }
    const header = (grid[0] ?? []).map((h) => String(h ?? '').trim());
    const index = new Map<Column, number>();
    for (const col of IMPORT_COLUMNS) {
      const i = header.findIndex((h) => h.toLowerCase() === col.toLowerCase());
      if (i >= 0) index.set(col, i);
    }
    const missing = IMPORT_COLUMNS.filter((c) => !index.has(c));
    if (missing.length > 0) throw invalidFile('missing_columns', { columns: missing });
    const known = new Set(index.values());
    const extraColumns = header.filter((h, i) => h !== '' && !known.has(i));
    const rows: { rowNumber: number; cells: Cells }[] = [];
    for (let r = 1; r < grid.length; r++) {
      const raw = grid[r] ?? [];
      if (raw.every((c) => String(c ?? '').trim() === '')) continue;
      const cells = Object.fromEntries(IMPORT_COLUMNS.map((c) => [c, String(raw[index.get(c)!] ?? '').trim()])) as Cells;
      rows.push({ rowNumber: r + 1, cells });
    }
    if (rows.length === 0) throw invalidFile('empty_file');
    if (rows.length > this.config.imports.maxRows) throw invalidFile('too_many_rows', { max: this.config.imports.maxRows });
    return { rows, extraColumns };
  }

  private async readXlsx(buffer: Buffer): Promise<string[][]> {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    const ws = wb.worksheets[0];
    if (!ws) throw invalidFile('empty_file');
    const header: string[] = [];
    ws.getRow(1).eachCell({ includeEmpty: true }, (c, n) => { header[n - 1] = cellText(c.value, 'text').trim(); });
    const hint = (name: string | undefined): 'date' | 'time' | 'text' => {
      const n = (name ?? '').toLowerCase();
      return n === 'visitdate' ? 'date' : n === 'slotstart' || n === 'slotend' ? 'time' : 'text';
    };
    const grid: string[][] = [header];
    for (let r = 2; r <= ws.rowCount; r++) {
      const row: string[] = [];
      for (let c = 1; c <= header.length; c++) row.push(cellText(ws.getRow(r).getCell(c).value, hint(header[c - 1])));
      grid.push(row);
    }
    return grid;
  }

  // ───────── validation ─────────
  /** One rule set for preview and for the commit re-validation (R42). */
  async validateRows(tx: TxClient, input: { rowNumber: number; cells: Cells }[]): Promise<PreviewRow[]> {
    const s = await this.settings.get();
    const today = todayIst(this.clock);
    const reqs = await tx.jobRequirement.findMany({ select: { id: true, code: true, active: true } });
    const byCode = new Map(reqs.map((r) => [r.code.toLowerCase(), r]));
    const seenEmail = new Map<string, string>();
    const seenPhone = new Map<string, string>();
    const out: PreviewRow[] = [];

    for (const { rowNumber, cells: c } of input) {
      const errors: RowError[] = [];
      const err = (field: string, code: RowError['code'], message: string) => errors.push({ field, code, message });
      for (const f of ['name', 'email', 'phone', 'requirementCode', 'visitDate', 'slotStart'] as const) if (!c[f]) err(f, 'REQUIRED', `${f} is required`);

      if (c.name.length > 120) err('name', 'INVALID_FORMAT', 'name is longer than 120 characters');
      let email = c.email.toLowerCase();
      if (c.email && !EMAIL.safeParse(c.email).success) { err('email', 'INVALID_FORMAT', 'email is not valid'); email = ''; }
      let phone = '';
      if (c.phone) {
        const p = Phone.safeParse(c.phone);
        if (p.success) phone = p.data;
        else err('phone', 'INVALID_FORMAT', 'phone must be a valid Indian mobile number');
      }
      let requirementId: string | null = null;
      if (c.requirementCode) {
        const r = byCode.get(c.requirementCode.toLowerCase());
        if (!r) err('requirementCode', 'UNKNOWN_REQUIREMENT', 'unknown requirement code');
        else if (!r.active) err('requirementCode', 'UNKNOWN_REQUIREMENT', 'requirement is archived');
        else requirementId = r.id;
      }
      let dateOk = false;
      if (c.visitDate) {
        if (!IsoDate.safeParse(c.visitDate).success || !isValidIsoDate(c.visitDate) || !/^\d{4}-\d{2}-\d{2}$/.test(c.visitDate)) err('visitDate', 'INVALID_FORMAT', 'visitDate must be YYYY-MM-DD');
        else if (c.visitDate < today) err('visitDate', 'PAST_DATE', 'visitDate is in the past');
        else if (!isOfficeDay(c.visitDate, s.officeDays)) err('visitDate', 'INVALID_FORMAT', 'visitDate is not an office day');
        else dateOk = true;
      }
      let slotStart: Date | null = null;
      if (c.slotStart) {
        if (!HHMM.test(c.slotStart)) err('slotStart', 'INVALID_FORMAT', 'slotStart must be HH:mm');
        else if (c.slotStart < s.officeOpenTime || c.slotStart >= s.officeCloseTime) err('slotStart', 'INVALID_FORMAT', `slotStart must be within office hours ${s.officeOpenTime}–${s.officeCloseTime}`);
        else if (dateOk) slotStart = combineIst(c.visitDate, c.slotStart);
      }
      let slotEnd: Date | null = null;
      if (c.slotEnd) {
        if (!HHMM.test(c.slotEnd)) err('slotEnd', 'INVALID_FORMAT', 'slotEnd must be HH:mm');
        else if (c.slotStart && HHMM.test(c.slotStart) && c.slotEnd <= c.slotStart) err('slotEnd', 'INVALID_FORMAT', 'slotEnd must be after slotStart');
        else if (dateOk) slotEnd = combineIst(c.visitDate, c.slotEnd);
      }
      if (c.panelText.length > 200) err('panelText', 'INVALID_FORMAT', 'panelText is longer than 200 characters');
      if (c.notes.length > 1000) err('notes', 'INVALID_FORMAT', 'notes is longer than 1000 characters');

      let status: PreviewRow['status'] = errors.length > 0 ? 'invalid' : 'valid';
      if (errors.length === 0 && dateOk) {
        const inFile = (email && seenEmail.get(`${email}|${c.visitDate}`)) || (phone && seenPhone.get(`${phone}|${c.visitDate}`));
        if (inFile) {
          err('email', 'DUPLICATE_IN_FILE', `same candidate as row ${inFile} on this date`);
          status = 'duplicate';
        } else if ((await this.duplicates.find(tx, { email, phone, visitDate: c.visitDate })).length > 0) {
          err('email', 'DUPLICATE_VISIT', 'the candidate already has a visit on this date');
          status = 'duplicate';
        } else {
          if (email) seenEmail.set(`${email}|${c.visitDate}`, String(rowNumber));
          if (phone) seenPhone.set(`${phone}|${c.visitDate}`, String(rowNumber));
        }
      }
      out.push({
        rowNumber,
        status,
        errors,
        data: {
          name: c.name, email, phone, requirementCode: c.requirementCode, requirementId, visitDate: c.visitDate,
          slotStart: slotStart ? slotStart.toISOString() : '', slotEnd: slotEnd ? slotEnd.toISOString() : null,
          panelText: c.panelText || null, notes: c.notes || null,
        },
      });
    }
    return out;
  }

  // ───────── preview / read / commit / discard ─────────
  async preview(buffer: Buffer, filename: string) {
    const parsed = await this.parse(buffer, filename);
    const actor = this.ctx.current()?.actor;
    return this.prisma.transaction(async (tx) => {
      const rows = await this.validateRows(tx, parsed.rows);
      const validRows = rows.filter((r) => r.status === 'valid').length;
      const errorRows = rows.length - validRows;
      const now = this.clock.now();
      const batch = await tx.importBatch.create({
        data: {
          createdById: actor?.id as string, filename: filename.slice(0, 200), status: 'previewed',
          totalRows: rows.length, validRows, errorRows, rows: rows as unknown as Prisma.InputJsonValue,
          createdAt: now, expiresAt: new Date(now.getTime() + 24 * 3_600_000),
        },
      });
      await this.audit.record(tx, { action: 'import.previewed', entityType: 'import', entityId: batch.id, after: { status: 'previewed', totalRows: rows.length, validRows, errorRows } });
      return {
        batchId: batch.id, totalRows: rows.length, validRows, errorRows,
        warnings: parsed.extraColumns.length ? [{ code: 'EXTRA_COLUMNS', columns: parsed.extraColumns }] : [],
        rows,
      };
    });
  }

  private async lockBatch(tx: TxClient, id: string) {
    await tx.$queryRaw`SELECT "id" FROM "ImportBatch" WHERE "id" = ${id}::uuid FOR UPDATE`;
    return tx.importBatch.findUnique({ where: { id } });
  }

  async get(id: string) {
    const b = await this.prisma.importBatch.findUnique({ where: { id } });
    if (!b) throw new AppError('NOT_FOUND', { message: 'Import batch not found' });
    if (b.status === 'committed') return { batchId: b.id, status: b.status, totalRows: b.totalRows, validRows: b.validRows, errorRows: b.errorRows, committedAt: b.committedAt };
    if (b.status === 'discarded' || b.status === 'expired' || b.expiresAt <= this.clock.now() || b.rows === null) {
      if (b.status === 'previewed') await this.prisma.importBatch.update({ where: { id }, data: { status: 'expired', rows: undefined } });
      throw new AppError('IMPORT_EXPIRED', { message: 'This import has expired or was discarded' });
    }
    return { batchId: b.id, totalRows: b.totalRows, validRows: b.validRows, errorRows: b.errorRows, warnings: [], rows: b.rows as unknown as PreviewRow[] };
  }

  async commit(id: string, skipInvalid: boolean) {
    return this.prisma.transaction(async (tx) => {
      const b = await this.lockBatch(tx, id);
      if (!b) throw new AppError('NOT_FOUND', { message: 'Import batch not found' });
      if (b.status === 'committed') throw new AppError('INVALID_TRANSITION', { message: 'Already committed', details: { status: b.status } });
      if (b.status === 'discarded' || b.status === 'expired' || b.rows === null || b.expiresAt <= this.clock.now()) {
        throw new AppError('IMPORT_EXPIRED', { message: 'This import has expired or was discarded' });
      }
      const stored = b.rows as unknown as PreviewRow[];
      // Re-validate every row against the current state (R45): rebuild the cells from stored data.
      const cells = stored.map((r) => ({
        rowNumber: r.rowNumber,
        cells: {
          name: r.data.name, email: r.data.email, phone: r.data.phone, requirementCode: r.data.requirementCode, visitDate: r.data.visitDate,
          slotStart: r.data.slotStart ? toIstIso(new Date(r.data.slotStart)).slice(11, 16) : '', slotEnd: r.data.slotEnd ? toIstIso(new Date(r.data.slotEnd)).slice(11, 16) : '',
          panelText: r.data.panelText ?? '', notes: r.data.notes ?? '',
        } as Cells,
      }));
      const rows = await this.validateRows(tx, cells);
      const valid = rows.filter((r) => r.status === 'valid');
      const invalid = rows.length - valid.length;
      if (invalid > 0 && !skipInvalid) throw new AppError('IMPORT_HAS_ERRORS', { message: 'The file has invalid rows', details: { invalidRows: invalid, validRows: valid.length } });

      const visitIds: string[] = [];
      for (const r of valid) {
        const v = await this.visits.createVisitTx(
          tx,
          { candidate: { name: r.data.name, email: r.data.email, phone: r.data.phone }, requirementId: r.data.requirementId as string, visitDate: r.data.visitDate, slotStart: new Date(r.data.slotStart), slotEnd: r.data.slotEnd ? new Date(r.data.slotEnd) : null, panelText: r.data.panelText, notes: r.data.notes },
          { source: 'import', importBatchId: b.id },
        );
        visitIds.push(v.id);
        this.bus.publishAfterCommit(tx, new VisitCreatedEvent({ visitId: v.id, visitDate: r.data.visitDate, version: v.version }, 'import'));
      }
      await tx.importBatch.update({ where: { id }, data: { status: 'committed', committedAt: this.clock.now(), rows: undefined, validRows: valid.length, errorRows: invalid } });
      await tx.$executeRaw`UPDATE "ImportBatch" SET "rows" = NULL WHERE "id" = ${id}::uuid`;
      await this.audit.record(tx, { action: 'import.committed', entityType: 'import', entityId: id, after: { status: 'committed', totalRows: rows.length, validRows: valid.length, errorRows: invalid } });
      return { created: visitIds.length, skipped: invalid, visitIds };
    });
  }

  async discard(id: string): Promise<void> {
    await this.prisma.transaction(async (tx) => {
      const b = await this.lockBatch(tx, id);
      if (!b) throw new AppError('NOT_FOUND', { message: 'Import batch not found' });
      if (b.status === 'committed') throw new AppError('INVALID_TRANSITION', { message: 'Already committed', details: { status: 'committed' } });
      if (b.status !== 'previewed' || b.expiresAt <= this.clock.now()) throw new AppError('NOT_FOUND', { message: 'Import batch not found' });
      await tx.$executeRaw`UPDATE "ImportBatch" SET "status" = 'discarded'::"ImportBatchStatus", "rows" = NULL WHERE "id" = ${id}::uuid`;
      await this.audit.record(tx, { action: 'import.discarded', entityType: 'import', entityId: id, after: { status: 'discarded', totalRows: b.totalRows, validRows: b.validRows, errorRows: b.errorRows } });
    });
  }

  // ───────── template ─────────
  async template(format: 'csv' | 'xlsx'): Promise<{ body: Buffer; contentType: string; filename: string }> {
    const example = ['Asha Rao', 'asha@example.com', '9876543210', 'BE-01', '2026-12-14', '10:30', '11:30', 'Panel A', 'Bring ID'];
    if (format === 'csv') {
      const text = `${IMPORT_COLUMNS.join(',')}\n${example.join(',')}\n`;
      return { body: Buffer.from(text, 'utf8'), contentType: 'text/csv; charset=utf-8', filename: 'visits-import-template.csv' };
    }
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('visits');
    ws.addRow([...IMPORT_COLUMNS]);
    ws.addRow(example);
    ws.columns.forEach((col) => { col.numFmt = '@'; col.width = 18; });
    ws.getRow(2).eachCell((c) => { c.numFmt = '@'; c.value = String(c.value); });
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    return { body: buf, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', filename: 'visits-import-template.xlsx' };
  }

  // ───────── housekeeping (R32) ─────────
  async purge(at: Date): Promise<{ affected: number }> {
    const dayAgo = new Date(at.getTime() - 24 * 3_600_000);
    const monthAgo = new Date(at.getTime() - 30 * 24 * 3_600_000);
    const expired = await this.prisma.importBatch.updateMany({ where: { createdAt: { lt: dayAgo }, status: 'previewed' }, data: { status: 'expired' } });
    await this.prisma.$executeRaw`UPDATE "ImportBatch" SET "rows" = NULL WHERE "createdAt" < ${dayAgo} AND "rows" IS NOT NULL`;
    const gone = await this.prisma.importBatch.deleteMany({ where: { createdAt: { lt: monthAgo } } });
    return { affected: expired.count + gone.count };
  }
}
