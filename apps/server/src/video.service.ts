import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, PayloadTooLargeException, ServiceUnavailableException, StreamableFile, UnsupportedMediaTypeException } from '@nestjs/common';
import { Prisma } from '@platform/database';
import type { Account, CatalogTerm, PageResult, VideoCategory, VideoEngagement, VideoEpisode, VideoRecommendationCandidates, VideoRecord } from '@platform/shared';
import { isAdministrator } from '@platform/shared/account-role.js';
import { builtInVideoIds } from '@platform/shared/built-in-video-ids.js';
import { openFilms } from '@platform/shared/open-films.js';
import { randomSample, recommendationLimit } from '@platform/shared/recommendation-sample.js';
import { formatUid } from '@platform/shared/user-uid.js';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, open, rm } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { InfrastructureService } from './infrastructure/infrastructure.service.js';
import { pagination } from './pagination.js';
import { extractPoster } from './video-poster.js';
import { renditionHeights, renditionKey, VideoRenditionsService } from './video-renditions.service.js';

const maxUpload = 100 * 1024 * 1024;
const maxCover = 10 * 1024 * 1024;
const coverExtensions = new Map([['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp']]);
const categories: Record<VideoCategory, string> = { 旅行: 'travel', 自然: 'nature', 城市: 'city', 动画: 'animation', 生活: 'life', 科技: 'technology' };
const editable = ['DRAFT', 'REJECTED'] as const;
const latestSource = { where: { kind: 'SOURCE' }, orderBy: { createdAt: 'desc' }, take: 1 } as const;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const catalogIds = new Set([...Object.values(builtInVideoIds), ...openFilms.map(({ id }) => id)]);

function catalogKey(id: string) {
  if (typeof id !== 'string' || !id || id.length > 80) throw new BadRequestException('无效的视频编号。');
  return uuid.test(id) ? id.toLowerCase() : id;
}

const posterPrefix = (id: string) => id + '/poster-';
const posterKey = (id: string, sourceId: string) => posterPrefix(id) + sourceId + '.jpg';
const listing = {
  id: true, title: true, description: true, status: true, sourceName: true, updatedAt: true, publishedAt: true, clickCount: true,
  seriesName: true, episodeNumber: true,
  _count: { select: { likes: true } },
  category: { select: { name: true, slug: true } }, uploader: { select: { displayName: true, uid: true } },
  tags: { orderBy: { tag: { name: 'asc' } }, select: { tag: { select: { name: true } } } },
  files: { where: { kind: { in: ['SOURCE', 'POSTER'] } }, orderBy: { createdAt: 'desc' }, select: { id: true, kind: true, objectKey: true } },
} as const satisfies Prisma.VideoSelect;

function record(video: Prisma.VideoGetPayload<{ select: typeof listing }>, includeSourceName = true): VideoRecord {
  const category = video.category?.name;
  const source = video.files.find(({ kind }) => kind === 'SOURCE');
  const custom = video.files.find((file) => isCustomPoster(video.id, file));
  const coverVersion = custom?.id ?? source?.id;
  return {
    id: video.id, title: video.title, description: video.description, status: video.status,
    category: category && Object.hasOwn(categories, category) ? category as VideoCategory : null,
    categorySlug: video.category?.slug ?? null,
    creator: video.uploader.displayName, creatorUid: formatUid(video.uploader.uid),
    seriesName: video.seriesName, episodeNumber: video.episodeNumber,
    tags: video.tags.map(({ tag }) => tag.name), sourceName: includeSourceName ? video.sourceName : null,
    updatedAt: video.updatedAt.toISOString(), publishedAt: video.publishedAt?.toISOString() ?? null,
    clickCount: video.clickCount, likeCount: video._count.likes,
    mediaUrl: source ? `/api/videos/${video.id}/media` : null,
    hasCustomPoster: Boolean(custom),
    posterUrl: coverVersion ? `/api/videos/${video.id}/poster?v=${coverVersion}` : null,
  };
}

function isCustomPoster(id: string, file: { kind: string; objectKey: string }) {
  return file.kind === 'POSTER' && !file.objectKey.startsWith(posterPrefix(id));
}

function matchesCoverFormat(image: Buffer, type: string) {
  if (type === 'image/jpeg') return image.readUIntBE(0, 3) === 0xffd8ff && image.readUInt16BE(image.length - 2) === 0xffd9;
  if (type === 'image/png') return image.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  return image.toString('ascii', 0, 4) === 'RIFF' && image.toString('ascii', 8, 12) === 'WEBP' &&
    image.readUInt32LE(4) + 8 === image.length;
}

function searchText(input: string) {
  return { contains: input.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const };
}

function keyword(query: unknown, maxLength: number) {
  if (query === undefined) return '';
  if (typeof query !== 'string' || query.includes('\0')) throw new BadRequestException('搜索关键词无效。');
  return query.slice(0, maxLength).trim();
}

function publishedWhere(query?: string, category?: string, tag?: string): Prisma.VideoWhereInput {
  const terms = keyword(query, 160).split(/\s+/).filter(Boolean).slice(0, 8);
  return {
    status: 'PUBLISHED', deletedAt: null,
    ...(category && { category: { slug: category } }),
    ...(tag && { tags: { some: { tag: { slug: tag } } } }),
    AND: terms.map((term) => ({ OR: [
      { title: searchText(term) }, { description: searchText(term) }, { category: { name: searchText(term) } },
      { uploader: { displayName: searchText(term) } }, { tags: { some: { tag: { name: searchText(term) } } } },
    ] })),
  };
}

const publishedOrder = [{ publishedAt: 'desc' }, { id: 'desc' }] as const;

export async function latestPublishedByUploader(db: Prisma.TransactionClient, uploaderId: string) {
  const videos = await db.video.findMany({
    where: { uploaderId, status: 'PUBLISHED', deletedAt: null, publishedAt: { not: null }, files: { some: { kind: 'SOURCE' } } },
    orderBy: [...publishedOrder], select: listing, take: 5,
  });
  return videos.map((video) => record(video, false));
}

export interface VideoSearchQuery {
  q?: string; category?: string; tag?: string; page?: string; limit?: string;
  year?: string; sort?: string; direction?: string; offset?: string;
}

function searchOrder(sort: unknown, direction: unknown): Prisma.VideoOrderByWithRelationInput[] {
  if (sort !== undefined && sort !== 'published' && sort !== 'likes' && sort !== 'clicks') throw new BadRequestException('排序类型无效。');
  if (direction !== undefined && direction !== 'asc' && direction !== 'desc') throw new BadRequestException('排序方向无效。');
  const order = direction ?? 'desc';
  const byDate = [{ publishedAt: { sort: sort === 'likes' || sort === 'clicks' ? 'desc' : order, nulls: 'last' } }, { id: 'desc' }] as const;
  if (sort === 'likes') return [{ likes: { _count: order } }, ...byDate];
  if (sort === 'clicks') return [{ clickCount: order }, ...byDate];
  return [...byDate];
}

function yearRange(year: unknown) {
  if (year === undefined) return undefined;
  if (typeof year !== 'string' || !/^(?!0000)\d{4}$/.test(year)) throw new BadRequestException('年份无效。');
  const first = new Date(`${year}-01-01T00:00:00Z`);
  const next = new Date(first);
  next.setUTCFullYear(next.getUTCFullYear() + 1);
  return { gte: first, lt: next };
}

function metadata(body: Record<string, unknown>) {
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  const category = typeof body.category === 'string' ? body.category : '';
  const inputs: unknown[] = Array.isArray(body.tags) ? body.tags : [];
  if (!title || title.length > 160 || title.includes('\0')) throw new BadRequestException('标题须为 1 到 160 个字符。');
  if (description.length > 2000 || description.includes('\0')) throw new BadRequestException('简介最多 2000 个字符。');
  if (!Object.hasOwn(categories, category)) throw new BadRequestException('请选择有效的视频分类。');
  if (inputs.length > 5 || inputs.some((value) => typeof value !== 'string' || !value.trim() || value.trim().length > 20 || value.includes('\0'))) {
    throw new BadRequestException('最多填写 5 个标签，每个标签须为 1 到 20 个字符。');
  }
  const tags = new Map<string, string>();
  for (const input of inputs as string[]) {
    const name = input.trim().normalize('NFC');
    tags.set(name.toLowerCase(), name);
  }
  return { title, description, category: category as VideoCategory, tags };
}

function episodeMetadata({ seriesName, episodeNumber }: Record<string, unknown>) {
  if (seriesName === undefined && episodeNumber === undefined) return {};
  const name = typeof seriesName === 'string' ? seriesName.trim().normalize('NFC') : seriesName;
  if (!name && (typeof name === 'string' || name == null) && episodeNumber == null) return { seriesName: null, episodeNumber: null };
  if (typeof name !== 'string' || !name || name.length > 120 || name.includes('\0') ||
      typeof episodeNumber !== 'number' || !Number.isInteger(episodeNumber) || episodeNumber < 1 || episodeNumber > 9999) {
    throw new BadRequestException('请同时填写系列名称和 1 到 9999 的集数。');
  }
  return { seriesName: name, episodeNumber };
}

function uploadInfo(request: IncomingMessage) {
  const type = request.headers['content-type'];
  if ((type !== 'video/mp4' && type !== 'video/webm') || request.headers['content-encoding']) {
    throw new UnsupportedMediaTypeException('请选择 MP4 或 WebM 视频。');
  }
  const length = Number(request.headers['content-length']);
  if (length > maxUpload) throw new PayloadTooLargeException('视频最大支持 100 MiB。');
  if (!Number.isSafeInteger(length) || length < 12) throw new BadRequestException('视频文件为空或大小无效。');
  let name: string;
  try {
    name = decodeURIComponent(String(request.headers['x-file-name'] ?? '')).trim();
  } catch {
    throw new BadRequestException('文件名无效。');
  }
  if (!name || name.length > 255 || /[/\\\u0000-\u001f]/u.test(name)) throw new BadRequestException('文件名无效。');
  return { type, length, name };
}

function byteRange(header: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || (!match[1] && !match[2]) || size <= 0) return null;
  const start = match[1] ? Number(match[1]) : Math.max(size - Number(match[2]), 0);
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start >= 0 && start <= end && end < size ? { start, end } : null;
}

@Injectable()
export class VideoService {
  private readonly posterJobs = new Map<string, Promise<Buffer>>();
  private posterQueue = Promise.resolve();
  private readonly logger = new Logger(VideoService.name);

  constructor(private readonly infrastructure: InfrastructureService, private readonly renditions: VideoRenditionsService) {}

  private get db() { return this.infrastructure.database; }
  private get storage() { return this.infrastructure.storage; }

  async findPublished(query?: string) {
    return (await this.db.video.findMany({
      where: publishedWhere(query), orderBy: [...publishedOrder], select: listing, take: 100,
    })).map((video) => record(video, false));
  }

  async watchRecommendations(id?: string, category?: string, tags?: string | string[]): Promise<VideoRecommendationCandidates> {
    if (id !== undefined && (typeof id !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id))) {
      throw new BadRequestException('无效的视频编号。');
    }
    const requestedTags = (Array.isArray(tags) ? tags : tags ? [tags] : []).slice(0, 8)
      .map((tag) => keyword(tag, 80).normalize('NFC').toLowerCase()).filter(Boolean);
    const requestedCategory = keyword(category, 80);
    return this.db.$transaction(async (tx) => {
      const current = id ? await tx.video.findFirst({
        where: { id, status: 'PUBLISHED', deletedAt: null },
        select: {
          uploaderId: true, seriesName: true, category: { select: { slug: true } },
          tags: { select: { tag: { select: { slug: true } } } },
        },
      }) : null;
      if (id && !current) throw new NotFoundException('视频未找到。');

      const categorySlug = current ? current.category?.slug : requestedCategory;
      const tagSlugs = current ? current.tags.map(({ tag }) => tag.slug) : requestedTags;
      const matches: Prisma.VideoWhereInput[] = [];
      if (current) matches.push({ uploaderId: current.uploaderId });
      if (categorySlug) matches.push({ category: { slug: categorySlug } });
      if (tagSlugs.length) matches.push({ tags: { some: { tag: { slug: { in: tagSlugs } } } } });

      const available: Prisma.VideoWhereInput = {
        status: 'PUBLISHED', deletedAt: null, files: { some: { kind: 'SOURCE' } },
        id: id ? { not: id } : undefined,
        AND: current?.seriesName ? [{
          OR: [{ seriesName: null }, { NOT: { uploaderId: current.uploaderId, seriesName: current.seriesName } }],
        }] : undefined,
      };
      const relatedKeys = matches.length ? await tx.video.findMany({
        where: { ...available, OR: matches }, select: { id: true },
      }) : [];
      const sampled = randomSample(relatedKeys, recommendationLimit);
      const [related, popular] = await Promise.all([
        tx.video.findMany({ where: { id: { in: sampled.map(({ id: videoId }) => videoId) } }, select: listing }),
        relatedKeys.length < recommendationLimit ? tx.video.findMany({
          where: { AND: [available, ...(matches.length ? [{ NOT: { OR: matches } }] : [])] },
          orderBy: [{ clickCount: 'desc' }, { likes: { _count: 'desc' } }, ...publishedOrder],
          take: recommendationLimit, select: listing,
        }) : [],
      ]);
      return { related: related.map((video) => record(video, false)), relatedCount: relatedKeys.length, popular: popular.map((video) => record(video, false)) };
    }, { isolationLevel: 'RepeatableRead' });
  }

  async search(query: VideoSearchQuery): Promise<PageResult<VideoRecord>> {
    const { page, pageSize, skip } = pagination(query.page, query.limit);
    const filters = [query.category, query.tag];
    if (filters.some((value) => value !== undefined && (typeof value !== 'string' || value.length > 80 || value.includes('\0')))) {
      throw new BadRequestException('分类或标签筛选条件无效。');
    }
    if (query.offset !== undefined && (typeof query.offset !== 'string' || !/^\d{1,8}$/.test(query.offset))) throw new BadRequestException('分页偏移量无效。');
    const offset = query.offset === undefined ? skip : Number(query.offset);
    const orderBy = searchOrder(query.sort, query.direction);
    const where = { ...publishedWhere(query.q, query.category?.trim(), query.tag?.trim().normalize('NFC').toLowerCase()), publishedAt: yearRange(query.year) };
    const [videos, total] = await this.db.$transaction([
      this.db.video.findMany({ where, orderBy, select: listing, skip: offset, take: pageSize }),
      this.db.video.count({ where }),
    ], { isolationLevel: 'RepeatableRead' });
    return { items: videos.map((video) => record(video, false)), page, pageSize, total };
  }

  listCategories(): CatalogTerm[] {
    return Object.entries(categories).map(([name, slug]) => ({ name, slug }));
  }

  listTags(query?: string): Promise<CatalogTerm[]> {
    const term = keyword(query, 80);
    return this.db.tag.findMany({
      where: { ...(term && { name: searchText(term) }), videos: { some: { video: { status: 'PUBLISHED', deletedAt: null } } } },
      select: { name: true, slug: true }, orderBy: [{ name: 'asc' }, { slug: 'asc' }], take: 50,
    });
  }

  async published(id: string) {
    const video = await this.db.video.findFirst({ where: { id, status: 'PUBLISHED', deletedAt: null }, select: listing });
    if (!video) throw new NotFoundException('视频未找到。');
    return record(video, false);
  }

  async episodes(id: string): Promise<VideoEpisode[]> {
    const current = await this.db.video.findFirst({
      where: { id, status: 'PUBLISHED', deletedAt: null },
      select: { uploaderId: true, seriesName: true },
    });
    if (!current) throw new NotFoundException('视频未找到。');
    if (!current.seriesName) return [];
    const entries = await this.db.video.findMany({
      where: {
        ...current, status: 'PUBLISHED', deletedAt: null, episodeNumber: { not: null }, files: { some: { kind: 'SOURCE' } },
      },
      select: { id: true, title: true, episodeNumber: true }, orderBy: { episodeNumber: 'asc' },
    });
    return entries.flatMap((entry) => entry.episodeNumber === null ? [] : [{ ...entry, episodeNumber: entry.episodeNumber }]);
  }

  async engagement(id: string, viewerId?: string): Promise<VideoEngagement> {
    const key = catalogKey(id);
    return this.db.$transaction(async (tx) => {
      let likeCount = 0;
      let liked = false;
      if (uuid.test(key)) {
        const video = await tx.video.findFirst({
          where: { id: key, status: 'PUBLISHED', deletedAt: null },
          select: {
            _count: { select: { likes: true } },
            likes: { where: { userId: { in: viewerId ? [viewerId] : [] } }, select: { userId: true } },
          },
        });
        if (!video) throw new NotFoundException('视频未找到。');
        likeCount = video._count.likes;
        liked = video.likes.length > 0;
      } else if (!catalogIds.has(key)) {
        throw new NotFoundException('视频未找到。');
      }
      const [favoriteCount, shares, mine] = await Promise.all([
        tx.favoriteFolderItem.count({ where: { videoKey: key } }),
        tx.videoStat.findUnique({ where: { videoKey: key }, select: { shareCount: true } }),
        viewerId ? tx.favoriteFolderItem.count({ where: { videoKey: key, folder: { userId: viewerId } } }) : 0,
      ]);
      return { liked, likeCount, favoriteCount, shareCount: shares?.shareCount ?? 0, favorited: mine > 0 };
    });
  }

  async setLike(id: string, userId: string, liked: unknown): Promise<VideoEngagement> {
    if (typeof liked !== 'boolean') throw new BadRequestException('点赞状态无效。');
    if (!uuid.test(id)) {
      if (!catalogIds.has(id)) throw new NotFoundException('视频未找到。');
      return this.engagement(id, userId);
    }
    return this.db.$transaction(async (tx) => {
      const video = await tx.video.findFirst({ where: { id, status: 'PUBLISHED', deletedAt: null }, select: { id: true } });
      if (!video) throw new NotFoundException('视频未找到。');
      const like = { userId, videoId: id };
      if (liked) await tx.like.createMany({ data: like, skipDuplicates: true });
      else await tx.like.deleteMany({ where: like });
      return this.engagement(id, userId);
    });
  }

  async recordShare(id: string, viewerId?: string): Promise<VideoEngagement> {
    const key = catalogKey(id);
    if (!uuid.test(key) && !catalogIds.has(key)) throw new NotFoundException('视频未找到。');
    if (uuid.test(key)) {
      const video = await this.db.video.findFirst({ where: { id: key, status: 'PUBLISHED', deletedAt: null }, select: { id: true } });
      if (!video) throw new NotFoundException('视频未找到。');
    }
    await this.db.videoStat.upsert({
      where: { videoKey: key },
      update: { shareCount: { increment: 1 } },
      create: { videoKey: key, shareCount: 1 },
    });
    return this.engagement(key, viewerId);
  }

  async recordClick(id: string) {
    const updated = await this.db.$executeRaw`
      UPDATE "Video" SET "clickCount" = "clickCount" + 1
      WHERE id = ${id}::uuid AND status = 'PUBLISHED' AND "deletedAt" IS NULL
        AND EXISTS (SELECT 1 FROM "VideoFile" WHERE "videoId" = "Video".id AND kind = 'SOURCE')`;
    if (!updated) throw new NotFoundException('视频未找到。');
  }

  async mine(user: Account) {
    return (await this.db.video.findMany({ where: { uploaderId: user.id, deletedAt: null }, orderBy: { updatedAt: 'desc' }, select: listing })).map((video) => record(video));
  }

  async owned(id: string, user: Account) {
    const video = await this.db.video.findFirst({ where: { id, uploaderId: user.id, deletedAt: null }, select: listing });
    if (!video) throw new NotFoundException('作品未找到。');
    return record(video);
  }

  async save(user: Account, body: Record<string, unknown>, id?: string) {
    const { title, description, category, tags } = metadata(body);
    const episodes = episodeMetadata(body);
    return this.db.$transaction(async (tx) => {
      const slug = categories[category];
      const categoryRow = await tx.category.upsert({ where: { slug }, update: {}, create: { slug, name: category } });
      const data = { title, description, categoryId: categoryRow.id, ...episodes };
      if (id) {
        const result = await tx.video.updateMany({ where: { id, uploaderId: user.id, deletedAt: null, status: { in: [...editable] } }, data });
        if (!result.count) throw new ConflictException('作品已提交或当前账户无法编辑。');
        await tx.videoTag.deleteMany({ where: { videoId: id } });
      }
      const videoId = id ?? (await tx.video.create({ data: { ...data, uploaderId: user.id } })).id;
      for (const [tagSlug, name] of [...tags].sort(([a], [b]) => a.localeCompare(b))) {
        const tag = await tx.tag.upsert({ where: { slug: tagSlug }, update: {}, create: { slug: tagSlug, name } });
        await tx.videoTag.create({ data: { videoId, tagId: tag.id } });
      }
      return record(await tx.video.findUniqueOrThrow({ where: { id: videoId }, select: listing }));
    }).catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('该系列已有相同集数的投稿。');
      }
      throw error;
    });
  }

  async reviewQueue(reviewer: Account) {
    return (await this.db.video.findMany({
      where: {
        status: { in: ['READY', 'PUBLISHED', 'REJECTED'] }, deletedAt: null,
        NOT: reviewer.role === 'super_admin' ? undefined : { status: 'READY', uploaderId: reviewer.id },
      },
      orderBy: { updatedAt: 'desc' }, select: listing,
    })).map((video) => record(video));
  }

  async remove(id: string, user: Account) {
    const result = await this.db.video.updateMany({
      where: { id, uploaderId: user.id, deletedAt: null }, data: { deletedAt: new Date() },
    });
    if (!result.count) throw new NotFoundException('作品未找到。');
  }

  async review(id: string, reviewer: Account, decision: unknown, revision: unknown) {
    if (decision !== 'publish' && decision !== 'reject') throw new BadRequestException('请选择通过或退回。');
    const updatedAt = typeof revision === 'string' ? new Date(revision) : undefined;
    if (revision !== undefined && (!updatedAt || Number.isNaN(updatedAt.getTime()))) throw new BadRequestException('无效的投稿版本。');
    const approved = decision === 'publish';
    return this.db.$transaction(async (tx) => {
      const [video] = await tx.video.updateManyAndReturn({
        where: {
          id, status: 'READY', deletedAt: null, updatedAt,
          uploaderId: reviewer.role === 'super_admin' ? undefined : { not: reviewer.id },
          files: { some: { kind: 'SOURCE' } },
        },
        data: { status: approved ? 'PUBLISHED' : 'REJECTED', publishedAt: approved ? new Date() : null },
        select: { uploaderId: true, title: true },
      });
      if (!video) throw new ConflictException('该作品当前无法审核，请刷新审核列表。');
      await tx.videoReviewNotice.create({
        data: { userId: video.uploaderId, videoId: id, title: video.title, approved },
      });
      return video.uploaderId;
    });
  }

  async submit(id: string, user: Account) {
    const result = await this.db.video.updateMany({
      where: { id, uploaderId: user.id, status: { in: [...editable] }, deletedAt: null, files: { some: { kind: 'SOURCE' } } },
      data: { status: 'READY' },
    });
    if (!result.count) throw new ConflictException('请先上传视频，或在我的作品中查看当前状态。');
    return this.owned(id, user);
  }

  private async removeObject(bucket: string, key: string) {
    try { await this.storage.removeObject(bucket, key); }
    catch { this.logger.warn(`Could not remove video object ${key}`); }
  }

  private async removeUncommittedObject(bucket: string, objectKey: string) {
    // A lost transaction response can leave the commit outcome uncertain.
    const reference = await this.db.videoFile.findUnique({ where: { bucket_objectKey: { bucket, objectKey } } }).catch(() => undefined);
    if (reference === null) await this.removeObject(bucket, objectKey);
  }

  async setCustomPoster(id: string, user: Account, request?: IncomingMessage) {
    const existing = await this.owned(id, user);
    if (existing.status !== 'DRAFT' && existing.status !== 'REJECTED') {
      throw new ConflictException('该作品当前无法修改封面。');
    }
    const bucket = this.infrastructure.mediaBucket;
    let upload: { objectKey: string; image: Buffer; contentType: string } | undefined;
    if (request) {
      const contentType = request.headers['content-type'] ?? '';
      const extension = coverExtensions.get(contentType);
      if (!extension || request.headers['content-encoding']) {
        throw new UnsupportedMediaTypeException('封面请选择 JPG、PNG 或 WebP 图片。');
      }
      const length = Number(request.headers['content-length']);
      if (length > maxCover) throw new PayloadTooLargeException('封面最大支持 10 MiB。');
      if (!Number.isSafeInteger(length) || length < 12) throw new BadRequestException('封面文件为空或大小无效。');
      const chunks: Buffer[] = [];
      let received = 0;
      for await (const chunk of request) {
        received += chunk.length;
        if (received > length) throw new BadRequestException('封面文件大小不符。');
        chunks.push(chunk);
      }
      const image = Buffer.concat(chunks, received);
      if (received !== length || !matchesCoverFormat(image, contentType)) {
        throw new UnsupportedMediaTypeException('封面文件内容与所选图片格式不符。');
      }
      upload = { objectKey: id + '/cover-' + randomUUID() + '.' + extension, contentType, image };
    }
    let committed = false;
    try {
      if (upload) {
        await this.storage.putObject(bucket, upload.objectKey, upload.image, upload.image.length, { 'Content-Type': upload.contentType });
      }
      const previous = await this.db.$transaction(async (tx) => {
        const result = await tx.video.updateMany({
          where: { id, uploaderId: user.id, deletedAt: null, status: { in: [...editable] } },
          data: { updatedAt: new Date() },
        });
        if (!result.count) throw new ConflictException('作品已提交，请刷新我的作品。');
        const where = { videoId: id, kind: 'POSTER', NOT: { objectKey: { startsWith: posterPrefix(id) } } } as const;
        const files = await tx.videoFile.findMany({ where, select: { bucket: true, objectKey: true } });
        await tx.videoFile.deleteMany({ where });
        if (upload) {
          await tx.videoFile.create({ data: {
            videoId: id, kind: 'POSTER', bucket, objectKey: upload.objectKey,
            contentType: upload.contentType, sizeBytes: BigInt(upload.image.length),
          } });
        }
        return files;
      });
      committed = true;
      await Promise.all(previous.map((file) => this.removeObject(file.bucket, file.objectKey)));
    } finally {
      if (upload && !committed) await this.removeUncommittedObject(bucket, upload.objectKey);
    }
  }

  async upload(id: string, user: Account, request: IncomingMessage) {
    const existing = await this.owned(id, user);
    if (existing.status !== 'DRAFT' && existing.status !== 'REJECTED') throw new ConflictException('该作品当前无法上传文件。');
    const { type, length, name } = uploadInfo(request);
    const directory = await mkdtemp(join(tmpdir(), 'frame-upload-'));
    const path = join(directory, 'video');
    const bucket = this.infrastructure.sourceBucket;
    const sourceId = randomUUID();
    const objectKey = `${id}/${sourceId}.${type === 'video/mp4' ? 'mp4' : 'webm'}`;
    const coverBucket = this.infrastructure.mediaBucket;
    const coverKey = posterKey(id, sourceId);
    let coverUploadAttempted = false;
    let coverStored = false;
    let storageAttempted = false;
    let committed = false;
    try {
      await pipeline(request, createWriteStream(path));
      const file = await open(path, 'r');
      try {
        const header = Buffer.alloc(1024);
        const { bytesRead } = await file.read(header, 0, header.length, 0);
        const size = (await file.stat()).size;
        if (size !== length) throw new BadRequestException('文件上传不完整。');
        const valid = type === 'video/mp4' ? header.toString('ascii', 4, 8) === 'ftyp'
          : header.readUInt32BE(0) === 0x1a45dfa3 && header.subarray(0, bytesRead).includes(Buffer.from([0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d]));
        if (!valid) throw new UnsupportedMediaTypeException('文件内容与所选视频格式不符。');
      } finally {
        await file.close();
      }

      storageAttempted = true;
      await this.storage.fPutObject(bucket, objectKey, path, { 'Content-Type': type });
      const cover = existing.hasCustomPoster ? null : await extractPoster(path).catch(() => {
        this.logger.warn('Could not extract an upload poster for video ' + id);
        return null;
      });
      if (cover?.length) {
        coverUploadAttempted = true;
        coverStored = await this.storage.putObject(coverBucket, coverKey, cover, cover.length, { 'Content-Type': 'image/jpeg' })
          .then(() => true, () => {
            this.logger.warn('Could not store an upload poster for video ' + id);
            return false;
          });
      }
      const previous = await this.db.$transaction(async (tx) => {
        const result = await tx.video.updateMany({
          where: { id, uploaderId: user.id, deletedAt: null, status: { in: [...editable] } },
          data: { status: 'READY', sourceName: name },
        });
        if (!result.count) throw new ConflictException('作品已提交，请刷新我的作品。');
        const replaced: Prisma.VideoFileWhereInput = { videoId: id, OR: [
          { kind: 'SOURCE' },
          { kind: 'POSTER', objectKey: { startsWith: posterPrefix(id) } },
        ] };
        const files = await tx.videoFile.findMany({ where: replaced });
        await tx.videoFile.deleteMany({ where: replaced });
        await tx.videoFile.create({ data: { id: sourceId, videoId: id, kind: 'SOURCE', bucket, objectKey, contentType: type, sizeBytes: BigInt(length) } });
        if (coverStored && cover) {
          await tx.videoFile.create({ data: {
            videoId: id, kind: 'POSTER', bucket: coverBucket, objectKey: coverKey,
            contentType: 'image/jpeg', sizeBytes: BigInt(cover.length),
          } });
        }
        return files;
      });
      committed = true;
      await Promise.all(previous.map((file) => this.removeObject(file.bucket, file.objectKey)));
      return this.owned(id, user);
    } finally {
      if (storageAttempted && !committed) await this.removeUncommittedObject(bucket, objectKey);
      if (coverUploadAttempted && (!committed || !coverStored)) await this.removeUncommittedObject(coverBucket, coverKey);
      await rm(directory, { recursive: true, force: true }).catch(() => this.logger.warn('Could not remove a temporary upload directory'));
    }
  }

  async poster(id: string, user: Account | null) {
    const video = await this.db.video.findFirst({
      where: { id, deletedAt: null, OR: [
        { status: 'PUBLISHED' },
        ...(user ? [{ uploaderId: user.id }] : []),
        ...(isAdministrator(user?.role) ? [{ status: 'READY' as const }] : []),
      ] },
      select: { files: {
        where: { kind: { in: ['SOURCE', 'POSTER'] } }, orderBy: { createdAt: 'desc' },
        select: { id: true, kind: true, bucket: true, objectKey: true, contentType: true },
      } },
    });
    const source = video?.files.find(({ kind }) => kind === 'SOURCE');
    const custom = video?.files.find((file) => isCustomPoster(id, file));
    const generated = source && video?.files.find(({ kind, objectKey }) => kind === 'POSTER' && objectKey === posterKey(id, source.id));
    for (const poster of [custom, generated]) {
      if (!poster) continue;
      try {
        const type = coverExtensions.has(poster.contentType) ? poster.contentType : 'image/jpeg';
        return new StreamableFile(await this.storage.getObject(poster.bucket, poster.objectKey), { type });
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (code !== 'NoSuchKey' && code !== 'NotFound') throw new ServiceUnavailableException('暂时无法读取视频封面。');
      }
    }
    if (!source) throw new NotFoundException('视频封面未找到。');
    const pending = this.posterJobs.get(source.id);
    if (!pending && this.posterJobs.size >= 16) throw new ServiceUnavailableException('视频封面正在处理中。');
    const image = await (pending ?? this.enqueuePoster(id, source));
    if (!image.length) throw new NotFoundException('视频中没有可用的封面画面。');
    return new StreamableFile(image, { type: 'image/jpeg' });
  }

  private enqueuePoster(videoId: string, source: { id: string; bucket: string; objectKey: string }) {
    const job = this.posterQueue.then(async () => {
      const directory = await mkdtemp(join(tmpdir(), 'frame-poster-'));
      const sourcePath = join(directory, 'video');
      try {
        await pipeline(await this.storage.getObject(source.bucket, source.objectKey), createWriteStream(sourcePath), {
          signal: AbortSignal.timeout(30_000),
        });
        const image = await extractPoster(sourcePath);
        if (!image.length) return image;
        const bucket = this.infrastructure.mediaBucket;
        const objectKey = posterKey(videoId, source.id);
        await this.storage.putObject(bucket, objectKey, image, image.length, { 'Content-Type': 'image/jpeg' });
        await this.db.videoFile.createMany({
          data: { videoId, kind: 'POSTER', bucket, objectKey, contentType: 'image/jpeg', sizeBytes: BigInt(image.length) },
          skipDuplicates: true,
        });
        return image;
      } catch {
        this.logger.warn(`Could not prepare poster for video ${videoId}`);
        throw new ServiceUnavailableException('暂时无法生成视频封面。');
      } finally {
        await rm(directory, { recursive: true, force: true }).catch(() => this.logger.warn('Could not remove temporary poster files'));
      }
    }).finally(() => this.posterJobs.delete(source.id));
    this.posterJobs.set(source.id, job);
    this.posterQueue = job.then(() => undefined, () => undefined);
    return job;
  }

  async media(id: string, user: Account | null, request: IncomingMessage, response: ServerResponse, quality?: string) {
    const video = await this.db.video.findFirst({
      where: { id, deletedAt: null }, select: {
        status: true, uploaderId: true,
        files: { ...latestSource, select: { id: true, bucket: true, objectKey: true, sizeBytes: true, contentType: true } },
      },
    });
    const original = video?.files[0];
    if (!video || !original || (video.status !== 'PUBLISHED' && user?.id !== video.uploaderId && !isAdministrator(user?.role))) {
      throw new NotFoundException('视频文件未找到。');
    }
    let source = original;
    if (quality === 'preview') {
      source = await this.db.videoFile.findFirst({
        where: { videoId: id, kind: 'MP4_VARIANT', bucket: this.infrastructure.mediaBucket,
          objectKey: { startsWith: id + '/mp4-' + original.id + '-' }, height: { in: [...renditionHeights] } },
        orderBy: { height: 'asc' },
      }) ?? original;
    } else if (quality !== undefined) {
      const height = renditionHeights.find((value) => String(value) === quality);
      if (!height) throw new BadRequestException('画质选项无效。');
      const variant = await this.db.videoFile.findUnique({ where: { bucket_objectKey: {
        bucket: this.infrastructure.mediaBucket, objectKey: renditionKey(id, original.id, height),
      } } });
      if (!variant || variant.kind !== 'MP4_VARIANT' || variant.videoId !== id || variant.height !== height) {
        throw new NotFoundException('这个画质暂未准备好。');
      }
      source = variant;
    }
    if (source === original && !user) {
      const pixels = await this.renditions.readHeight(original);
      if (!pixels || pixels > 1080) throw new ForbiddenException('游客最高可观看 1080p，请登录后播放此原画。');
    }
    const size = source.sizeBytes == null ? (await this.storage.statObject(source.bucket, source.objectKey)).size : Number(source.sizeBytes);
    response.setHeader('Accept-Ranges', 'bytes');
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    const range = request.headers.range ? byteRange(request.headers.range, size) : null;
    if (request.headers.range && !range) {
      response.statusCode = 416;
      response.setHeader('Content-Range', `bytes */${size}`);
      response.end();
      return;
    }
    const length = range ? range.end - range.start + 1 : size;
    const stream = request.method === 'HEAD' ? null : range
      ? await this.storage.getPartialObject(source.bucket, source.objectKey, range.start, length)
      : await this.storage.getObject(source.bucket, source.objectKey);
    response.statusCode = range ? 206 : 200;
    response.setHeader('Content-Type', source.contentType === 'video/webm' ? 'video/webm' : 'video/mp4');
    response.setHeader('Content-Length', length);
    if (range) response.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
    if (stream) await pipeline(stream, response).catch((error: Error) => this.logger.debug(error.message));
    else response.end();
  }
}
