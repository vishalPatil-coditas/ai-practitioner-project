import { Inject, Logger } from '@nestjs/common';
import { ConnectedSocket, MessageBody, OnGatewayConnection, OnGatewayDisconnect, OnGatewayInit, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import { Clock, addDays, isValidIsoDate, todayIst } from '../../common';
import type { AppConfig } from '../../config/app-config';
import { SessionService } from '../auth';
import {
  LIVE_NAMESPACE, MAX_EXTRA_DATES, MAX_SOCKETS_PER_SESSION, MESSAGE_LIMIT, room, type SocketData, type SubscribeAck,
} from './dto/live-events';
import { LiveEmitter } from './services/emitter.service';

const DEVICE = /^[A-Za-z0-9-]{8,64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function cookieValue(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return undefined; }
    }
  }
  return undefined;
}

@WebSocketGateway({
  namespace: LIVE_NAMESPACE,
  path: '/socket.io',
  transports: ['websocket', 'polling'],
  pingInterval: 5000,
  pingTimeout: 5000,
  maxHttpBufferSize: 100_000,
  connectionStateRecovery: undefined,
  cors: { origin: true, credentials: true },
})
export class LiveGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server!: Namespace;
  private readonly logger = new Logger('LiveGateway');
  private readonly bySession = new Map<string, Set<string>>();

  constructor(
    private readonly sessions: SessionService,
    private readonly emitter: LiveEmitter,
    private readonly clock: Clock,
    @Inject('APP_CONFIG') private readonly config: AppConfig,
  ) {}

  afterInit(ns: Namespace): void {
    this.emitter.attach(ns);
    const allowed = new Set([new URL(this.config.http.baseUrl).origin, ...this.config.http.corsOrigins]);
    ns.use((socket, next) => {
      void this.authenticate(socket, allowed).then(() => next(), (e: Error) => next(new Error(e.message)));
    });
  }

  /** R-2, R-3, R-5: origin, cookie session, device binding, per-session quota. */
  private async authenticate(socket: Socket, allowed: Set<string>): Promise<void> {
    const origin = socket.handshake.headers.origin;
    if (origin && !allowed.has(origin)) throw new Error('ORIGIN_NOT_ALLOWED');
    const raw = cookieValue(socket.handshake.headers.cookie, this.config.cookie.name);
    const s = raw ? await this.sessions.validate(raw) : null;
    if (!s || !s.user.active) throw new Error('UNAUTHENTICATED');
    const presented = (socket.handshake.auth as { deviceId?: unknown } | undefined)?.deviceId;
    const device = typeof presented === 'string' && DEVICE.test(presented) ? presented : null;
    if (s.user.role === 'security' && (!device || device !== s.deviceId)) throw new Error('UNAUTHENTICATED');
    if ((this.bySession.get(s.id)?.size ?? 0) >= MAX_SOCKETS_PER_SESSION) throw new Error('TOO_MANY_CONNECTIONS');
    const today = todayIst(this.clock);
    const data: SocketData = {
      sessionId: s.id, userId: s.userId, role: s.user.role, deviceId: device, expiresAt: s.expiresAt,
      locked: s.lockedAt !== null && s.user.role === 'security', extraDates: new Set(), autoDate: today, messageTimes: [],
    };
    socket.data = data;
  }

  handleConnection(socket: Socket): void {
    const d = socket.data as SocketData;
    let set = this.bySession.get(d.sessionId);
    if (!set) this.bySession.set(d.sessionId, (set = new Set()));
    set.add(socket.id);
    void socket.join([room.user(d.userId), room.session(d.sessionId)]);
    if (!d.locked) {
      if (d.role === 'security') void socket.join([room.gate(d.autoDate), room.gateAll]);
      else void socket.join([room.staff(d.autoDate), room.staffAll]);
    }
    socket.emit('server.hello', { ts: this.emitter.ts(), serverTime: this.emitter.ts(), user: { id: d.userId, role: d.role }, today: d.autoDate, locked: d.locked });
  }

  handleDisconnect(socket: Socket): void {
    const d = socket.data as SocketData | undefined;
    if (!d?.sessionId) return;
    const set = this.bySession.get(d.sessionId);
    set?.delete(socket.id);
    if (set && set.size === 0) this.bySession.delete(d.sessionId);
  }

  /** R-31: 20 messages / 10 s per socket. */
  private limited(d: SocketData): boolean {
    const now = this.clock.now().getTime();
    d.messageTimes = d.messageTimes.filter((t) => now - t < MESSAGE_LIMIT.windowMs);
    if (d.messageTimes.length >= MESSAGE_LIMIT.count) return true;
    d.messageTimes.push(now);
    return false;
  }

  private parseDate(body: unknown): { date: string } | { code: 'VALIDATION_ERROR' | 'INVALID_DATE' } {
    const date = (body as { date?: unknown } | null | undefined)?.date;
    if (typeof date !== 'string' || !DATE.test(date) || !isValidIsoDate(date)) return { code: 'VALIDATION_ERROR' };
    const today = todayIst(this.clock);
    if (date < addDays(today, -366) || date > addDays(today, 366)) return { code: 'INVALID_DATE' };
    return { date };
  }

  @SubscribeMessage('subscribe')
  subscribe(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown): SubscribeAck {
    const d = socket.data as SocketData;
    if (this.limited(d)) return { ok: false, code: 'RATE_LIMITED' };
    if (d.role === 'security' || d.locked) return { ok: false, code: 'FORBIDDEN' };
    const p = this.parseDate(body);
    if ('code' in p) return { ok: false, code: p.code };
    const r = room.staff(p.date);
    if (p.date === d.autoDate || d.extraDates.has(p.date)) return { ok: true, date: p.date, serverTime: this.emitter.ts() };
    if (d.extraDates.size >= MAX_EXTRA_DATES) return { ok: false, code: 'SUBSCRIPTION_LIMIT' };
    void socket.join(r);
    d.extraDates.add(p.date);
    return { ok: true, date: p.date, serverTime: this.emitter.ts() };
  }

  @SubscribeMessage('unsubscribe')
  unsubscribe(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown): SubscribeAck {
    const d = socket.data as SocketData;
    if (this.limited(d)) return { ok: false, code: 'RATE_LIMITED' };
    const date = (body as { date?: unknown } | null | undefined)?.date;
    if (typeof date === 'string' && d.extraDates.has(date)) {
      void socket.leave(room.staff(date));
      d.extraDates.delete(date);
    }
    return { ok: true };
  }

  /** Move the auto-joined date rooms (R-28). Explicit subscriptions are left alone. */
  async rollDay(today: string): Promise<void> {
    for (const s of await this.server.fetchSockets()) {
      const d = s.data as SocketData;
      if (d.autoDate === today) continue;
      if (!d.locked) {
        await s.leave(d.role === 'security' ? room.gate(d.autoDate) : room.staff(d.autoDate));
        await s.join(d.role === 'security' ? room.gate(today) : room.staff(today));
      }
      d.autoDate = today;
    }
  }

  /** R-8: end sockets whose session expired. */
  async sweepExpired(): Promise<number> {
    const now = this.clock.now();
    let n = 0;
    for (const s of await this.server.fetchSockets()) {
      if ((s.data as SocketData).expiresAt <= now) {
        s.emit('session.revoked', { ts: this.emitter.ts(), reason: 'expired' });
        s.disconnect(true);
        n++;
      }
    }
    return n;
  }
}
