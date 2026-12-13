export interface SentMessage {
  to: string; subject: string; html: string; text?: string; attachments?: { cid: string; filename: string; content: Buffer }[];
  providerMessageId: string;
}
export type FailKind = 'temporary' | 'permanent';

/** In-memory email provider. B15 (invites) binds this to the real `EmailProvider` token. */
export class FakeEmailProvider {
  readonly sent: SentMessage[] = [];
  private failures: { kind: FailKind; remaining: number }[] = [];
  private seq = 0;

  failNext(n: number, kind: FailKind = 'temporary'): this {
    this.failures.push({ kind, remaining: n });
    return this;
  }

  async send(msg: Omit<SentMessage, 'providerMessageId'>): Promise<{ providerMessageId: string }> {
    const f = this.failures[0];
    if (f) {
      if (--f.remaining <= 0) this.failures.shift();
      const err = new Error(`fake provider ${f.kind} failure`) as Error & { kind: FailKind };
      err.kind = f.kind;
      throw err;
    }
    const providerMessageId = `fake-${++this.seq}`;
    this.sent.push({ ...msg, providerMessageId });
    return { providerMessageId };
  }

  reset(): void {
    this.sent.length = 0;
    this.failures = [];
    this.seq = 0;
  }
}
