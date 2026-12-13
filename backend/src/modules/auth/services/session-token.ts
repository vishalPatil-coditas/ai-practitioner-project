import { createHash, randomBytes } from 'node:crypto';

/** 256-bit random, base64url. Only the sha256 hex is ever stored. */
export const generateSessionToken = (): string => randomBytes(32).toString('base64url');
export const hashSessionToken = (token: string): string => createHash('sha256').update(token).digest('hex');
