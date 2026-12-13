import { Inject, Injectable } from '@nestjs/common';
import * as argon2 from 'argon2';
import type { AppConfig } from '../../../config/app-config';

@Injectable()
export class CredentialHasher {
  private dummy?: Promise<string>;

  constructor(@Inject('APP_CONFIG') private readonly config: AppConfig) {}

  private get params() {
    const a = this.config.auth.argon2;
    return { type: argon2.argon2id as 2, memoryCost: a.memoryKiB, timeCost: a.timeCost, parallelism: a.parallelism };
  }

  private input(credential: string): string {
    return this.config.auth.pepper.reveal() + credential;
  }

  hash(credential: string): Promise<string> {
    return argon2.hash(this.input(credential), this.params);
  }

  async verify(hash: string, credential: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, this.input(credential));
    } catch {
      return false;
    }
  }

  needsRehash(hash: string): boolean {
    return argon2.needsRehash(hash, { memoryCost: this.params.memoryCost, timeCost: this.params.timeCost, parallelism: this.params.parallelism });
  }

  /** Burns the same time as a real verify, for unknown usernames. */
  async dummyVerify(credential = 'not-a-real-credential'): Promise<void> {
    this.dummy ??= this.hash('dummy-credential-for-timing');
    await this.verify(await this.dummy, credential);
  }
}
