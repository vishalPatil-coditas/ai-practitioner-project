import { deviceId } from './deviceId';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
    readonly current?: unknown,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiResult<T> { data: T; meta?: Record<string, unknown>; etag?: string; status: number }
export interface ApiOptions {
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  /** Sent as `If-Match: "<n>"`. */
  ifMatch?: number;
  /** POST/PATCH retry safety. */
  idempotent?: boolean;
  signal?: AbortSignal;
}

const BASE = '/api/v1';
let onUnauthenticated: (() => void) | undefined;
/** Called once when any request answers 401 (session gone). */
export const setUnauthenticatedHandler = (fn: (() => void) | undefined): void => { onUnauthenticated = fn; };

function url(path: string, query?: ApiOptions['query']): string {
  const u = new URL(`${BASE}${path}`, window.location.origin);
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
  return `${u.pathname}${u.search}`;
}

export async function api<T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, o: ApiOptions = {}): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { 'X-Requested-With': 'ivm', 'X-Device-Id': deviceId(), Accept: 'application/json' };
  if (o.body !== undefined) headers['Content-Type'] = 'application/json';
  if (o.ifMatch !== undefined) headers['If-Match'] = `"${o.ifMatch}"`;
  if (o.idempotent) headers['Idempotency-Key'] = crypto.randomUUID();
  let res: Response;
  try {
    res = await fetch(url(path, o.query), { method, headers, credentials: 'include', body: o.body === undefined ? undefined : JSON.stringify(o.body), signal: o.signal });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server');
  }
  const etag = res.headers.get('ETag') ?? undefined;
  if (res.status === 204 || res.status === 304) return { data: undefined as T, etag, status: res.status };
  let json: { data?: T; meta?: Record<string, unknown>; error?: { code: string; message: string; details?: unknown; current?: unknown; requestId?: string } } = {};
  try {
    json = (await res.json()) as typeof json;
  } catch {
    json = {};
  }
  if (!res.ok) {
    const e = json.error;
    const err = new ApiError(res.status, e?.code ?? 'UNKNOWN', e?.message ?? res.statusText, e?.details, e?.current, e?.requestId);
    if (res.status === 401 && path !== '/auth/login') onUnauthenticated?.();
    throw err;
  }
  return { data: json.data as T, meta: json.meta, etag, status: res.status };
}

export const get = <T>(path: string, o?: ApiOptions) => api<T>('GET', path, o).then((r) => r.data);
export const post = <T>(path: string, body?: unknown, o: ApiOptions = {}) => api<T>('POST', path, { ...o, body: body ?? {} }).then((r) => r.data);
export const put = <T>(path: string, body: unknown, o: ApiOptions = {}) => api<T>('PUT', path, { ...o, body }).then((r) => r.data);
export const patch = <T>(path: string, body: unknown, o: ApiOptions = {}) => api<T>('PATCH', path, { ...o, body }).then((r) => r.data);
export const del = <T>(path: string, o?: ApiOptions) => api<T>('DELETE', path, o).then((r) => r.data);

/** Human message for an error shown to the user (never the raw server text for 5xx). */
export function messageOf(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status >= 500) return 'Something went wrong on the server. Please try again.';
    if (e.code === 'NETWORK_ERROR') return 'Cannot reach the server. Check your connection.';
    if (Array.isArray(e.details) && e.details[0] && typeof e.details[0] === 'object') return `${(e.details[0] as { path?: string }).path ?? ''} ${(e.details[0] as { message?: string }).message ?? ''}`.trim() || e.message;
    return e.message;
  }
  return 'Something went wrong.';
}
