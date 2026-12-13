import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { classifyPrismaError } from './prisma-errors';
import { discardCommitCallbacks, takeCommitCallbacks, type TxClient } from './tx';

export interface TransactionOptions {
  isolation?: 'ReadCommitted' | 'Serializable';
  maxWaitMs?: number;
  timeoutMs?: number;
}

const MAX_RETRIES = 2;
const SLOW_QUERY_MS = 250;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Prisma');

  constructor() {
    super({ log: [{ emit: 'event', level: 'query' }] });
    // Slow-query log: duration and SQL text only, never parameters (PII).
    (this as unknown as { $on: (e: 'query', cb: (q: { duration: number; query: string }) => void) => void }).$on('query', (q) => {
      if (q.duration > SLOW_QUERY_MS) this.logger.warn(`slow query ${q.duration}ms: ${q.query}`);
    });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  /**
   * The only way to get a TxClient. After-commit callbacks (onCommit) run in order once the
   * transaction commits; they are dropped on rollback. Serialization failures retry up to 2x.
   */
  async transaction<T>(fn: (tx: TxClient) => Promise<T>, opts: TransactionOptions = {}): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      let captured: TxClient | undefined;
      try {
        const result = await this.$transaction(
          async (tx) => {
            captured = tx;
            return fn(tx);
          },
          { isolationLevel: opts.isolation, maxWait: opts.maxWaitMs ?? 5000, timeout: opts.timeoutMs ?? 10000 },
        );
        const callbacks = captured ? takeCommitCallbacks(captured) : [];
        for (const cb of callbacks) {
          try {
            await cb();
          } catch (err) {
            this.logger.error(`after-commit callback failed: ${(err as Error).message}`);
          }
        }
        return result;
      } catch (err) {
        if (captured) discardCommitCallbacks(captured);
        if (attempt < MAX_RETRIES && classifyPrismaError(err).kind === 'serialization') {
          await sleep(25 + Math.floor(Math.random() * 75));
          continue;
        }
        throw err;
      }
    }
  }

  /** Use the caller's transaction when given, else this client. */
  client(tx?: TxClient): TxClient | this {
    return tx ?? this;
  }
}
