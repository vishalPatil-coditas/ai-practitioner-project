/** Return markers understood by ResponseEnvelopeInterceptor. */
export class ResponseMarker {
  constructor(
    readonly status: number,
    readonly data: unknown,
    readonly meta?: Record<string, unknown>,
    readonly location?: string,
  ) {}
}

export const ok = <T>(data: T, meta?: Record<string, unknown>) => new ResponseMarker(200, data, meta);
export const paged = <T>(items: T[], total: number, q: { page: number; pageSize: number }) =>
  new ResponseMarker(200, items, { page: q.page, pageSize: q.pageSize, total });
export const cursorPage = <T>(items: T[], nextCursor: string | null) => new ResponseMarker(200, items, { nextCursor });
export const created = <T>(data: T, location: string) => new ResponseMarker(201, data, undefined, location);
export const accepted = <T>(data: T) => new ResponseMarker(202, data);
export const noContent = () => new ResponseMarker(204, undefined);
