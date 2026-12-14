import {
  ConflictException, Controller, ForbiddenException, Get, Header, HttpCode,
  Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Req,
} from '@nestjs/common';
import type { Account } from '@platform/shared';
import { isAdministrator } from '@platform/shared/account-role.js';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { json } from 'node:stream/consumers';
import { extractAudio, MediaError, timeline, webVtt, type Cue } from './ai/timeline.js';
import { WhisperService } from './ai/whisper.service.js';
import { AuthService, requireAppRequest } from './auth.service.js';
import { InfrastructureService } from './infrastructure/infrastructure.service.js';

const lock = 'soraplay:whisper:worker';
const release = "if redis.call('get',KEYS[1]) == ARGV[1] then return redis.call('del',KEYS[1]) end return 0";
type Source = { id: string; bucket: string; objectKey: string; uploaderId: string; key: string };
const failure = (source: Source) => 'soraplay:whisper:error:' + source.id;

@Injectable()
export class TranscriptService {
  constructor(private readonly infra: InfrastructureService, private readonly whisper: WhisperService) {}

  private async source(id: string): Promise<Source> {
    const video = await this.infra.database.video.findFirst({
      where: { id, status: 'PUBLISHED', deletedAt: null },
      select: { uploaderId: true, files: {
        where: { kind: 'SOURCE' }, orderBy: { createdAt: 'desc' }, take: 1,
        select: { id: true, bucket: true, objectKey: true },
      } },
    });
    const file = video?.files[0];
    if (!video || !file) throw new NotFoundException('未找到可解析的已发布视频。');
    return { ...file, uploaderId: video.uploaderId, key: id + '/transcripts/' + file.id + '.json' };
  }

  private async read(source: Source) {
    try {
      // A missing GET can return an empty S3 error body. HEAD reliably distinguishes a missing object.
      await this.infra.storage.statObject(this.infra.mediaBucket, source.key);
      const stream = await this.infra.storage.getObject(this.infra.mediaBucket, source.key);
      return await json(stream) as Cue[];
    } catch (error) {
      if (['NoSuchKey', 'NotFound'].includes((error as NodeJS.ErrnoException).code ?? '')) return null;
      throw error;
    }
  }

  async status(id: string) {
    const source = await this.source(id);
    const cues = await this.read(source);
    if (cues) return { status: 'ready', cues };
    const [active, message] = await this.infra.redis.mget(lock, failure(source));
    if (active?.startsWith(source.id + ':')) return { status: 'processing' };
    const cloud = process.env.WHISPER_PROVIDER === 'openai';
    return message ? { status: 'failed', message, cloud } : { status: 'idle', cloud };
  }

  async start(id: string, user: Account) {
    const source = await this.source(id);
    if (user.id !== source.uploaderId && !isAdministrator(user.role)) {
      throw new ForbiddenException('只有投稿人或管理员能生成字幕。');
    }
    if (await this.read(source)) return { status: 'ready' };
    const recognize = await this.whisper.configure();
    const redis = this.infra.redis;
    const token = source.id + ':' + randomUUID();
    if (!await redis.set(lock, token, 'EX', 3700, 'NX')) {
      if ((await redis.get(lock))?.startsWith(source.id + ':')) return { status: 'processing' };
      throw new ConflictException('正在解析其他视频，请稍后再试。');
    }
    void this.process(id, source, recognize).catch(async error => {
      const message = error instanceof MediaError ? error.message : '字幕生成失败，请检查 Whisper 配置后重试。';
      await redis.set(failure(source), message, 'EX', 86400).catch(() => {});
    }).finally(async () => {
      await redis.eval(release, 1, lock, token).catch(() => {});
    });
    return { status: 'processing' };
  }

  private async process(id: string, source: Source, recognize: Awaited<ReturnType<WhisperService['configure']>>) {
    const signal = AbortSignal.timeout(3600000);
    const directory = await mkdtemp(join(tmpdir(), 'soraplay-whisper-'));
    try {
      if (await this.read(source)) return;
      const { storage, mediaBucket } = this.infra;
      await pipeline(await storage.getObject(source.bucket, source.objectKey),
        createWriteStream(join(directory, 'source')), { signal });
      const files = await extractAudio(directory, signal);
      const cues = await timeline(files, recognize, signal);
      signal.throwIfAborted();
      if ((await this.source(id)).id !== source.id) return;
      const payload = Buffer.from(JSON.stringify(cues));
      await storage.putObject(mediaBucket, source.key, payload, payload.length, { 'Content-Type': 'application/json' });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}

@Controller('videos/:id/transcript')
export class TranscriptController {
  constructor(private readonly auth: AuthService, private readonly transcripts: TranscriptService) {}

  @Post()
  @HttpCode(202)
  async start(@Req() request: IncomingMessage, @Param('id', ParseUUIDPipe) id: string) {
    requireAppRequest(request);
    return this.transcripts.start(id, await this.auth.requireAccount(request));
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  status(@Param('id', ParseUUIDPipe) id: string) {
    return this.transcripts.status(id);
  }

  @Get('captions.vtt')
  @Header('Content-Type', 'text/vtt; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  async captions(@Param('id', ParseUUIDPipe) id: string) {
    const { cues } = await this.transcripts.status(id);
    if (!cues) throw new NotFoundException('暂无字幕。');
    return webVtt(cues);
  }
}
