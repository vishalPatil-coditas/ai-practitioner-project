import type { Params } from 'nestjs-pino';
import { RequestContext } from '../context/request-context';
import { REDACT_PATHS, redactUrl } from './redaction';

export function loggerParams(level: string, ctx: RequestContext): Params {
  return {
    pinoHttp: {
      level,
      redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
      autoLogging: { ignore: (req) => (req as { url?: string }).url?.startsWith('/api/health') ?? false },
      customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
      serializers: {
        req: (req: { method: string; url: string; headers: Record<string, unknown> }) => ({ method: req.method, url: redactUrl(req.url), headers: { cookie: req.headers.cookie, authorization: req.headers.authorization } }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
      mixin: () => {
        const c = ctx.current();
        return { requestId: c?.requestId, actorId: c?.actor?.id, role: c?.actor?.role, deviceId: c?.deviceId };
      },
    },
  };
}
