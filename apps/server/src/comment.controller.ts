import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { AuthService, requireAppRequest } from './auth.service.js';
import { CommentService } from './comment.service.js';

@Controller('videos/:id/comments')
export class CommentController {
  constructor(private readonly auth: AuthService, private readonly comments: CommentService) {}

  @Get()
  list(@Param('id', ParseUUIDPipe) id: string, @Query() query: { parentId?: string; page?: string; limit?: string }) {
    return this.comments.list(id, query);
  }

  @Post()
  async create(@Param('id', ParseUUIDPipe) id: string, @Req() request: IncomingMessage, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.comments.create(id, await this.auth.requireAccount(request), body ?? {});
  }
}
