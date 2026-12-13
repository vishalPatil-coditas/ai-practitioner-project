import { Body, Controller, Get, HttpCode, Post, Req, Res, UseInterceptors } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Inject } from '@nestjs/common';
import { Clock, Public, RateLimit, Roles, noContent, ok, zodPipe } from '../../../common';
import type { AppConfig } from '../../../config/app-config';
import type { AuthedRequest } from '../auth-context';
import { ChangeCredentialBody, EmptyBody, LoginBody, UnlockBody, type ChangeCredentialInput, type LoginInput } from '../dto/auth.schemas';
import { NoStoreInterceptor } from '../no-store.interceptor';
import { AuthService } from '../services/auth.service';
import { clearSessionCookie, readCookie, setSessionCookie } from '../services/session-cookie';
import { SessionService } from '../services/session.service';

type Req_ = Request & AuthedRequest;

@Controller('auth')
@UseInterceptors(NoStoreInterceptor)
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    private readonly clock: Clock,
    @Inject('APP_CONFIG') private readonly config: AppConfig,
  ) {}

  @Post('login')
  @Public()
  @HttpCode(200)
  @RateLimit('LOGIN')
  async login(@Body(zodPipe(LoginBody)) body: LoginInput, @Req() req: Req_, @Res({ passthrough: true }) res: Response) {
    let presented: string | undefined;
    const raw = readCookie(req.headers.cookie, this.config.cookie.name);
    if (raw) presented = (await this.sessions.validate(raw))?.id;
    const r = await this.auth.login(body, presented);
    setSessionCookie(res, this.config, r.token, r.expiresAt);
    return ok(r.me);
  }

  @Post('logout')
  @Roles('security', 'ta')
  @HttpCode(204)
  async logout(@Body(zodPipe(EmptyBody)) _b: unknown, @Req() req: Req_, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.authSession!);
    clearSessionCookie(res, this.config);
    return noContent();
  }

  @Get('me')
  @Roles('security', 'ta')
  me(@Req() req: Req_) {
    return ok(this.auth.toMe(req.authUser!, req.authSession!, true));
  }

  @Post('lock')
  @Roles('security')
  @HttpCode(200)
  async lock(@Body(zodPipe(EmptyBody)) _b: unknown, @Req() req: Req_) {
    if (req.authSession!.lockedAt) return ok({ session: { locked: true } });
    await this.auth.lock(req.authSession!);
    return ok({ session: { locked: true } });
  }

  @Post('unlock')
  @Roles('security')
  @HttpCode(204)
  @RateLimit('SENSITIVE_WRITE')
  async unlock(@Body(zodPipe(UnlockBody)) body: { secret: string }, @Req() req: Req_) {
    await this.auth.unlock(req.authSession!, req.authUser!, body.secret);
    return noContent();
  }

  @Post('activity')
  @Roles('security')
  @HttpCode(204)
  async activity(@Body(zodPipe(EmptyBody)) _b: unknown, @Req() req: Req_) {
    await this.sessions.touch(req.authSession!.id, this.clock.now());
    return noContent();
  }

  @Post('change-credential')
  @Roles('ta')
  @HttpCode(204)
  @RateLimit('SENSITIVE_WRITE')
  async changeCredential(@Body(zodPipe(ChangeCredentialBody)) body: ChangeCredentialInput, @Req() req: Req_) {
    await this.auth.changeCredential(req.authSession!, req.authUser!, body);
    return noContent();
  }
}
