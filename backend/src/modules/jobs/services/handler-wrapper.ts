import { Logger } from '@nestjs/common';
import { Clock, RequestContext } from '../../../common';

export interface JobMeta {
  id: string;
  name: string;
  attempt: number;
  retryLimit: number;
}
export type JobHandler<T = unknown> = (data: T, meta: JobMeta) => Promise<void>;

const logger = new Logger('Jobs');

/** System actor context `job:{name}:{id}`, timing, and failure logging (R12, R50). Rethrows so pg-boss retries. */
export async function runWrapped<T>(ctx: RequestContext, clock: Clock, handler: JobHandler<T>, data: T, meta: JobMeta): Promise<void> {
  const started = Date.now(); // eslint-disable-line no-restricted-syntax -- duration measurement only, not business time
  try {
    await ctx.runAsSystem(meta.name, clock.now(), () => handler(data, meta), `job:${meta.name}:${meta.id}`.slice(0, 40));
    logger.debug(`job.completed ${meta.name} ${meta.id} ${Date.now() - started}ms`); // eslint-disable-line no-restricted-syntax
  } catch (err) {
    const willRetry = meta.attempt < meta.retryLimit;
    const fields = { jobName: meta.name, jobId: meta.id, attempt: meta.attempt, retryLimit: meta.retryLimit, willRetry, durationMs: Date.now() - started }; // eslint-disable-line no-restricted-syntax
    const stack = (err as Error).stack;
    if (willRetry) logger.warn(`job.failed ${JSON.stringify(fields)} ${stack}`);
    else logger.error(`job.failed_final ${JSON.stringify(fields)} ${stack}`);
    throw err;
  }
}
