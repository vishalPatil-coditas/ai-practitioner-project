import { ApiError, api, messageOf, setUnauthenticatedHandler } from './apiClient';

const respond = (status: number, body?: unknown, headers: Record<string, string> = {}) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(body === undefined ? null : JSON.stringify(body), { status, headers })));

afterEach(() => vi.unstubAllGlobals());

describe('apiClient', () => {
  it('unwraps the envelope, sends CSRF/device headers and credentials, and reports the ETag', async () => {
    respond(200, { data: { a: 1 }, meta: { page: 1 } }, { ETag: '"3"' });
    const r = await api<{ a: number }>('GET', '/visits', { query: { page: 2, q: '', x: undefined } });
    expect(r).toMatchObject({ data: { a: 1 }, meta: { page: 1 }, etag: '"3"', status: 200 });
    const [url, init] = (fetch as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]!;
    expect(url).toBe('/api/v1/visits?page=2');
    expect(init.credentials).toBe('include');
    expect(init.headers).toMatchObject({ 'X-Requested-With': 'ivm' });
    expect((init.headers as Record<string, string>)['X-Device-Id']).toMatch(/^[A-Za-z0-9-]{8,64}$/);
  });

  it('sends If-Match and Idempotency-Key and a JSON body', async () => {
    respond(200, { data: {} });
    await api('POST', '/visits/1/cancel', { body: { reason: 'x' }, ifMatch: 4, idempotent: true });
    const init = (fetch as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]![1];
    expect(init.headers).toMatchObject({ 'If-Match': '"4"', 'Content-Type': 'application/json' });
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toBeTruthy();
    expect(init.body).toBe('{"reason":"x"}');
  });

  it('maps error envelopes to ApiError with code, details and current; 204 has no body', async () => {
    respond(412, { error: { code: 'VERSION_CONFLICT', message: 'changed', current: { id: 'v', version: 9 }, requestId: 'r1' } });
    const e = await api('PATCH', '/visits/v').catch((x: unknown) => x as ApiError);
    expect(e).toBeInstanceOf(ApiError);
    expect(e).toMatchObject({ status: 412, code: 'VERSION_CONFLICT', current: { version: 9 }, requestId: 'r1' });
    respond(204);
    expect((await api('POST', '/auth/logout')).status).toBe(204);
  });

  it('calls the unauthenticated handler on 401 (but not for a failed login) and wraps network failures', async () => {
    const handler = vi.fn();
    setUnauthenticatedHandler(handler);
    respond(401, { error: { code: 'UNAUTHENTICATED', message: 'no' } });
    await api('GET', '/auth/me').catch(() => undefined);
    expect(handler).toHaveBeenCalledTimes(1);
    respond(401, { error: { code: 'INVALID_CREDENTIALS', message: 'bad' } });
    await api('POST', '/auth/login', { body: {} }).catch(() => undefined);
    expect(handler).toHaveBeenCalledTimes(1);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('failed'); }));
    await expect(api('GET', '/x')).rejects.toMatchObject({ code: 'NETWORK_ERROR', status: 0 });
    setUnauthenticatedHandler(undefined);
  });

  it('messageOf hides server internals for 5xx and prefers field messages for 422', () => {
    expect(messageOf(new ApiError(500, 'INTERNAL_ERROR', 'stack trace here'))).toBe('Something went wrong on the server. Please try again.');
    expect(messageOf(new ApiError(422, 'VALIDATION_ERROR', 'invalid', [{ path: 'candidate.phone', message: 'must be a valid Indian mobile number' }]))).toBe('candidate.phone must be a valid Indian mobile number');
    expect(messageOf(new ApiError(0, 'NETWORK_ERROR', 'x'))).toMatch(/Cannot reach the server/);
  });
});
