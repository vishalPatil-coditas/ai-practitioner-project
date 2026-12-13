import { SetMetadata } from '@nestjs/common';

export const IDEMPOTENT_META = 'ivm:idempotent';
export const Idempotent = () => SetMetadata(IDEMPOTENT_META, true);
