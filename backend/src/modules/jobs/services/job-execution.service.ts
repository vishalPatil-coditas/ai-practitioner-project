import { Injectable } from '@nestjs/common';
import { PrismaService, Prisma, type TxClient } from '../../../database';

/** Once-per-key markers (R24): the marker and the work commit together; a throw leaves no marker. */
@Injectable()
export class JobExecutionService {
  constructor(private readonly prisma: PrismaService) {}

  async has(key: string, tx?: TxClient): Promise<boolean> {
    return (await this.prisma.client(tx).jobExecution.count({ where: { key } })) > 0;
  }

  async runOnce<T>(key: string, jobName: string, fn: (tx: TxClient) => Promise<T>): Promise<{ skipped: true } | { skipped: false; result: T }> {
    return this.prisma.transaction(async (tx) => {
      const inserted = await tx.$executeRaw(Prisma.sql`INSERT INTO "JobExecution" ("key", "jobName") VALUES (${key}, ${jobName}) ON CONFLICT ("key") DO NOTHING`);
      if (inserted === 0) return { skipped: true as const };
      return { skipped: false as const, result: await fn(tx) };
    });
  }

  async reset(key: string): Promise<number> {
    return (await this.prisma.jobExecution.deleteMany({ where: { key } })).count;
  }
}
