import { Controller, Get, Header, Param, Query, Req } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { AuthService } from './auth.service.js';
import { MessagesService } from './messages.service.js';
import { validUid } from './users.service.js';

@Controller('messages')
export class MessagesController {
  constructor(private readonly auth: AuthService, private readonly messages: MessagesService) {}

  @Get('recent')
  @Header('Cache-Control', 'private, no-store')
  async recent(@Req() request: IncomingMessage) {
    return this.messages.recent((await this.auth.requireAccount(request)).id);
  }

  @Get('conversations')
  @Header('Cache-Control', 'private, no-store')
  async conversations(@Req() request: IncomingMessage, @Query('page') page?: string) {
    const viewer = await this.auth.requireAccount(request);
    return this.messages.conversations(viewer.id, viewer.uid, page);
  }

  @Get('conversations/:uid')
  @Header('Cache-Control', 'private, no-store')
  async history(@Req() request: IncomingMessage, @Param('uid') uid: string, @Query('page') page?: string) {
    return this.messages.history((await this.auth.requireAccount(request)).id, validUid(uid), page);
  }
}
