import { Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { AuthService, requireAppRequest } from './auth.service.js';
import { FavoriteFoldersService } from './favorite-folders.service.js';

@Controller('favorite-folders')
export class FavoriteFoldersController {
  constructor(private readonly auth: AuthService, private readonly favorites: FavoriteFoldersService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async list(@Req() request: IncomingMessage) {
    return this.favorites.list((await this.auth.requireAccount(request)).id);
  }

  @Post()
  async create(@Req() request: IncomingMessage, @Body() body: { name?: unknown }) {
    requireAppRequest(request);
    return this.favorites.create((await this.auth.requireAccount(request)).id, body?.name);
  }

  @Put('import-default')
  @HttpCode(204)
  async importDefaults(@Req() request: IncomingMessage, @Body() body: { videoIds?: unknown }) {
    requireAppRequest(request);
    await this.favorites.importDefaults((await this.auth.requireAccount(request)).id, body?.videoIds);
  }

  @Put(':folderId/videos')
  @HttpCode(204)
  async membership(@Req() request: IncomingMessage, @Param('folderId', ParseUUIDPipe) folderId: string, @Body() body: { videoId?: unknown; saved?: unknown }) {
    requireAppRequest(request);
    await this.favorites.membership((await this.auth.requireAccount(request)).id, folderId, body?.videoId, body?.saved);
  }
}
