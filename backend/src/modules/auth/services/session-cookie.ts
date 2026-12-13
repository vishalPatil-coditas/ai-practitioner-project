import type { CookieOptions, Response } from 'express';
import type { AppConfig } from '../../../config/app-config';

const base = (config: AppConfig): CookieOptions => ({ httpOnly: true, secure: config.cookie.secure, sameSite: 'strict', path: '/' });

export const setSessionCookie = (res: Response, config: AppConfig, token: string, expires: Date): void => {
  res.cookie(config.cookie.name, token, { ...base(config), expires });
};

export const clearSessionCookie = (res: Response, config: AppConfig): void => {
  res.clearCookie(config.cookie.name, base(config));
};

/** Minimal cookie header parse (no cookie-parser dependency). */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return undefined; }
    }
  }
  return undefined;
}
