import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { FavoriteFolder } from '@platform/shared';
import { builtInVideoIds } from '@platform/shared/built-in-video-ids.js';
import { defaultFavoriteFolderName } from '@platform/shared/favorite-folders.js';
import { openFilms } from '@platform/shared/open-films.js';
import { InfrastructureService } from './infrastructure/infrastructure.service.js';

const catalog = new Set([...Object.values(builtInVideoIds), ...openFilms.map(({ id }) => id)]);
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const visibleVideo = { status: 'PUBLISHED', deletedAt: null } as const;

@Injectable()
export class FavoriteFoldersService {
  constructor(private readonly infrastructure: InfrastructureService) {}
  private get db() { return this.infrastructure.database; }

  private async defaultFolder(userId: string) {
    const data = { userId, name: defaultFavoriteFolderName };
    const query = { where: { userId_name: data }, select: { id: true } } as const;
    const folder = await this.db.favoriteFolder.findUnique(query);
    if (folder) return folder;
    await this.db.favoriteFolder.createMany({ data, skipDuplicates: true });
    return this.db.favoriteFolder.findUniqueOrThrow(query);
  }

  async list(userId: string): Promise<FavoriteFolder[]> {
    await this.defaultFolder(userId);
    const folders = await this.db.favoriteFolder.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true, name: true,
        items: { orderBy: [{ createdAt: 'desc' }, { videoKey: 'asc' }], select: { videoKey: true } },
      },
    });
    return folders.map(({ id, name, items }) => ({ id, name, videoIds: items.map(({ videoKey }) => videoKey) }));
  }

  async create(userId: string, input: unknown): Promise<FavoriteFolder> {
    const name = typeof input === 'string' ? input.normalize('NFC').trim() : '';
    if (!name || name.length > 40 || /[\x00-\x1f\x7f]/.test(name)) {
      throw new BadRequestException('请输入 1 到 40 个字符的收藏夹名称。');
    }
    await this.defaultFolder(userId);
    const [folder] = await this.db.favoriteFolder.createManyAndReturn({
      data: { userId, name }, select: { id: true, name: true }, skipDuplicates: true,
    });
    if (!folder) throw new ConflictException('已存在同名收藏夹。');
    return { ...folder, videoIds: [] };
  }

  async membership(userId: string, folderId: string, input: unknown, saved: unknown) {
    if (typeof input !== 'string' || typeof saved !== 'boolean' || (!catalog.has(input) && !uuid.test(input))) {
      throw new BadRequestException('收藏操作无效。');
    }
    const folder = await this.db.favoriteFolder.findFirst({ where: { id: folderId, userId }, select: { id: true } });
    if (!folder) throw new NotFoundException('收藏夹未找到。');
    const videoKey = uuid.test(input) ? input.toLowerCase() : input;
    const data = { folderId, videoKey };
    if (!saved) {
      await this.db.favoriteFolderItem.deleteMany({ where: data });
      return;
    }
    if (!catalog.has(videoKey) && !(await this.db.video.findFirst({ where: { id: videoKey, ...visibleVideo }, select: { id: true } }))) {
      throw new NotFoundException('视频未找到。');
    }
    await this.db.favoriteFolderItem.createMany({ data, skipDuplicates: true });
  }

  async importDefaults(userId: string, input: unknown) {
    if (!Array.isArray(input) || input.length > 100 || input.some((id) => typeof id !== 'string')) {
      throw new BadRequestException('收藏列表无效。');
    }
    const ids = new Set<string>(input.map((id: string) => uuid.test(id) ? id.toLowerCase() : id));
    const local = [...ids].filter((id) => catalog.has(id));
    const uploads = await this.db.video.findMany({
      where: { ...visibleVideo, id: { in: [...ids].filter((id) => uuid.test(id)) } }, select: { id: true },
    });
    const folder = await this.defaultFolder(userId);
    await this.db.favoriteFolderItem.createMany({
      data: [...local, ...uploads.map(({ id }) => id)].map((videoKey) => ({ folderId: folder.id, videoKey })),
      skipDuplicates: true,
    });
  }
}
