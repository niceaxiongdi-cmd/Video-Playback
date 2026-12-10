import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, PayloadTooLargeException, UnsupportedMediaTypeException } from '@nestjs/common';
import type { Prisma } from '@platform/database';
import type { Account, CatalogTerm, PageResult, VideoCategory, VideoRecord } from '@platform/shared';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, open, rm } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { InfrastructureService } from './infrastructure/infrastructure.service.js';
import { pagination } from './pagination.js';
import { videoHeight } from './video-height.js';

const maxUpload = 100 * 1024 * 1024;
const categories: Record<VideoCategory, string> = { 旅行: 'travel', 自然: 'nature', 城市: 'city', 动画: 'animation', 生活: 'life', 科技: 'technology' };
const editable = ['DRAFT', 'REJECTED'] as const;
const latestSource = { where: { kind: 'SOURCE' }, orderBy: { createdAt: 'desc' }, take: 1 } as const;
const listing = {
  id: true, title: true, description: true, status: true, sourceName: true, updatedAt: true, publishedAt: true,
  category: { select: { name: true, slug: true } }, uploader: { select: { displayName: true } },
  tags: { orderBy: { tag: { name: 'asc' } }, select: { tag: { select: { name: true } } } },
  files: { ...latestSource, select: { id: true } },
} as const satisfies Prisma.VideoSelect;

function record(video: Prisma.VideoGetPayload<{ select: typeof listing }>, includeSourceName = true): VideoRecord {
  const category = video.category?.name;
  return {
    id: video.id, title: video.title, description: video.description, status: video.status,
    category: category && Object.hasOwn(categories, category) ? category as VideoCategory : null,
    categorySlug: video.category?.slug ?? null,
    creator: video.uploader.displayName, tags: video.tags.map(({ tag }) => tag.name), sourceName: includeSourceName ? video.sourceName : null,
    updatedAt: video.updatedAt.toISOString(), publishedAt: video.publishedAt?.toISOString() ?? null,
    mediaUrl: video.files.length ? `/api/videos/${video.id}/media` : null,
  };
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
  private readonly originalHeights = new Map<string, Promise<number | undefined>>();
  private readonly logger = new Logger(VideoService.name);

  constructor(private readonly infrastructure: InfrastructureService) {}

  private get db() { return this.infrastructure.database; }
  private get storage() { return this.infrastructure.storage; }

  async findPublished(query?: string) {
    return (await this.db.video.findMany({
      where: publishedWhere(query), orderBy: [...publishedOrder], select: listing, take: 100,
    })).map((video) => record(video, false));
  }

  async search(query: { q?: string; category?: string; tag?: string; page?: string; limit?: string }): Promise<PageResult<VideoRecord>> {
    const { page, pageSize, skip } = pagination(query.page, query.limit);
    const filters = [query.category, query.tag];
    if (filters.some((value) => value !== undefined && (typeof value !== 'string' || value.length > 80 || value.includes('\0')))) {
      throw new BadRequestException('分类或标签筛选条件无效。');
    }
    const where = publishedWhere(query.q, query.category?.trim(), query.tag?.trim().normalize('NFC').toLowerCase());
    const [videos, total] = await this.db.$transaction([
      this.db.video.findMany({ where, orderBy: [...publishedOrder], select: listing, skip, take: pageSize }),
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
    return this.db.$transaction(async (tx) => {
      const slug = categories[category];
      const categoryRow = await tx.category.upsert({ where: { slug }, update: {}, create: { slug, name: category } });
      const data = { title, description, categoryId: categoryRow.id };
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
    });
  }

  async reviewQueue() {
    return (await this.db.video.findMany({
      where: { status: { in: ['READY', 'PUBLISHED', 'REJECTED'] }, deletedAt: null }, orderBy: { updatedAt: 'desc' }, select: listing,
    })).map((video) => record(video));
  }

  async remove(id: string, user: Account) {
    const result = await this.db.video.updateMany({
      where: { id, uploaderId: user.id, deletedAt: null }, data: { deletedAt: new Date() },
    });
    if (!result.count) throw new NotFoundException('作品未找到。');
  }

  async review(id: string, decision: unknown) {
    if (decision !== 'publish' && decision !== 'reject') throw new BadRequestException('请选择通过或退回。');
    const result = await this.db.video.updateMany({
      where: { id, status: 'READY', deletedAt: null, files: { some: { kind: 'SOURCE' } } },
      data: { status: decision === 'publish' ? 'PUBLISHED' : 'REJECTED', publishedAt: decision === 'publish' ? new Date() : null },
    });
    if (!result.count) throw new ConflictException('该作品当前无法审核。');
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
    catch { this.logger.warn(`Could not remove source object ${key}`); }
  }

  async upload(id: string, user: Account, request: IncomingMessage) {
    const existing = await this.owned(id, user);
    if (existing.status !== 'DRAFT' && existing.status !== 'REJECTED') throw new ConflictException('该作品当前无法上传文件。');
    const { type, length, name } = uploadInfo(request);
    const directory = await mkdtemp(join(tmpdir(), 'frame-upload-'));
    const path = join(directory, 'video');
    const bucket = this.infrastructure.sourceBucket;
    const objectKey = `${id}/${randomUUID()}.${type === 'video/mp4' ? 'mp4' : 'webm'}`;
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
      const previous = await this.db.$transaction(async (tx) => {
        const result = await tx.video.updateMany({
          where: { id, uploaderId: user.id, deletedAt: null, status: { in: [...editable] } },
          data: { status: 'READY', sourceName: name },
        });
        if (!result.count) throw new ConflictException('作品已提交，请刷新我的作品。');
        const files = await tx.videoFile.findMany({ where: { videoId: id, kind: 'SOURCE' } });
        await tx.videoFile.deleteMany({ where: { videoId: id, kind: 'SOURCE' } });
        await tx.videoFile.create({ data: { videoId: id, kind: 'SOURCE', bucket, objectKey, contentType: type, sizeBytes: BigInt(length) } });
        return files;
      });
      committed = true;
      await Promise.all(previous.map((file) => this.removeObject(file.bucket, file.objectKey)));
      return this.owned(id, user);
    } finally {
      if (storageAttempted && !committed) {
        // A lost transaction response can leave the commit outcome uncertain.
        const reference = await this.db.videoFile.findUnique({ where: { bucket_objectKey: { bucket, objectKey } } }).catch(() => undefined);
        if (reference === null) await this.removeObject(bucket, objectKey);
      }
      await rm(directory, { recursive: true, force: true }).catch(() => this.logger.warn('Could not remove a temporary upload directory'));
    }
  }

  async media(id: string, user: Account | null, request: IncomingMessage, response: ServerResponse) {
    const video = await this.db.video.findFirst({
      where: { id, deletedAt: null }, select: {
        status: true, uploaderId: true,
        files: { ...latestSource, select: { bucket: true, objectKey: true, sizeBytes: true, contentType: true } },
      },
    });
    const source = video?.files[0];
    if (!video || !source || (video.status !== 'PUBLISHED' && user?.id !== video.uploaderId && user?.role !== 'admin')) {
      throw new NotFoundException('视频文件未找到。');
    }
    const size = source.sizeBytes == null ? (await this.storage.statObject(source.bucket, source.objectKey)).size : Number(source.sizeBytes);
    if (!user) {
      const key = `${source.bucket}/${source.objectKey}`;
      let height = this.originalHeights.get(key);
      if (!height) {
        height = videoHeight(source.contentType, size, async (offset, bytes) => {
          const chunks: Buffer[] = [];
          for await (const chunk of await this.storage.getPartialObject(source.bucket, source.objectKey, offset, bytes)) chunks.push(Buffer.from(chunk));
          return Buffer.concat(chunks);
        });
        if (this.originalHeights.size >= 128) {
          const oldest = this.originalHeights.keys().next().value;
          if (oldest) this.originalHeights.delete(oldest);
        }
        this.originalHeights.set(key, height);
      }
      const pixels = await height.catch((cause: unknown) => { this.originalHeights.delete(key); throw cause; });
      if (!pixels || pixels > 1080) throw new ForbiddenException('游客最高可观看 1080p，请登录后播放此原画。');
    }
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
