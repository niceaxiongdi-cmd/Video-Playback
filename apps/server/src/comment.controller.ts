import { Body, Controller, ForbiddenException, Get, Header, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { AuthService, requireAppRequest } from './auth.service.js';
import { CommentService } from './comment.service.js';

@Controller('videos/:id/comments')
export class CommentController {
  constructor(private readonly auth: AuthService, private readonly comments: CommentService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async list(@Req() request: IncomingMessage, @Param('id', ParseUUIDPipe) id: string, @Query() query: { parentId?: string; page?: string; limit?: string }) {
    if (await this.auth.current(request)) return this.comments.list(id, query);
    if (query.parentId !== undefined) throw new ForbiddenException('查看完整回复请先登录。');
    return this.comments.preview(id);
  }

  @Post()
  async create(@Param('id', ParseUUIDPipe) id: string, @Req() request: IncomingMessage, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.comments.create(id, await this.auth.requireAccount(request), body ?? {});
  }
}
