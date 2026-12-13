import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { z } from 'zod';
import { PrismaService } from '../database/prisma.service';
import type { PublicSettings, SettingsValue } from './settings.types';

export const SETTINGS_CACHE_TTL_MS = 60_000;

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/** Mirrors the strict limits of PUT /admin/settings (R14, ADMIN-Q3, COORD-Q12). */
const rowSchema = z
  .object({
    id: z.literal(1),
    passNumbers: z.array(z.number().int().min(1).max(9999)).min(1).max(200),
    graceMinutes: z.number().int().min(0).max(240),
    retentionMonths: z.number().int().min(1).max(120),
    officeDays: z.array(z.number().int().min(1).max(7)),
    officeOpenTime: hhmm,
    officeCloseTime: hhmm,
    endOfDayTime: hhmm,
    passesFullAlertMinutes: z.number().int().min(1).max(240),
    officeName: z.string().min(1).max(150),
    officeAddress: z.string().min(1).max(500),
    reportingInstructions: z.string().max(2000),
    privacyNotice: z.string().trim().min(1).max(2000),
    inviteSubject: z.string().max(200),
    inviteBody: z.string().max(5000),
    cancellationSubject: z.string().max(200),
    cancellationBody: z.string().max(5000),
    updatedById: z.string().nullable(),
    version: z.number().int().min(1),
    updatedAt: z.date(),
  })
  .refine((s) => new Set(s.passNumbers).size === s.passNumbers.length, { message: 'passNumbers must be unique' })
  .refine((s) => s.officeOpenTime < s.officeCloseTime && s.officeCloseTime <= s.endOfDayTime, {
    message: 'office times must satisfy open < close <= end of day',
  });

export class SettingsMissingError extends Error {
  constructor(detail: string) {
    super(`${detail}: run "npm run db:seed" after "npm run db:migrate:deploy"`);
    this.name = 'SettingsMissingError';
  }
}

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as object)) deepFreeze(v);
  }
  return o;
}

@Injectable()
export class SettingsService implements OnModuleInit {
  private readonly logger = new Logger(SettingsService.name);
  private cache?: { value: SettingsValue; loadedAt: number };
  private inflight?: Promise<SettingsValue>;

  constructor(private readonly prisma: PrismaService) {}

  /** Boot fails fast if the row is missing or invalid. */
  async onModuleInit(): Promise<void> {
    await this.refresh();
  }

  async get(): Promise<SettingsValue> {
    const c = this.cache;
    // eslint-disable-next-line no-restricted-syntax -- config is L0 and cannot import common/time; cache age only
    if (c && Date.now() - c.loadedAt < SETTINGS_CACHE_TTL_MS) return c.value;
    return this.refresh();
  }

  async getPublic(): Promise<PublicSettings> {
    const s = await this.get();
    return {
      graceMinutes: s.graceMinutes,
      passTotal: s.passTotal,
      officeName: s.officeName,
      officeOpenTime: s.officeOpenTime,
      officeCloseTime: s.officeCloseTime,
      endOfDayTime: s.endOfDayTime,
      officeDays: s.officeDays,
    };
  }

  invalidate(): void {
    this.cache = undefined;
  }

  @OnEvent('settings.updated')
  onSettingsUpdated(): void {
    this.invalidate();
  }

  private refresh(): Promise<SettingsValue> {
    this.inflight ??= this.load().finally(() => {
      this.inflight = undefined;
    });
    return this.inflight;
  }

  private async load(): Promise<SettingsValue> {
    const row = await this.prisma.settings.findUnique({ where: { id: 1 } });
    if (!row) throw new SettingsMissingError('Settings row missing');
    const parsed = rowSchema.safeParse(row);
    if (!parsed.success) {
      const fields = [...new Set(parsed.error.issues.map((i) => i.path.join('.') || 'settings'))].join(', ');
      throw new SettingsMissingError(`Settings row is invalid (${fields})`);
    }
    const value = deepFreeze({ ...parsed.data, passTotal: parsed.data.passNumbers.length }) as SettingsValue;
    // eslint-disable-next-line no-restricted-syntax -- see get()
    this.cache = { value, loadedAt: Date.now() };
    this.logger.debug(`settings loaded (version ${value.version})`);
    return value;
  }
}
