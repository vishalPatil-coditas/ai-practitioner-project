import { Inject, Injectable } from '@nestjs/common';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { createTransport, type Transporter } from 'nodemailer';
import type { AppConfig } from '../../../config/app-config';
import { EmailProvider, EmailSendError, type OutboundEmail } from './email-provider.port';

const RETRYABLE_CODES = new Set(['Throttling', 'ThrottlingException', 'TooManyRequestsException', 'ServiceUnavailable', 'ServiceUnavailableException', 'InternalFailure', 'RequestTimeout', 'ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN', 'ESOCKET', 'ETIMEOUT']);

/** SMTP (Mailpit locally) and SES share one nodemailer pipeline. */
@Injectable()
export class NodemailerEmailProvider extends EmailProvider {
  readonly name: 'ses' | 'smtp';
  private readonly transport: Transporter;

  constructor(@Inject('APP_CONFIG') private readonly config: AppConfig) {
    super();
    this.name = config.email.provider;
    if (config.email.provider === 'ses' && config.email.ses) {
      this.transport = createTransport({ SES: { sesClient: new SESv2Client({ region: config.email.ses.region }), SendEmailCommand } } as never);
    } else {
      const smtp = config.email.smtp ?? { host: 'localhost', port: 1025 };
      this.transport = createTransport({ host: smtp.host, port: smtp.port, secure: false, ignoreTLS: true, connectionTimeout: 10_000, socketTimeout: 20_000 });
    }
  }

  async send(msg: OutboundEmail): Promise<{ providerMessageId: string }> {
    try {
      const info = await this.transport.sendMail({
        from: msg.from, replyTo: msg.replyTo, to: msg.to, subject: msg.subject, html: msg.html, text: msg.text,
        attachments: msg.attachments.map((a) => ({ filename: a.filename, content: a.content, contentType: a.contentType, ...(a.cid ? { cid: a.cid } : {}) })),
        ...(this.name === 'ses' && this.config.email.ses
          ? { ses: { ConfigurationSetName: this.config.email.ses.configurationSet, EmailTags: Object.entries(msg.tags).map(([Name, Value]) => ({ Name, Value })) } }
          : {}),
      } as never);
      return { providerMessageId: String(info.messageId ?? '').replace(/^<|>$/g, '') };
    } catch (e) {
      throw classifySendError(e);
    }
  }
}

export function classifySendError(e: unknown): EmailSendError {
  if (e instanceof EmailSendError) return e;
  const err = e as { name?: string; code?: string; responseCode?: number; message?: string; $metadata?: { httpStatusCode?: number } };
  const code = err.name && err.name !== 'Error' ? err.name : (err.code ?? 'SendError');
  const smtp = err.responseCode;
  const http = err.$metadata?.httpStatusCode;
  const retryable = RETRYABLE_CODES.has(code) || RETRYABLE_CODES.has(err.code ?? '') || (typeof smtp === 'number' && smtp >= 400 && smtp < 500) || (typeof http === 'number' && (http >= 500 || http === 429));
  return new EmailSendError(retryable, code, (err.message ?? 'send failed').slice(0, 300));
}
