import { Controller, ForbiddenException, Get, Header, Query, Req } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { isAdministrator } from '@platform/shared/account-role.js';
import { AuthService } from '../auth.service.js';
import { AiUsageService } from './usage.service.js';
@Controller('ai/usage')
export class AiUsageController {
  constructor(private readonly auth: AuthService, private readonly usage: AiUsageService) { }
  @Get()
  @Header('Cache-Control', 'private, no-store')
  async own(@Req() req: IncomingMessage, @Query('days') days?: string) {
    const viewer = await this.auth.requireAccount(req);
    return this.usage.read(viewer.id, Number(days || 7));
  }
  @Get('admin')
  @Header('Cache-Control', 'private, no-store')
  async global(@Req() req: IncomingMessage, @Query('days') days?: string) {
    const viewer = await this.auth.requireAccount(req);
    if (!isAdministrator(viewer.role)) throw new ForbiddenException();
    return this.usage.read(undefined, Number(days || 7));
  }
}
