import { Body, Controller, Delete, Get, Header, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, Res } from '@nestjs/common';
import { openFilms } from '@platform/shared/open-films.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AuthService, requireAppRequest } from './auth.service.js';
import { MessageSocket } from './message-socket.js';
import { VideoService, type VideoSearchQuery } from './video.service.js';
import { VideoRenditionsService } from './video-renditions.service.js';

@Controller('videos')
export class VideoController {
  constructor(private readonly auth: AuthService, private readonly videos: VideoService, private readonly renditions: VideoRenditionsService) {}

  @Get()
  list(@Query('q') query?: string) { return this.videos.findPublished(query); }

  @Get('search')
  search(@Query() query: VideoSearchQuery) { return this.videos.search(query); }

  @Get('open-films')
  @Header('Cache-Control', 'public, max-age=300')
  openFilms() {
    const categories = this.videos.listCategories();
    return openFilms.map((film) => ({
      ...film,
      categorySlug: categories.find(({ name }) => name === film.category)?.slug ?? null,
    }));
  }

  @Get('watch-recommendations')
  @Header('Cache-Control', 'no-store')
  watchRecommendations(@Query('id') id?: string, @Query('category') category?: string, @Query('tag') tags?: string | string[]) {
    return this.videos.watchRecommendations(id, category, tags);
  }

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

  @Get(':id/episodes')
  @Header('Cache-Control', 'no-store')
  episodes(@Param('id', ParseUUIDPipe) id: string) { return this.videos.episodes(id); }

  @Get(':id/engagement')
  @Header('Cache-Control', 'private, no-store')
  async engagement(@Req() request: IncomingMessage, @Param('id') id: string) {
    return this.videos.engagement(id, (await this.auth.current(request))?.id);
  }

  @Post(':id/share')
  async share(@Req() request: IncomingMessage, @Param('id') id: string) {
    requireAppRequest(request);
    return this.videos.recordShare(id, (await this.auth.current(request))?.id);
  }

  @Patch(':id/like')
  async like(@Req() request: IncomingMessage, @Param('id') id: string, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    return this.videos.setLike(id, (await this.auth.requireAccount(request)).id, body?.liked);
  }

  @Post(':id/click')
  @HttpCode(204)
  async click(@Req() request: IncomingMessage, @Param('id', ParseUUIDPipe) id: string) {
    requireAppRequest(request);
    await this.videos.recordClick(id);
  }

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

  @Delete(':id')
  @HttpCode(204)
  async remove(@Req() request: IncomingMessage, @Param('id', ParseUUIDPipe) id: string) {
    requireAppRequest(request);
    await this.videos.remove(id, await this.auth.requireAccount(request));
  }

  @Put(':id/source')
  async upload(@Req() request: IncomingMessage, @Param('id', ParseUUIDPipe) id: string) {
    requireAppRequest(request);
    return this.videos.upload(id, await this.auth.requireAccount(request), request);
  }

  @Put(':id/poster')
  @HttpCode(204)
  async uploadPoster(@Req() request: IncomingMessage, @Param('id', ParseUUIDPipe) id: string) {
    requireAppRequest(request);
    await this.videos.setCustomPoster(id, await this.auth.requireAccount(request), request);
  }

  @Delete(':id/poster')
  @HttpCode(204)
  async removePoster(@Req() request: IncomingMessage, @Param('id', ParseUUIDPipe) id: string) {
    requireAppRequest(request);
    await this.videos.setCustomPoster(id, await this.auth.requireAccount(request));
  }

  @Post(':id/submit')
  @HttpCode(200)
  async submit(@Req() request: IncomingMessage, @Param('id', ParseUUIDPipe) id: string) {
    requireAppRequest(request);
    return this.videos.submit(id, await this.auth.requireAccount(request));
  }

  @Get(':id/qualities')
  @Header('Cache-Control', 'no-store')
  qualities(@Param('id', ParseUUIDPipe) id: string) { return this.renditions.qualities(id); }

  @Get(':id/media')
  async media(@Req() request: IncomingMessage, @Res() response: ServerResponse, @Param('id', ParseUUIDPipe) id: string, @Query('quality') quality?: string) {
    await this.videos.media(id, await this.auth.current(request), request, response, quality);
  }

  @Get(':id/poster')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async poster(@Req() request: IncomingMessage, @Param('id', ParseUUIDPipe) id: string) {
    return this.videos.poster(id, await this.auth.current(request));
  }
}

@Controller()
export class CatalogController {
  constructor(private readonly videos: VideoService) {}

  @Get('categories')
  categories() { return this.videos.listCategories(); }

  @Get('tags')
  tags(@Query('q') query?: string) { return this.videos.listTags(query); }
}

@Controller('admin/videos')
export class VideoReviewController {
  constructor(private readonly auth: AuthService, private readonly videos: VideoService, private readonly socket: MessageSocket) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async queue(@Req() request: IncomingMessage) {
    const reviewer = await this.auth.requireAccount(request, true);
    return this.videos.reviewQueue(reviewer);
  }

  @Post(':id/review')
  @HttpCode(204)
  async review(@Req() request: IncomingMessage, @Param('id', ParseUUIDPipe) id: string, @Body() body: Record<string, unknown> = {}) {
    requireAppRequest(request);
    const reviewer = await this.auth.requireAccount(request, true);
    const uploaderId = await this.videos.review(id, reviewer, body?.decision, body?.updatedAt);
    this.socket.notifyReviewNotices(uploaderId, true);
  }
}
