import { Controller, HttpCode, Logger, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { AppError, Public, SkipCsrf, SkipThrottle } from '../../../common';
import { DeliveryStatusService, type NotificationKind } from '../services/delivery-status.service';
import { SnsSignatureVerifier, type SnsEnvelope } from '../services/sns-signature-verifier.service';

const TYPES = new Set(['SubscriptionConfirmation', 'Notification', 'UnsubscribeConfirmation']);
const KINDS: Record<string, NotificationKind> = { Bounce: 'Bounce', Complaint: 'Complaint', Delivery: 'Delivery' };
const invalid = () => new AppError('WEBHOOK_SIGNATURE_INVALID', { message: 'Forbidden' });

@Controller('webhooks')
@Public()
@SkipCsrf()
@SkipThrottle()
export class SesWebhookController {
  private readonly logger = new Logger(SesWebhookController.name);

  constructor(private readonly verifier: SnsSignatureVerifier, private readonly status: DeliveryStatusService) {}

  @Post('ses')
  @HttpCode(200)
  async receive(@Req() req: Request) {
    const type = req.header('x-amz-sns-message-type');
    if (!type || !TYPES.has(type)) throw new AppError('VALIDATION_ERROR', { status: 400, message: 'Unsupported message type', details: [{ path: 'x-amz-sns-message-type', message: 'is missing or unrecognised' }] });
    let envelope: SnsEnvelope;
    try {
      envelope = JSON.parse(typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {})) as SnsEnvelope;
    } catch {
      throw invalid();
    }
    if (envelope.Type !== type || !(await this.verifier.verify(envelope))) {
      this.logger.warn('rejected webhook (signature or structure)');
      throw invalid();
    }
    if (type === 'SubscriptionConfirmation') {
      try {
        const u = new URL(envelope.SubscribeURL ?? '');
        if (u.protocol === 'https:' && /(^|\.)amazonaws\.com(\.cn)?$/.test(u.hostname)) await fetch(u, { redirect: 'error', signal: AbortSignal.timeout(5000) });
        else throw invalid();
      } catch (e) {
        if (e instanceof AppError) throw e;
        this.logger.warn('SNS subscription confirmation failed');
      }
      return {};
    }
    if (type === 'UnsubscribeConfirmation') {
      this.logger.warn('SNS unsubscribe confirmation received');
      return {};
    }
    let m: { eventType?: string; notificationType?: string; mail?: { messageId?: string; timestamp?: string; tags?: Record<string, string[] | string> }; bounce?: { bounceType?: string } };
    try {
      m = JSON.parse(envelope.Message);
    } catch {
      return {};
    }
    const kind = KINDS[m.eventType ?? m.notificationType ?? ''];
    if (!kind) return {};
    const tag = m.mail?.tags?.emailMessageId;
    const r = await this.status.apply({
      kind,
      emailMessageId: Array.isArray(tag) ? tag[0] : tag,
      providerMessageId: m.mail?.messageId,
      bounceType: m.bounce?.bounceType,
      mailTimestamp: m.mail?.timestamp ? new Date(m.mail.timestamp) : undefined,
    });
    if (r === 'retry') throw new AppError('SERVICE_UNAVAILABLE', { message: 'Try again shortly' });
    return {};
  }
}
