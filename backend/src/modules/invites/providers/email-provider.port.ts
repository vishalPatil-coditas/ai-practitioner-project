export interface OutboundEmail {
  from: string;
  replyTo?: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  attachments: { cid?: string; filename: string; content: Buffer; contentType: string }[];
  /** SES tags / correlation. */
  tags: Record<string, string>;
}

export class EmailSendError extends Error {
  constructor(readonly retryable: boolean, readonly code: string, message: string) {
    super(message);
    this.name = 'EmailSendError';
  }
}

/** Port: adapters for SES and SMTP implement it; tests bind a fake. */
export abstract class EmailProvider {
  abstract readonly name: 'ses' | 'smtp';
  abstract send(msg: OutboundEmail): Promise<{ providerMessageId: string }>;
}
