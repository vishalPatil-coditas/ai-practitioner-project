import type { Response } from 'supertest';

export const CSRF_HEADERS = { Origin: 'http://localhost:5173', 'X-Requested-With': 'ivm' } as const;

export function expectEnvelope(res: Response, status = 200): unknown {
  if (res.status !== status) throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
  if (!('data' in res.body)) throw new Error(`no data in envelope: ${JSON.stringify(res.body)}`);
  return res.body.data;
}

export function expectError(res: Response, code: string, status?: number): { code: string; message: string; details?: unknown; requestId: string } {
  const e = res.body?.error;
  if (!e) throw new Error(`no error envelope (status ${res.status}): ${JSON.stringify(res.body)}`);
  if (e.code !== code) throw new Error(`expected ${code}, got ${e.code}`);
  if (status !== undefined && res.status !== status) throw new Error(`expected status ${status}, got ${res.status}`);
  if (!e.requestId) throw new Error('error has no requestId');
  return e;
}
