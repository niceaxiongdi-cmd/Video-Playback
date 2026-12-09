import { Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req, Res, StreamableFile, UnauthorizedException } from '@nestjs/common';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AuthService, requireAppRequest } from './auth.service.js';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('code')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  code(@Req() request: IncomingMessage, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.auth.sendCode(request, body ?? {});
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

  @Get('avatars/:id')
  @Header('Cache-Control', 'public, max-age=300')
  @Header('X-Content-Type-Options', 'nosniff')
  async avatar(@Param('id', new ParseUUIDPipe()) id: string) {
    return new StreamableFile(await this.auth.avatar(id), { type: 'image/jpeg' });
  }

  @Post('me/phone/old-code')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  oldPhoneCode(@Req() request: IncomingMessage, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.auth.sendPhoneChangeCode(request, body ?? {}, 'old');
  }

  @Post('me/phone/verify-old')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  verifyOldPhone(@Req() request: IncomingMessage, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.auth.verifyOldPhone(request, body ?? {});
  }

  @Post('me/phone/new-code')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  newPhoneCode(@Req() request: IncomingMessage, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.auth.sendPhoneChangeCode(request, body ?? {}, 'new');
  }

  @Patch('me/phone')
  @Header('Cache-Control', 'no-store')
  updatePhone(@Req() request: IncomingMessage, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.auth.updatePhone(request, body ?? {});
  }

  @Post('logout')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  logout(@Req() request: IncomingMessage, @Res({ passthrough: true }) response: ServerResponse) {
    requireAppRequest(request);
    return this.auth.logout(request, response);
  }
}
