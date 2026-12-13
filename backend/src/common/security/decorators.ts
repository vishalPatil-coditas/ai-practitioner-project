import { SetMetadata } from '@nestjs/common';

export type Role = 'admin' | 'ta' | 'security';
export const ROLES_META = 'ivm:roles';
export const PUBLIC_META = 'ivm:public';
export const SKIP_CSRF_META = 'ivm:skip-csrf';
export const RATE_LIMIT_META = 'ivm:rate-limit';
export const SKIP_THROTTLE_META = 'ivm:skip-throttle';

export const Roles = (...roles: Role[]) => SetMetadata(ROLES_META, roles);
export const Public = () => SetMetadata(PUBLIC_META, true);
/** Only POST /webhooks/ses (authenticated by the SNS signature). */
export const SkipCsrf = () => SetMetadata(SKIP_CSRF_META, true);
export const SkipThrottle = () => SetMetadata(SKIP_THROTTLE_META, true);
