import { Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AuthService, requireAppRequest } from './auth.service.js';
import { VideoService } from './video.service.js';

@Controller('videos')
export class VideoController {
  constructor(private readonly auth: AuthService, private readonly videos: VideoService) {}

  @Get()
  list(@Query('q') query?: string) { return this.videos.findPublished(query); }

  @Get('mine')
  @Header('Cache-Control', 'no-store')
  async mine(@Req() request: IncomingMessage) {
    return this.videos.mine(await this.auth.requireAccount(request));
  }

  @Get('mine/:id')
  @Header('Cache-Control', 'no-store')
  async owned(@Req() request: IncomingMessage, @Param('id', ParseUUIDPipe) id: string) {
    return this.videos.owned(id, await this.auth.requireAccount(request));
  }

  @Get(':id')
  published(@Param('id', ParseUUIDPipe) id: string) { return this.videos.published(id); }

  @Post()
  async create(@Req() request: IncomingMessage, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.videos.save(await this.auth.requireAccount(request), body ?? {});
  }

  @Patch(':id')
  async update(@Req() request: IncomingMessage, @Param('id', ParseUUIDPipe) id: string, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.videos.save(await this.auth.requireAccount(request), body ?? {}, id);
  }

  @Put(':id/source')
  async upload(@Req() request: IncomingMessage, @Param('id', ParseUUIDPipe) id: string) {
    requireAppRequest(request);
    return this.videos.upload(id, await this.auth.requireAccount(request), request);
  }

  @Post(':id/submit')
  @HttpCode(200)
  async submit(@Req() request: IncomingMessage, @Param('id', ParseUUIDPipe) id: string) {
    requireAppRequest(request);
    return this.videos.submit(id, await this.auth.requireAccount(request));
  }

  @Get(':id/media')
  async media(@Req() request: IncomingMessage, @Res() response: ServerResponse, @Param('id', ParseUUIDPipe) id: string) {
    await this.videos.media(id, await this.auth.current(request), request, response);
  }
}

@Controller('admin/videos')
export class VideoReviewController {
  constructor(private readonly auth: AuthService, private readonly videos: VideoService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async queue(@Req() request: IncomingMessage) {
    await this.auth.requireAccount(request, true);
    return this.videos.reviewQueue();
  }

  @Post(':id/review')
  @HttpCode(204)
  async review(@Req() request: IncomingMessage, @Param('id', ParseUUIDPipe) id: string, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    await this.auth.requireAccount(request, true);
    await this.videos.review(id, body?.decision);
  }
}
