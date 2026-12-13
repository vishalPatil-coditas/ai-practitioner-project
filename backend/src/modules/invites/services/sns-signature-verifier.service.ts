import { Inject, Injectable } from '@nestjs/common';
import { createVerify } from 'node:crypto';
import type { AppConfig } from '../../../config/app-config';
import { Clock } from '../../../common';

export abstract class SnsCertFetcher {
  abstract fetch(url: string): Promise<string>;
}

/** Default fetcher: HTTPS GET, no redirects, 3 s timeout (R51). Tests override it with a fixture certificate. */
@Injectable()
export class HttpsSnsCertFetcher extends SnsCertFetcher {
  async fetch(url: string): Promise<string> {
    const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(3000) });
    if (!res.ok) throw new Error(`certificate fetch failed: ${res.status}`);
    return res.text();
  }
}

export interface SnsEnvelope {
  Type: string;
  MessageId: string;
  TopicArn: string;
  Message: string;
  Timestamp: string;
  SignatureVersion: string;
  Signature: string;
  SigningCertURL: string;
  Subject?: string;
  Token?: string;
  SubscribeURL?: string;
  UnsubscribeURL?: string;
}

const CERT_HOST = /^sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$/;
const FIELDS: Record<string, string[]> = {
  Notification: ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type'],
  SubscriptionConfirmation: ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'],
  UnsubscribeConfirmation: ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'],
};

/** Cheap checks first (R51). Returns true only when every check passes; never says which one failed (R60). */
@Injectable()
export class SnsSignatureVerifier {
  private readonly certs = new Map<string, { pem: string; at: number }>();

  constructor(private readonly fetcher: SnsCertFetcher, private readonly clock: Clock, @Inject('APP_CONFIG') private readonly config: AppConfig) {}

  canonical(m: SnsEnvelope): string {
    const names = FIELDS[m.Type] ?? [];
    return names.filter((n) => (m as unknown as Record<string, unknown>)[n] !== undefined).map((n) => `${n}\n${(m as unknown as Record<string, string>)[n]}\n`).join('');
  }

  async verify(m: SnsEnvelope): Promise<boolean> {
    try {
      const sns = this.config.email.sns;
      if (!m || typeof m !== 'object' || !FIELDS[m.Type]) return false;
      if (!sns || m.TopicArn !== sns.topicArn) return false;
      if (m.SignatureVersion !== '1' && m.SignatureVersion !== '2') return false;
      const u = new URL(m.SigningCertURL);
      if (u.protocol !== 'https:' || !CERT_HOST.test(u.hostname) || !u.pathname.endsWith('.pem')) return false;
      if (sns.verifySignature === false && this.config.env !== 'production') return true; // INVITES-Q3: only the RSA check is skipped
      const now = this.clock.now().getTime();
      let c = this.certs.get(m.SigningCertURL);
      if (!c || now - c.at > 3_600_000) {
        c = { pem: await this.fetcher.fetch(m.SigningCertURL), at: now };
        this.certs.set(m.SigningCertURL, c);
      }
      const v = createVerify(m.SignatureVersion === '2' ? 'RSA-SHA256' : 'RSA-SHA1');
      v.update(this.canonical(m), 'utf8');
      return v.verify(c.pem, m.Signature, 'base64');
    } catch {
      return false;
    }
  }
}
