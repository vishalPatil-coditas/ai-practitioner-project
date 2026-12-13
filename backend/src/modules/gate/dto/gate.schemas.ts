import { z } from 'zod';
import { IstDateTime, Phone, Uuid, strictObject } from '../../../common';
import { GATE_TABS } from './gate.dto';

const optionalAt = IstDateTime.optional();
const Outcome = z.enum(['returned', 'not_returned', 'lost']);
const note = (max: number) => z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.string().trim().max(max).optional());

export const ScanBody = strictObject({ token: z.string().trim().min(1).max(200) });
export const ArriveBody = z.preprocess((v) => v ?? {}, strictObject({ occurredAt: optionalAt }));
export const AdmitBody = strictObject({ passNumber: z.number().int().min(1).max(9999), occurredAt: optionalAt });
export const ExitBody = strictObject({ passOutcome: Outcome, occurredAt: optionalAt });
export const CloseOpenBody = strictObject({ exitedAt: IstDateTime, reason: z.string().trim().min(5).max(500), passOutcome: Outcome.optional() });
export const BlockBody = strictObject({ reason: z.enum(['not_returned', 'lost']), note: note(300) });
export const UnscheduledBody = strictObject({ name: z.string().trim().min(2).max(120), phone: Phone, note: note(300), suspectedVisitId: Uuid.optional() });

const Q = z.string().transform((s) => s.trim()).pipe(z.string().min(2).max(64));
export const SearchQuery = z.object({ q: Q });
const DateOrToday = z.union([z.literal('today'), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).optional();
export const SnapshotQuery = z.object({ date: DateOrToday });
export const GateVisitsQuery = z.object({ tab: z.enum(GATE_TABS as unknown as [string, ...string[]]).default('all'), q: Q.optional(), date: DateOrToday });
export const UnscheduledListQuery = z.object({ date: DateOrToday, status: z.enum(['pending_ta', 'added', 'linked', 'turned_away']).optional() });
