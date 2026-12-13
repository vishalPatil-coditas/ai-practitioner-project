import { Injectable } from '@nestjs/common';
import { Readable } from 'node:stream';
import { AppError, Clock, toIstIso } from '../../../common';
import { PrismaService } from '../../../database';
import { AuditService, sanitizeExportFilters } from '../../audit';
import type { VisitRow } from '../../scheduling';
import type { HistoryFilters } from '../dto/report.schemas';
import { CSV_BOM, csvRaw, csvRow, csvText } from './csv';
import { EodService } from './eod.service';
import { HistoryService } from './history.service';
import { MetricsService } from './metrics.service';

const ts = (d: Date | null): string => (d ? toIstIso(d).slice(0, 19).replace('T', ' ') : '');
const sec = (a: Date | null, b: Date) => (a ? Math.max(0, Math.floor((b.getTime() - a.getTime()) / 1000)) : 0);
const MAX_CONCURRENT = 2;

export interface CsvResponse { stream: Readable; filename: string }

@Injectable()
export class ExportService {
  private active = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly history: HistoryService,
    private readonly metrics: MetricsService,
    private readonly eod: EodService,
    private readonly clock: Clock,
  ) {}

  private take(): void {
    if (this.active >= MAX_CONCURRENT) throw new AppError('RATE_LIMITED', { message: 'Too many exports at once', details: { retryAfterSeconds: 5 } });
    this.active++;
  }

  /** P-15: audit row first (own committed tx), data after. An audit failure sends nothing. */
  private async audited(action: 'export.visits_csv' | 'export.metrics_csv' | 'export.eod_csv', filters: Record<string, unknown>, rowCount: number): Promise<void> {
    await this.prisma.transaction((tx) => this.audit.record(tx, { action, entityType: 'export', meta: { filters: sanitizeExportFilters(filters), rowCount } }));
  }

  private release(stream: Readable): Readable {
    const done = () => { this.active = Math.max(0, this.active - 1); };
    stream.once('close', done);
    return stream;
  }

  async visitsCsv(f: HistoryFilters): Promise<CsvResponse> {
    const { from, to } = this.history.resolveRange(f);
    const count = await this.history.count(f, from, to);
    this.take();
    try {
      await this.audited('export.visits_csv', { dateFrom: from, dateTo: to, requirementId: f.requirementId, status: f.status?.join(','), late: f.late, q: f.q }, count);
    } catch (e) { this.active--; throw e; }
    const asOf = this.clock.now();
    const header = ['visitDate', 'slotStart', 'slotEnd', 'candidateName', 'candidateEmail', 'candidatePhone', 'requirementCode', 'requirementTitle', 'panelText', 'notes', 'status', 'source', 'late', 'leftBeforeAdmit', 'backEntered', 'firstArrivedAt', 'firstAdmittedAt', 'exitedAt', 'waitSeconds', 'insideSeconds', 'passNumber', 'passOutcome', 'noShowAt', 'cancelledAt', 'cancelReason', 'inviteStatus'];
    const row = (v: VisitRow) => csvRow([
      csvRaw(v.visitDate.toISOString().slice(0, 10)), csvRaw(ts(v.slotStart)), csvRaw(ts(v.slotEnd)),
      csvText(v.candidate.anonymisedAt ? 'Anonymised' : v.candidate.name), csvText(v.candidate.email), csvText(v.candidate.phone),
      csvText(v.requirement.code), csvText(v.requirement.title), csvText(v.panelText), csvText(v.notes),
      csvRaw(v.status), csvRaw(v.source), csvRaw(v.late), csvRaw(v.leftBeforeAdmit), csvRaw(v.backEntered),
      csvRaw(ts(v.firstArrivedAt)), csvRaw(ts(v.firstAdmittedAt)), csvRaw(ts(v.exitedAt)),
      csvRaw(v.totalWaitSec + (v.status === 'arrived_waiting' ? sec(v.arrivedAt, asOf) : 0)), csvRaw(v.totalInsideSec + (v.status === 'inside' ? sec(v.admittedAt, asOf) : 0)),
      csvRaw(v.passNumber), csvRaw(v.passOutcome), csvRaw(ts(v.noShowAt)), csvRaw(ts(v.cancelledAt)), csvText(v.cancelReason), csvRaw(v.inviteStatus),
    ]);
    const history = this.history;
    async function* gen() {
      yield CSV_BOM + csvRow(header.map((h) => csvRaw(h)));
      for await (const page of history.stream(f, from, to)) yield page.map(row).join('');
    }
    return { stream: this.release(Readable.from(gen())), filename: `visits_${from}_${to}.csv` };
  }

  async metricsCsv(f: { dateFrom?: string; dateTo?: string; requirementId?: string }): Promise<CsvResponse> {
    const { from, to } = this.history.resolveRange(f);
    const m = await this.metrics.metrics(from, to, f.requirementId);
    this.take();
    try { await this.audited('export.metrics_csv', { dateFrom: from, dateTo: to, requirementId: f.requirementId }, m.byDay.length + 1); } catch (e) { this.active--; throw e; }
    const cols = ['date', 'scheduled', 'arrived', 'noShow', 'noShowRate', 'late', 'lateRate', 'avgWaitSec', 'maxWaitSec', 'avgInsideSec', 'peakPassesInUse', 'leftBeforeAdmit'] as const;
    const line = (date: string, r: Omit<(typeof m.totals), never>) => csvRow([csvRaw(date), ...cols.slice(1).map((c) => csvRaw((r as unknown as Record<string, number | null>)[c]))]);
    const body = CSV_BOM + csvRow(cols.map((c) => csvRaw(c))) + m.byDay.map((d) => line(d.date, d)).join('') + line('TOTAL', m.totals);
    return { stream: this.release(Readable.from([body])), filename: `metrics_${from}_${to}.csv` };
  }

  async eodCsv(date: string): Promise<CsvResponse> {
    const r = await this.eod.report(date);
    const header = ['section', 'visitDate', 'candidateName', 'candidatePhone', 'requirementCode', 'slotStart', 'status', 'arrivedAt', 'admittedAt', 'steppedOutAt', 'passNumber', 'passState', 'blockedReason', 'reason', 'since'];
    type V = { visitDate: string; candidate?: { name: string; phone: string | null }; candidateName?: string; slotStart: Date; status: string; arrivedAt: Date | null; admittedAt: Date | null; steppedOutAt: Date | null; passNumber: number | null; requirement?: { code: string } };
    const visitRow = (section: string, v: V) => csvRow([
      csvRaw(section), csvRaw(v.visitDate), csvText(v.candidate?.name ?? v.candidateName), csvText(v.candidate?.phone), csvText(v.requirement?.code), csvRaw(ts(v.slotStart)), csvRaw(v.status),
      csvRaw(ts(v.arrivedAt)), csvRaw(ts(v.admittedAt)), csvRaw(ts(v.steppedOutAt)), csvRaw(v.passNumber), '', '', '', '',
    ]);
    const passRow = (section: string, p: { number: number; state: string; blockedReason: string | null; stateChangedAt: Date }, reason: string) => csvRow([
      csvRaw(section), '', '', '', '', '', '', '', '', '', csvRaw(p.number), csvRaw(p.state), csvRaw(p.blockedReason), csvRaw(reason), csvRaw(ts(p.stateChangedAt)),
    ]);
    const lines: string[] = [];
    for (const v of r.inside) lines.push(visitRow('inside', v as unknown as V));
    for (const v of r.steppedOut) lines.push(visitRow('stepped_out', v as unknown as V));
    const blockedNumbers = new Set(r.passesBlocked.map((p) => p.number));
    const nrByPass = new Map<number, V>();
    for (const v of r.passNotReturned) if ((v as unknown as V).passNumber !== null) nrByPass.set((v as unknown as V).passNumber as number, v as unknown as V);
    for (const p of r.passesBlocked) lines.push(passRow('pass_blocked', p, nrByPass.has(p.number) ? 'blocked;not_returned' : 'blocked'));
    for (const v of r.passNotReturned) {
      const pn = (v as unknown as V).passNumber;
      if (pn !== null && blockedNumbers.has(pn)) continue; // one row per pass number
      lines.push(visitRow('pass_not_returned', v as unknown as V));
    }
    for (const v of r.scheduledNoArrival) lines.push(visitRow('scheduled_no_arrival', v as unknown as V));
    for (const c of r.carriedOver) {
      if (c.kind === 'visit') lines.push(visitRow('carried_over', c.visit as unknown as V));
      else lines.push(passRow('carried_over', c.pass, 'blocked'));
    }
    this.take();
    try { await this.audited('export.eod_csv', { date }, lines.length); } catch (e) { this.active--; throw e; }
    return { stream: this.release(Readable.from([CSV_BOM + csvRow(header.map((h) => csvRaw(h))) + lines.join('')])), filename: `eod_${date}.csv` };
  }
}
