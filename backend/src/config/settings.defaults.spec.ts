import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ENV_KEYS } from './env.schema';
import { SETTINGS_DEFAULTS } from './settings.defaults';

describe('SETTINGS_DEFAULTS (D34)', () => {
  it('has the D34 values', () => {
    expect(SETTINGS_DEFAULTS).toMatchObject({ graceMinutes: 15, retentionMonths: 6, officeDays: [1, 2, 3, 4, 5, 6], officeOpenTime: '09:00', officeCloseTime: '19:00', endOfDayTime: '19:30', passesFullAlertMinutes: 15 });
    expect(SETTINGS_DEFAULTS.passNumbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
  });

  it('equals the Prisma schema defaults where both exist', () => {
    const schema = readFileSync(join(__dirname, '../database/schema.prisma'), 'utf8');
    const model = /model Settings \{([\s\S]*?)\n\}/.exec(schema)![1]!;
    const num = (f: string) => Number(new RegExp(`${f}\\s+Int\\s+@default\\((\\d+)\\)`).exec(model)![1]);
    const str = (f: string) => new RegExp(`${f}\\s+String\\s+@default\\("([^"]*)"\\)`).exec(model)![1];
    expect(num('graceMinutes')).toBe(SETTINGS_DEFAULTS.graceMinutes);
    expect(num('retentionMonths')).toBe(SETTINGS_DEFAULTS.retentionMonths);
    expect(num('passesFullAlertMinutes')).toBe(SETTINGS_DEFAULTS.passesFullAlertMinutes);
    expect(str('officeOpenTime')).toBe(SETTINGS_DEFAULTS.officeOpenTime);
    expect(str('officeCloseTime')).toBe(SETTINGS_DEFAULTS.officeCloseTime);
    expect(str('endOfDayTime')).toBe(SETTINGS_DEFAULTS.endOfDayTime);
  });

  it('invite template contains the mandatory privacy placeholder; cancellation has no qrImage', () => {
    expect(SETTINGS_DEFAULTS.inviteBody).toContain('{{privacyNotice}}');
    expect(SETTINGS_DEFAULTS.cancellationBody).not.toContain('{{qrImage}}');
  });
});

describe('.env.example [A10]', () => {
  it('contains every key of env.schema.ts', () => {
    const text = readFileSync(join(__dirname, '../../.env.example'), 'utf8');
    const keys = new Set([...text.matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]));
    expect(ENV_KEYS.filter((k) => !keys.has(k))).toEqual([]);
  });
  it('local example sets COOKIE_SECURE=false', () => {
    expect(readFileSync(join(__dirname, '../../.env.example'), 'utf8')).toMatch(/^COOKIE_SECURE=false$/m);
  });
});
