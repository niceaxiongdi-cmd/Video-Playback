import { Body, Controller, ForbiddenException, Get, Header, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { AuthService, requireAppRequest } from './auth.service.js';
import { CommentService } from './comment.service.js';

@Controller('videos/:id/comments')
export class CommentController {
  constructor(private readonly auth: AuthService, private readonly comments: CommentService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async list(@Req() request: IncomingMessage, @Param('id') id: string, @Query() query: { sort?: string; conversation?: string; parentId?: string; page?: string; limit?: string }) {
    const viewer = await this.auth.current(request);
    if (viewer) return this.comments.list(id, query, viewer.id);
    if (query.parentId !== undefined || query.conversation !== undefined) throw new ForbiddenException('查看完整回复请先登录。');
    return this.comments.preview(id, undefined, query.sort);
  }

  @Post()
  async create(@Param('id') id: string, @Req() request: IncomingMessage, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.comments.create(id, await this.auth.requireAccount(request), body ?? {});
  }

  @Get(':commentId/assistant')
  @Header('Cache-Control', 'private, no-store')
  async assistantStatus(@Param('id') id: string, @Param('commentId', ParseUUIDPipe) commentId: string,
    @Req() request: IncomingMessage) {
    return this.comments.assistantStatus(id, commentId, (await this.auth.requireAccount(request)).id);
  }

  @Patch(':commentId/reaction')
  async react(@Param('id') id: string, @Param('commentId') commentId: string, @Req() request: IncomingMessage, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.comments.react(id, await this.auth.requireAccount(request), commentId, body?.reaction ?? null);
  }
}
