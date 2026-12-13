import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Role, Session, User } from '@prisma/client';

export interface AuthContext {
  userId: string;
  role: Role;
  sessionId: string;
  deviceId: string | null;
  locked: boolean;
}

export interface AuthedRequest {
  auth?: AuthContext;
  authUser?: User;
  authSession?: Session;
}

export const CurrentAuth = createParamDecorator((_d: unknown, c: ExecutionContext): AuthContext => {
  const a = c.switchToHttp().getRequest<AuthedRequest>().auth;
  if (!a) throw new Error('CurrentAuth used on a route without a session');
  return a;
});
