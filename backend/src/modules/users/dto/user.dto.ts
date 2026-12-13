import type { User } from '@prisma/client';

export interface UserDTO {
  id: string;
  username: string;
  displayName: string;
  role: 'admin' | 'ta' | 'security';
  active: boolean;
  mustChangeCredential: boolean;
  lockedUntil: Date | null;
  lastLoginAt: Date | null;
  version: number;
}

/** Never exposes credentialHash or failedAttempts. `lockedUntil` is null once in the past. */
export function toUserDto(u: User, now: Date): UserDTO {
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    role: u.role,
    active: u.active,
    mustChangeCredential: u.role === 'security' ? false : u.mustChangeCredential,
    lockedUntil: u.lockedUntil && u.lockedUntil > now ? u.lockedUntil : null,
    lastLoginAt: u.lastLoginAt,
    version: u.version,
  };
}
