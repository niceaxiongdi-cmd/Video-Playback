import { Body, Controller, Get, Header, Param, Patch, Query, Req } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { AuthService, requireAppRequest } from './auth.service.js';
import { UsersService, validUid } from './users.service.js';

@Controller('users')
export class UsersController {
  constructor(private readonly auth: AuthService, private readonly users: UsersService) {}

  @Get('mentions')
  @Header('Cache-Control', 'private, no-store')
  async mentions(@Req() request: IncomingMessage, @Query() query: { q?: string; page?: string }) {
    const viewer = await this.auth.requireAccount(request);
    return this.users.mentions(viewer.id, query);
  }

  @Get('search')
  @Header('Cache-Control', 'private, no-store')
  async search(@Req() request: IncomingMessage, @Query() query: { q?: string; page?: string; limit?: string; match?: string }) {
    return this.users.search(query, (await this.auth.me(request)).user?.id);
  }

  @Get('search/exact')
  @Header('Cache-Control', 'private, no-store')
  async exact(@Req() request: IncomingMessage, @Query('q') query: unknown) {
    return { match: await this.users.exactNickname(query, (await this.auth.me(request)).user?.id) };
  }

  @Get(':uid')
  @Header('Cache-Control', 'private, no-store')
  async profile(@Req() request: IncomingMessage, @Param('uid') uid: string) {
    return this.users.profile(validUid(uid), (await this.auth.current(request))?.id);
  }

  @Get(':uid/connections')
  @Header('Cache-Control', 'private, no-store')
  async connections(@Req() request: IncomingMessage, @Param('uid') uid: string, @Query() query: { kind?: string; page?: string; limit?: string }) {
    return this.users.connections(validUid(uid), query.kind, query, (await this.auth.current(request))?.id);
  }

  @Patch(':uid/follow')
  async follow(@Req() request: IncomingMessage, @Param('uid') uid: string, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.users.follow(validUid(uid), (await this.auth.requireAccount(request)).id, body?.following);
  }
}

@Controller('admin/users')
export class AdminUsersController {
  constructor(private readonly auth: AuthService, private readonly users: UsersService) {}

  @Patch(':uid/status')
  async moderate(@Req() request: IncomingMessage, @Param('uid') uid: string, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.users.moderate(validUid(uid), (await this.auth.requireAccount(request, true)).id, body?.banned);
  }
}
