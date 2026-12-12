import { Put, StreamableFile, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { AuthService, requireAppRequest } from './auth.service.js';
import { MessageSocket } from './message-socket.js';
import { MessagesService } from './messages.service.js';
import { validUid } from './users.service.js';

@Controller('messages')
export class MessagesController {
  constructor(private readonly auth: AuthService, private readonly messages: MessagesService, private readonly socket: MessageSocket) {}

  @Put('conversations/:uid/attachment/:kind')
  async upload(@Req() request: IncomingMessage, @Param('uid') uid: string, @Param('kind') kind: string) {
    requireAppRequest(request);
    const viewer = await this.auth.requireAccount(request);
    const sent = await this.messages.upload(viewer.id, uid, kind, request);
    this.socket.notifyDirectMessage(viewer.id, sent.recipientId, sent.message);
    return sent.message;
  }

  @Get('attachment/:id')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async attachment(@Req() request: IncomingMessage, @Param('id', ParseUUIDPipe) id: string) {
    const viewer = await this.auth.requireAccount(request);
    const { file, voice } = await this.messages.attachment(viewer.id, id);
    return new StreamableFile(file, voice ? { type: 'audio/wav', disposition: 'inline' } : { type: 'application/octet-stream', disposition: 'attachment' });
  }

  @Get('reviews')
  @Header('Cache-Control', 'private, no-store')
  async reviews(@Req() request: IncomingMessage, @Query('page') page?: string) {
    return this.messages.reviewNotices((await this.auth.requireAccount(request)).id, page);
  }

  @Get('reviews/unread')
  @Header('Cache-Control', 'private, no-store')
  async unreadReviews(@Req() request: IncomingMessage) {
    return this.messages.unreadReviewNotices((await this.auth.requireAccount(request)).id);
  }

  @Get('unread')
  @Header('Cache-Control', 'private, no-store')
  async unread(@Req() request: IncomingMessage) {
    return this.messages.unread((await this.auth.requireAccount(request)).id);
  }

  @Post('reviews/read')
  @HttpCode(204)
  async readAll(@Req() request: IncomingMessage) {
    requireAppRequest(request);
    const viewer = await this.auth.requireAccount(request);
    if (await this.messages.readReviewNotices(viewer.id)) this.socket.notifyReviewNotices(viewer.id, false);
  }

  @Post('reviews/:id/read')
  @HttpCode(204)
  async read(@Req() request: IncomingMessage, @Param('id', ParseUUIDPipe) id: string) {
    requireAppRequest(request);
    const viewer = await this.auth.requireAccount(request);
    if (await this.messages.readReviewNotices(viewer.id, id)) this.socket.notifyReviewNotices(viewer.id, false);
  }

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

  @Post('conversations/:uid/read/:id')
  @HttpCode(204)
  async readConversation(@Req() request: IncomingMessage, @Param('uid') uid: string, @Param('id', ParseUUIDPipe) id: string) {
    requireAppRequest(request);
    const viewer = await this.auth.requireAccount(request);
    if (await this.messages.readConversation(viewer.id, validUid(uid), id)) {
      this.socket.notifyDirectMessagesRead(viewer.id);
    }
  }
}
