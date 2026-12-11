import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { VideoRenditions } from '@platform/shared';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { InfrastructureService } from './infrastructure/infrastructure.service.js';
import { videoHeight } from './video-height.js';

export const renditionHeights = [360, 480, 720, 1080] as const;
const run = promisify(execFile);
const encoder = 'soraplay:rendition:encoder';
const release = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0";
type Source = { id: string; bucket: string; objectKey: string; sizeBytes: bigint | null; contentType: string };

export function renditionKey(videoId: string, sourceId: string, height: number) {
  return videoId + '/mp4-' + sourceId + '-' + height + '.mp4';
}

@Injectable()
export class VideoRenditionsService {
  private readonly logger = new Logger(VideoRenditionsService.name);
  private readonly sourceHeights = new Map<string, Promise<number | undefined>>();

  constructor(private readonly infrastructure: InfrastructureService) {}

  private get db() { return this.infrastructure.database; }
  private get storage() { return this.infrastructure.storage; }
  private get redis() { return this.infrastructure.redis; }

  async qualities(id: string): Promise<VideoRenditions> {
    const video = await this.db.video.findFirst({
      where: { id, status: 'PUBLISHED', deletedAt: null },
      select: { files: {
        where: { kind: { in: ['SOURCE', 'MP4_VARIANT'] } },
        orderBy: { createdAt: 'desc' },
        select: { id: true, kind: true, bucket: true, objectKey: true, contentType: true, sizeBytes: true },
      } },
    });
    if (!video) throw new NotFoundException('视频未找到。');
    const source = video.files.find((file) => file.kind === 'SOURCE');
    if (!source) return { items: [], processing: false };
    const ready = renditionHeights.filter((height) =>
      video.files.some((file) => file.kind === 'MP4_VARIANT' && file.objectKey === renditionKey(id, source.id, height)));
    const items = ready.map((height) => ({ height, src: '/api/videos/' + id + '/media?quality=' + height }));
    const height = await this.readHeight(source);
    const missing = renditionHeights.filter((quality) => height !== undefined && quality < height && !ready.includes(quality));
    if (!missing.length) return { items, processing: false };

    const retryKey = 'soraplay:rendition:retry:' + source.id;
    try {
      if (await this.redis.exists(retryKey)) return { items, processing: false };
      const token = randomUUID();
      // One encoder across the LAN and production API processes.
      if (await this.redis.set(encoder, token, 'EX', 3600, 'NX')) {
        void this.encode(id, source, missing).catch(async (error: NodeJS.ErrnoException) => {
          this.logger.warn('Could not prepare renditions for ' + id + ': ' + (error.code ?? error.name));
          await this.redis.set(retryKey, '1', 'EX', 300).catch(() => {});
        }).finally(async () => {
          await this.redis.eval(release, 1, encoder, token).catch(() => {});
        });
      }
      return { items, processing: true };
    } catch {
      return { items, processing: false };
    }
  }

  readHeight(source: Source) {
    let result = this.sourceHeights.get(source.id);
    if (!result) {
      result = (async () => {
        const size = source.sizeBytes == null ? (await this.storage.statObject(source.bucket, source.objectKey)).size : Number(source.sizeBytes);
        return videoHeight(source.contentType, size, async (offset, length) => {
          const chunks: Buffer[] = [];
          for await (const chunk of await this.storage.getPartialObject(source.bucket, source.objectKey, offset, length)) chunks.push(Buffer.from(chunk));
          return Buffer.concat(chunks);
        });
      })().catch(() => {
        this.sourceHeights.delete(source.id);
        return undefined;
      });
      if (this.sourceHeights.size >= 128) {
        const oldest = this.sourceHeights.keys().next().value;
        if (oldest) this.sourceHeights.delete(oldest);
      }
      this.sourceHeights.set(source.id, result);
    }
    return result;
  }

  private async encode(id: string, source: Source, heights: number[]) {
    const directory = await mkdtemp(join(tmpdir(), 'soraplay-renditions-'));
    try {
      const input = join(directory, 'source');
      const output = join(directory, 'rendition.mp4');
      await pipeline(await this.storage.getObject(source.bucket, source.objectKey), createWriteStream(input), {
        signal: AbortSignal.timeout(60_000),
      });
      const bucket = this.infrastructure.mediaBucket;
      for (const height of heights) {
        await run(process.env.FFMPEG_PATH || 'ffmpeg', [
          '-y', '-nostdin', '-v', 'error', '-protocol_whitelist', 'file,pipe', '-noautorotate', '-threads', '2', '-i', input,
          '-map', '0:V:0', '-map', '0:a:0?', '-vf', 'scale=-2:' + height + ',setsar=1', '-filter_threads', '1',
          '-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', output,
        ], { timeout: 12 * 60_000, maxBuffer: 64 * 1024, windowsHide: true });
        if (!await this.db.video.findFirst({
          where: { id, status: 'PUBLISHED', deletedAt: null, files: { some: { id: source.id } } },
          select: { id: true },
        })) return;
        const objectKey = renditionKey(id, source.id, height);
        const { size } = await stat(output);
        await this.storage.fPutObject(bucket, objectKey, output, { 'Content-Type': 'video/mp4' });
        await this.db.videoFile.createMany({
          data: { videoId: id, kind: 'MP4_VARIANT', bucket, objectKey, contentType: 'video/mp4', sizeBytes: BigInt(size), height },
          skipDuplicates: true,
        });
      }
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(() => this.logger.warn('Could not remove rendition temporary files.'));
    }
  }
}
