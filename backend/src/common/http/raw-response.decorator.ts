import { SetMetadata } from '@nestjs/common';

export const RAW_RESPONSE = 'ivm:raw-response';
/** Opt out of the {data} envelope (CSV streams, files). */
export const RawResponse = () => SetMetadata(RAW_RESPONSE, true);

export const WEAK_ETAG = 'ivm:weak-etag';
/** Snapshot/list endpoints: weak ETag over canonical JSON, excluding volatile keys; If-None-Match → 304. */
export const WeakEtag = (opts: { exclude?: string[] } = {}) => SetMetadata(WEAK_ETAG, { exclude: opts.exclude ?? ['serverTime', 'computedAt', 'asOf'] });
