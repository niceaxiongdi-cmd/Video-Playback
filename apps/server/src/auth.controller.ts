import { Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req, Res, StreamableFile, UnauthorizedException } from '@nestjs/common';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AuthService, requireAppRequest } from './auth.service.js';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Get('development-login')
  @Header('Cache-Control', 'no-store')
  async developmentLogin() {
    return { demo: await this.auth.canShowDemoCredentials() };
  }

  @Post('code')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  code(@Req() request: IncomingMessage, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.auth.sendCode(request, body ?? {});
  }

  @Post('password-reset/code')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  passwordResetCode(@Req() request: IncomingMessage, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.auth.sendPasswordResetCode(request, body ?? {});
  }

  @Post('password-reset')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  passwordReset(@Req() request: IncomingMessage, @Res({ passthrough: true }) response: ServerResponse, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.auth.resetPassword(request, response, body ?? {});
  }

  @Post('register')
  @Header('Cache-Control', 'no-store')
  register(@Req() request: IncomingMessage, @Res({ passthrough: true }) response: ServerResponse, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.auth.register(request, response, body ?? {});
  }

  @Post('login')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  login(@Req() request: IncomingMessage, @Res({ passthrough: true }) response: ServerResponse, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.auth.login(request, response, body ?? {});
  }

  @Get('me')
  @Header('Cache-Control', 'no-store')
  me(@Req() request: IncomingMessage) {
    return this.auth.me(request);
  }

  @Post('refresh')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  async refresh(@Req() request: IncomingMessage, @Res({ passthrough: true }) response: ServerResponse) {
    requireAppRequest(request);
    if (!await this.auth.refresh(request, response)) throw new UnauthorizedException('登录会话已失效，请重新登录。');
  }

  @Patch('me')
  @Header('Cache-Control', 'no-store')
  update(@Req() request: IncomingMessage, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.auth.update(request, body ?? {});
  }

  @Post('me/close/code')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  sendCloseCode(@Req() request: IncomingMessage, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.auth.sendCloseCode(request, body ?? {});
  }

  @Post('me/close')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  closeAccount(@Req() request: IncomingMessage, @Res({ passthrough: true }) response: ServerResponse, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.auth.closeAccount(request, response, body ?? {});
  }

  @Get('avatars/:id')
  @Header('Cache-Control', 'public, max-age=300')
  @Header('X-Content-Type-Options', 'nosniff')
  async avatar(@Param('id', new ParseUUIDPipe()) id: string) {
    return new StreamableFile(await this.auth.avatar(id), { type: 'image/jpeg' });
  }

  @Post('me/contact/code')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  contactBindingCode(@Req() request: IncomingMessage, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.auth.sendContactBindingCode(request, body ?? {});
  }

  @Patch('me/contact')
  @Header('Cache-Control', 'no-store')
  bindContact(@Req() request: IncomingMessage, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.auth.bindContact(request, body ?? {});
  }

  @Post('me/phone/old-code')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  oldPhoneCode(@Req() request: IncomingMessage, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.auth.sendContactChangeCode(request, body ?? {}, 'phone', 'old');
  }

  @Post('me/phone/verify-old')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  verifyOldPhone(@Req() request: IncomingMessage, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.auth.verifyOldContact(request, body ?? {}, 'phone');
  }

  @Post('me/phone/new-code')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  newPhoneCode(@Req() request: IncomingMessage, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.auth.sendContactChangeCode(request, body ?? {}, 'phone', 'new');
  }

  @Patch('me/phone')
  @Header('Cache-Control', 'no-store')
  updatePhone(@Req() request: IncomingMessage, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.auth.updateContact(request, body ?? {}, 'phone');
  }

  @Post('me/email/old-code')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  oldEmailCode(@Req() request: IncomingMessage, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.auth.sendContactChangeCode(request, body ?? {}, 'email', 'old');
  }

  @Post('me/email/verify-old')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  verifyOldEmail(@Req() request: IncomingMessage, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.auth.verifyOldContact(request, body ?? {}, 'email');
  }

  @Post('me/email/new-code')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  newEmailCode(@Req() request: IncomingMessage, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.auth.sendContactChangeCode(request, body ?? {}, 'email', 'new');
  }

  @Patch('me/email')
  @Header('Cache-Control', 'no-store')
  updateEmail(@Req() request: IncomingMessage, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.auth.updateContact(request, body ?? {}, 'email');
  }

  @Post('logout')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  logout(@Req() request: IncomingMessage, @Res({ passthrough: true }) response: ServerResponse) {
    requireAppRequest(request);
    return this.auth.logout(request, response);
  }
}
