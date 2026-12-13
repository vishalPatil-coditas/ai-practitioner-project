import { EventEmitter2 } from '@nestjs/event-emitter';
import ExcelJS from 'exceljs';
import { SchedulingModule } from '../../../src/modules/scheduling';
import { ImportsController } from '../../../src/modules/scheduling/controllers/imports.controller';
import { VisitsController } from '../../../src/modules/scheduling/controllers/visits.controller';
import { ImportService } from '../../../src/modules/scheduling/services/import.service';
import { requirementFactory, userFactory, visitFactory, candidateFactory } from '../../factories';
import { closeDb, getDb, resetDb } from '../../support/db';
import { CSRF_HEADERS } from '../../support/http';
import { createHttpApp, type MutableClock } from '../../support/http-app';

type App = Awaited<ReturnType<typeof createHttpApp>>;
let t: App;
let clock: MutableClock;
let ta: Awaited<ReturnType<typeof userFactory>>;

const H = () => ({ ...CSRF_HEADERS, 'x-test-role': 'ta', 'x-test-user': ta.id });
const HEADER = 'name,email,phone,requirementCode,visitDate,slotStart,slotEnd,panelText,notes';
const csv = (...lines: string[]) => Buffer.from([HEADER, ...lines].join('\n'), 'utf8');
const preview = (buf: Buffer, name = 'visits.csv') => t.http.post('/api/v1/imports/visits/preview').set(H()).attach('file', buf, name);
const commit = (id: string, body: object = {}) => t.http.post(`/api/v1/imports/visits/${id}/commit`).set(H()).send(body);

beforeAll(async () => {
  await resetDb();
  t = await createHttpApp([VisitsController, ImportsController], { imports: [SchedulingModule], withSettings: true });
  clock = t.clock as unknown as MutableClock;
});
afterAll(async () => {
  await t.app.close();
  await closeDb();
});
beforeEach(async () => {
  await resetDb();
  await getDb().user.deleteMany();
  t.app.get(EventEmitter2).emit('settings.updated', {});
  clock.set('2026-12-12T04:30:00Z');
  ta = await userFactory({ role: 'ta' });
  await requirementFactory({ code: 'BE-01', title: 'Backend' });
});

describe('preview', () => {
  it('validates every row with the same rules as POST /visits and reports exact error codes', async () => {
    await requirementFactory({ code: 'OLD-01', active: false, archivedAt: new Date() });
    const r = await preview(csv(
      'Asha Rao,asha@example.test,9876543210,BE-01,2026-12-14,10:30,11:30,Panel A,Bring ID', // valid
      ',bad,12345,NOPE,2026-12-14,10:30,,,', // many errors
      'P Past,past@example.test,9876543211,be-01,2026-12-01,10:30,,,', // PAST_DATE, code is case-insensitive
      'Old Req,old@example.test,9876543212,OLD-01,2026-12-14,10:30,,,', // archived
      'Late Slot,late@example.test,9876543213,BE-01,2026-12-14,19:00,,,', // outside hours
      'Iso Dt,iso@example.test,9876543214,BE-01,2026-12-14T10:00,10:30,,,', // ISO date-time
      '',
      'Asha Again,asha@example.test,9876543299,BE-01,2026-12-14,12:00,,,', // duplicate in file (same e-mail)
    ));
    expect(r.status).toBe(201);
    const d = r.body.data;
    expect(d).toMatchObject({ totalRows: 7, validRows: 1, errorRows: 6, warnings: [] });
    const byRow = Object.fromEntries(d.rows.map((x: { rowNumber: number }) => [x.rowNumber, x]));
    expect(byRow[2].status).toBe('valid');
    expect(byRow[2].data).toMatchObject({ phone: '+919876543210', visitDate: '2026-12-14', email: 'asha@example.test' });
    expect(byRow[3].errors.map((e: { code: string }) => e.code).sort()).toEqual(['INVALID_FORMAT', 'INVALID_FORMAT', 'REQUIRED', 'UNKNOWN_REQUIREMENT']);
    expect(byRow[4].errors[0].code).toBe('PAST_DATE');
    expect(byRow[5].errors[0]).toMatchObject({ code: 'UNKNOWN_REQUIREMENT', message: expect.stringContaining('archived') });
    expect(byRow[6].errors[0]).toMatchObject({ code: 'INVALID_FORMAT', field: 'slotStart' });
    expect(byRow[7].errors[0]).toMatchObject({ code: 'INVALID_FORMAT', field: 'visitDate' });
    expect(byRow[9]).toMatchObject({ status: 'duplicate', errors: [{ code: 'DUPLICATE_IN_FILE' }] }); // blank row 8 still occupies a number
    expect(await getDb().visit.count()).toBe(0);
    expect(await getDb().auditLog.count({ where: { action: 'import.previewed' } })).toBe(1);
  });

  it('flags a duplicate of an existing visit and warns about extra columns', async () => {
    const c = await candidateFactory({ email: 'dup@example.test', phone: '+919876500001' });
    await visitFactory({ candidateId: c.id, visitDate: new Date('2026-12-14'), slotStart: new Date('2026-12-14T05:00:00Z') });
    const buf = Buffer.from(`${HEADER},extra\nDup,dup@example.test,9876543210,BE-01,2026-12-14,10:30,,,,x\n`);
    const r = await preview(buf);
    expect(r.body.data.rows[0]).toMatchObject({ status: 'duplicate', errors: [{ code: 'DUPLICATE_VISIT' }] });
    expect(r.body.data.warnings).toEqual([{ code: 'EXTRA_COLUMNS', columns: ['extra'] }]);
    expect(r.body.data.errorRows).toBe(1);
  });

  it('rejects bad files with 422 IMPORT_INVALID', async () => {
    const reason = async (buf: Buffer, name = 'a.csv') => (await preview(buf, name)).body.error?.details?.reason;
    expect(await reason(Buffer.alloc(0))).toBe('empty_file');
    expect(await reason(Buffer.from(`${HEADER}\n`))).toBe('empty_file');
    expect(await reason(Buffer.from('name;email;phone;requirementCode;visitDate;slotStart;slotEnd;panelText;notes\nA;b;c;d;e;f;g;h;i'))).toBe('missing_columns');
    expect(await reason(Buffer.from('hello'), 'a.txt')).toBe('unsupported_type');
    expect(await reason(csv(...Array.from({ length: 501 }, (_, i) => `N${i},n${i}@example.test,9876543210,BE-01,2026-12-14,10:30,,,`)))).toBe('too_many_rows');
    expect((await t.http.post('/api/v1/imports/visits/preview').set(H())).body.error.code).toBe('IMPORT_INVALID');
    expect((await preview(Buffer.from('x'), 'a.xlsx')).body.error.code).toBe('IMPORT_INVALID'); // unreadable
    const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), csv('Ok,ok@example.test,9876543210,BE-01,2026-12-14,10:30,,,')]);
    expect((await preview(bom)).body.data.validRows).toBe(1);
  });

  it('reads an xlsx with date and time cells', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('s');
    ws.addRow(HEADER.split(','));
    ws.addRow(['Xl Person', 'xl@example.test', '9876543210', 'BE-01', new Date(Date.UTC(2026, 11, 14)), new Date(Date.UTC(1899, 11, 30, 10, 30)), 0.5, '', '']);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const r = await preview(buf, 'v.xlsx');
    expect(r.status).toBe(201);
    expect(r.body.data.rows[0]).toMatchObject({ status: 'valid', data: { visitDate: '2026-12-14', slotStart: '2026-12-14T05:00:00.000Z', slotEnd: '2026-12-14T06:30:00.000Z' } });
  });
});

describe('commit / discard / read', () => {
  it('commit creates visits with source=import, nulls rows, audits, and a second commit is 409', async () => {
    const p = await preview(csv('A One,a1@example.test,9876543210,BE-01,2026-12-14,10:30,,,', 'B Two,b2@example.test,9876543211,BE-01,2026-12-14,11:30,,,'));
    const id = p.body.data.batchId;
    const c = await commit(id);
    expect(c.status).toBe(200);
    expect(c.body.data).toMatchObject({ created: 2, skipped: 0 });
    const visits = await getDb().visit.findMany({ where: { importBatchId: id } });
    expect(visits).toHaveLength(2);
    expect(visits.every((v) => v.source === 'import' && v.status === 'scheduled' && v.qrToken)).toBe(true);
    const b = await getDb().importBatch.findUniqueOrThrow({ where: { id } });
    expect(b).toMatchObject({ status: 'committed', rows: null });
    expect(await getDb().auditLog.count({ where: { action: 'import.committed' } })).toBe(1);
    const again = await commit(id);
    expect(again.status).toBe(409);
    expect(again.body.error.details.status).toBe('committed');
    const read = await t.http.get(`/api/v1/imports/visits/${id}`).set(H());
    expect(read.status).toBe(200);
    expect(read.body.data).toMatchObject({ status: 'committed', totalRows: 2 });
    expect(read.body.data).not.toHaveProperty('rows');
    expect((await t.http.delete(`/api/v1/imports/visits/${id}`).set(H())).status).toBe(409);
  });

  it('invalid rows block commit (IMPORT_HAS_ERRORS) unless skipInvalid; state changes since preview are re-validated', async () => {
    const p = await preview(csv('A One,a1@example.test,9876543210,BE-01,2026-12-14,10:30,,,', ',x,y,BE-01,2026-12-14,10:30,,,'));
    const id = p.body.data.batchId;
    const blocked = await commit(id);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toMatchObject({ code: 'IMPORT_HAS_ERRORS', details: { invalidRows: 1, validRows: 1 } });
    expect(await getDb().visit.count()).toBe(0);
    // someone creates the same candidate/date after the preview
    const c = await candidateFactory({ email: 'a1@example.test', phone: '+919876543210' });
    await visitFactory({ candidateId: c.id, visitDate: new Date('2026-12-14'), slotStart: new Date('2026-12-14T05:00:00Z') });
    const skip = await commit(id, { skipInvalid: true });
    expect(skip.body.data).toMatchObject({ created: 0, skipped: 2 });
    expect((await commit(id, { nope: true })).status).toBe(422);
  });

  it('discard nulls rows, then GET and commit are 410, a second discard is 404; unknown batch is 404', async () => {
    const id = (await preview(csv('A One,a1@example.test,9876543210,BE-01,2026-12-14,10:30,,,'))).body.data.batchId;
    expect((await t.http.delete(`/api/v1/imports/visits/${id}`).set(H())).status).toBe(204);
    expect((await getDb().importBatch.findUniqueOrThrow({ where: { id } })).rows).toBeNull();
    expect((await t.http.get(`/api/v1/imports/visits/${id}`).set(H())).status).toBe(410);
    expect((await commit(id)).status).toBe(410);
    expect((await t.http.delete(`/api/v1/imports/visits/${id}`).set(H())).status).toBe(404);
    expect((await t.http.get('/api/v1/imports/visits/3f2504e0-4f89-41d3-9a0c-0305e82c3301').set(H())).status).toBe(404);
    expect(await getDb().auditLog.count({ where: { action: 'import.discarded' } })).toBe(1);
  });

  it('a batch past 24 h is 410 IMPORT_EXPIRED and lazily marked expired', async () => {
    const id = (await preview(csv('A One,a1@example.test,9876543210,BE-01,2026-12-14,10:30,,,'))).body.data.batchId;
    clock.advance(25 * 3_600_000);
    expect((await t.http.get(`/api/v1/imports/visits/${id}`).set(H())).body.error.code).toBe('IMPORT_EXPIRED');
    expect((await getDb().importBatch.findUniqueOrThrow({ where: { id } })).status).toBe('expired');
    expect((await commit(id)).status).toBe(410);
  });

  it('housekeeping expires old previews, drops rows and deletes batches older than 30 days', async () => {
    const id = (await preview(csv('A One,a1@example.test,9876543210,BE-01,2026-12-14,10:30,,,'))).body.data.batchId;
    const at = new Date(clock.now().getTime() + 31 * 24 * 3_600_000);
    const r = await t.app.get(ImportService).purge(new Date(clock.now().getTime() + 2 * 24 * 3_600_000));
    expect(r.affected).toBeGreaterThanOrEqual(1);
    expect((await getDb().importBatch.findUniqueOrThrow({ where: { id } })).rows).toBeNull();
    await t.app.get(ImportService).purge(at);
    expect(await getDb().importBatch.count({ where: { id } })).toBe(0);
  });
});

describe('template', () => {
  it('csv has the exact header plus one example row; xlsx opens with text columns', async () => {
    const c = await t.http.get('/api/v1/imports/visits/template').set(H());
    expect(c.status).toBe(200);
    expect(c.headers['content-disposition']).toContain('visits-import-template.csv');
    expect(c.text.split('\n')[0]).toBe(HEADER);
    expect(c.text.trim().split('\n')).toHaveLength(2);
    const x = await t.http.get('/api/v1/imports/visits/template?format=xlsx').set(H()).buffer(true).parse((res, cb) => { const chunks: Buffer[] = []; res.on('data', (d: Buffer) => chunks.push(d)); res.on('end', () => cb(null, Buffer.concat(chunks))); });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(x.body as unknown as ExcelJS.Buffer);
    expect(wb.worksheets[0]!.getRow(1).values).toEqual([undefined, ...HEADER.split(',')]);
    expect((await t.http.get('/api/v1/imports/visits/template?format=pdf').set(H())).status).toBe(422);
  });
});
