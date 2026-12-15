import {
  ConflictException, Controller, ForbiddenException, Get, Header, HttpCode,
  Injectable, NotFoundException, Optional, Param, ParseUUIDPipe, Post, Req,
} from '@nestjs/common';
import type { Account } from '@platform/shared';
import { isAdministrator } from '@platform/shared/account-role.js';
import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { json } from 'node:stream/consumers';
import { extractAudio, timeline, webVtt } from './ai/timeline.js';
import { WhisperService } from './ai/whisper.service.js';
import { AuthService, requireAppRequest } from './auth.service.js';
import { InfrastructureService } from './infrastructure/infrastructure.service.js';
import { MediaJobs, type MediaTask } from './ai/media-jobs.js';
import { z } from 'zod';

const lock = 'soraplay:whisper:worker';
type Source = { id: string; bucket: string; objectKey: string; uploaderId: string; key: string; title: string; durationMs: number | null };
const savedCues = z.array(z.object({ startMs: z.number().int().min(0), endMs: z.number().int().min(1),
  text: z.string().trim().min(1).max(20000) }).refine(c => c.endMs > c.startMs)).min(1).max(100000);

@Injectable()
export class TranscriptService {
  private readonly jobs: MediaJobs;
  constructor(private readonly infra: InfrastructureService, private readonly whisper: WhisperService,
    @Optional() jobs?: MediaJobs) { this.jobs = jobs ?? new MediaJobs(infra); }

  private async source(id: string): Promise<Source> {
    const video = await this.infra.database.video.findFirst({
      where: { id, status: 'PUBLISHED', deletedAt: null },
      select: { uploaderId: true, title: true, durationMs: true, files: {
        where: { kind: 'SOURCE' }, orderBy: { createdAt: 'desc' }, take: 1,
        select: { id: true, bucket: true, objectKey: true },
      } },
    });
    const file = video?.files[0];
    if (!video || !file) throw new NotFoundException('未找到可解析的已发布视频。');
    return { ...file, uploaderId: video.uploaderId, title: video.title, durationMs: video.durationMs,
      key: id + '/transcripts/' + file.id + '.json' };
  }

  private async read(source: Source) {
    try {
      // A missing GET can return an empty S3 error body. HEAD reliably distinguishes a missing object.
      await this.infra.storage.statObject(this.infra.mediaBucket, source.key);
      const stream = await this.infra.storage.getObject(this.infra.mediaBucket, source.key);
      return savedCues.parse(await json(stream));
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof z.ZodError) return null;
      if (['NoSuchKey', 'NotFound'].includes((error as NodeJS.ErrnoException).code ?? '')) return null;
      throw error;
    }
  }

  async status(id: string) {
    const source = await this.source(id);
    const cues = await this.read(source);
    if (cues) return { status: 'ready', cues };
    const state = await this.jobs.status(lock, source.id);
    const cloud = process.env.WHISPER_PROVIDER === 'openai';
    return state ? { ...state, cloud } : { status: 'idle', cloud };
  }

  async document(id: string) {
    const source = await this.source(id);
    const cues = await this.read(source);
    if (!cues) throw new ConflictException('请先生成字幕，字幕就绪后才能总结完整视频。');
    return { sourceId: source.id, title: source.title || '视频', durationMs: source.durationMs, cues };
  }

  async start(id: string, user: Account) {
    const source = await this.source(id);
    if (user.id !== source.uploaderId && !isAdministrator(user.role)) {
      throw new ForbiddenException('只有投稿人或管理员能生成字幕。');
    }
    if (await this.read(source)) return { status: 'ready' };
    const recognize = await this.whisper.configure();
    return this.jobs.start(lock, source.id, task => this.process(id, source, recognize, task),
      '字幕生成失败，请检查 Whisper 配置后重试。');
  }

  private async process(id: string, source: Source, recognize: Awaited<ReturnType<WhisperService['configure']>>, task: MediaTask) {
    const { signal } = task;
    const root = process.env.WHISPER_WORK_DIR?.trim() || (process.platform === 'win32'
      ? resolve(__dirname, '../../../.whisper/work') : join(tmpdir(), 'soraplay-whisper'));
    await mkdir(root, { recursive: true });
    const directory = await mkdtemp(join(root, 'transcript-'));
    try {
      if (await this.read(source)) return;
      const { storage, mediaBucket } = this.infra;
      await task.progress('downloading');
      await pipeline(await storage.getObject(source.bucket, source.objectKey),
        createWriteStream(join(directory, 'source')), { signal });
      await task.progress('extracting');
      const files = await extractAudio(directory, signal);
      await task.progress('transcribing', 0, files.length);
      const cues = await timeline(files, recognize, signal, (done, total) => task.progress('transcribing', done, total));
      signal.throwIfAborted();
      if ((await this.source(id)).id !== source.id) return;
      await task.progress('saving');
      await task.check();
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
