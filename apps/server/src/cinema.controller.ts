import { Body, Controller, Get, Header, HttpCode, NotFoundException, Param, Post, Req } from '@nestjs/common';
import type { CinemaInvitationResult } from '@platform/shared';
import type { IncomingMessage } from 'node:http';
import { AuthService, requireAppRequest } from './auth.service.js';
import { CinemaService } from './cinema.service.js';
import { AuthCodeService } from './auth-code.service.js';
import { MessagesService } from './messages.service.js';
import { MessageSocket } from './message-socket.js';

@Controller('cinema/rooms')
export class CinemaController {
  constructor(
    private readonly auth: AuthService,
    private readonly cinema: CinemaService,
    private readonly messages: MessagesService,
    private readonly socket: MessageSocket,
    private readonly codes: AuthCodeService,
  ) {}

  private async invitationPath(id: string) {
    const room = await this.cinema.room(id);
    if (!room) throw new NotFoundException('影院不存在或邀请链接已失效。');
    return '/cinema/' + room.videoId + '/' + room.id;
  }

  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  async room(@Req() request: IncomingMessage, @Param('id') id: string) {
    await this.auth.requireAccount(request);
    const room = await this.cinema.room(id);
    if (!room) throw new NotFoundException('影院不存在或邀请链接已失效。');
    return room;
  }

  @Post()
  async create(@Req() request: IncomingMessage, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.cinema.create(await this.auth.requireAccount(request), body ?? {});
  }

  @Get(':id/friends')
  @Header('Cache-Control', 'private, no-store')
  async friends(@Req() request: IncomingMessage, @Param('id') id: string) {
    const viewer = await this.auth.requireAccount(request);
    return this.messages.cinemaFriends(viewer.id, await this.invitationPath(id));
  }

  @Post(':id/invitations')
  @HttpCode(200)
  async invite(@Req() request: IncomingMessage, @Param('id') id: string, @Body() body: Record<string, unknown> = {}): Promise<CinemaInvitationResult> {
    requireAppRequest(request);
    const viewer = await this.auth.requireAccount(request);
    const path = await this.invitationPath(id);
    await this.codes.limit('cinema-invitation', viewer.id, 60);
    const sent = await this.messages.inviteToCinema(viewer.id, body?.uid, path);
    if (sent.message) this.socket.notifyDirectMessage(viewer.id, sent.recipientId, sent.message);
    return { sent: Boolean(sent.message), retryAfterMs: sent.retryAfterMs };
  }
}
