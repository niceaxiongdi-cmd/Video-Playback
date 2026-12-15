import { BadGatewayException, BadRequestException, Body, ConflictException, Controller, Get, Header, HttpCode,
  HttpException, Injectable, NotFoundException, Optional, Param, ParseUUIDPipe, Post, Query, Req, StreamableFile } from '@nestjs/common';
import type { Account } from '@platform/shared';
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Transform } from 'node:stream';
import { buffer, json } from 'node:stream/consumers';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { AuthService, requireAppRequest } from './auth.service.js';
import { InfrastructureService } from './infrastructure/infrastructure.service.js';
import { AiService, visionIdentity } from './ai/ai.service.js';
import { MediaJobs, type MediaTask } from './ai/media-jobs.js';
import { MediaError, clock } from './ai/timeline.js';
import { atTime, captionWindow } from './ai/video-evidence.js';
import { TranscriptService } from './video-transcript.js';
import { extractVisualFrames, visualFrame, visualMetadata } from './ai/visual-frames.js';
import { visualIndex, type VisualImage, type VisualIndex } from './ai/vision-schema.js';

const lock = 'soraplay:visual:worker';
const published = { status: 'PUBLISHED', deletedAt: null } as const;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const frameTime = (ms: number) => clock(ms) + (ms % 1000 ? '.' + String(ms % 1000).padStart(3, '0') : '');
const askInput = z.object({ question: z.string().trim().min(1).max(2000), atMs: z.number().int().min(0).max(14400000).optional() });
type VisualReply = { answer: string; uncertain: boolean; references: { id: string; timeMs: number; imageUrl: string }[] };
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
type Source = Awaited<ReturnType<VideoVisualService['source']>>;
export const wantsVisual = (q: string) => /OCR|画面|镜头|截图|关键帧|屏幕|视觉|图像|颜色|穿着|场景|出现了什么|画中|图中|文字识别|读图|画面文字/i.test(q) &&
  !/怎么|如何|什么是|教程/.test(q);
export const wantsCommentVisual = (q: string) => wantsVisual(q) &&
  (/(?:这|本|该)(?:个|段|部|条)?(?:视频|画面|作品)|视频(?:里|中|的)|屏幕上|画面上|图中|画中/.test(q) ||
    atTime(q) !== undefined || /^(?:请|帮我)?(?:提取|列出|查看)?(?:关键帧|画面文字|OCR)[。！？?]*$/i.test(q.trim()));

@Injectable()
export class VideoVisualService {
  constructor(private readonly infra: InfrastructureService, private readonly ai: AiService, private readonly jobs: MediaJobs,
    @Optional() private readonly transcripts?: TranscriptService) {}

  async source(id: string) {
    const info = await this.infra.database.video.findFirst({ where: { id, ...published }, select: { title: true,
      durationMs: true, files: { where: { kind: 'SOURCE' }, orderBy: { createdAt: 'desc' }, take: 1,
        select: { id: true, bucket: true, objectKey: true } } } });
    const file = info?.files[0];
    if (!info || !file) throw new NotFoundException('未找到可读取画面的已发布视频。');
    const hash = createHash('sha256').update(JSON.stringify({ version: 1, file, vision: visionIdentity(), policy: 'scene-and-coverage-12' })).digest('hex');
    return { file, hash, prefix: id + '/visual/' + hash, title: info.title, durationMs: info.durationMs };
  }

  private async read(source: Source) {
    const key = source.prefix + '/index.json';
    try {
      await this.infra.storage.statObject(this.infra.mediaBucket, key);
      const index = visualIndex.parse(await json(await this.infra.storage.getObject(this.infra.mediaBucket, key)));
      return index.analysisId === source.hash ? index : undefined;
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof z.ZodError || ['NoSuchKey', 'NotFound'].includes((error as { code?: string }).code ?? '')) return;
      throw error;
    }
  }

  private urls(id: string, index: VisualIndex) {
    return { ...index, frames: index.frames.map(frame => ({ ...frame, imageUrl: this.imageUrl(id, frame.id, index.analysisId) })) };
  }
  private imageUrl(id: string, frameId: string, version: string) { return `/api/videos/${id}/visual/frames/${frameId}?v=${version}`; }

  async status(id: string) {
    const source = await this.source(id);
    const index = await this.read(source);
    if (index) return { status: 'ready' as const, analysis: this.urls(id, index) };
    return await this.jobs.status(lock, source.hash) ?? { status: 'idle' as const };
  }

  private async quota(viewer: Pick<Account, 'id'>) {
    const count = await this.infra.redis.eval("local n=redis.call('incr',KEYS[1]); if n==1 then redis.call('expire',KEYS[1],90) end; return n", 1,
      'soraplay:visual:rate:' + viewer.id + ':' + Math.floor(Date.now() / 60000));
    if (Number(count) > 5) throw new HttpException('视觉请求过于频繁，请稍后重试。', 429);
  }

  private async local() {
    if ((await this.ai.visionReadiness()).status !== 'ready') throw new HttpException('本地视觉模型未就绪，请稍后重试。', 503);
  }

  private async withVideo<T>(source: Source, task: MediaTask, work: (path: string) => Promise<T>) {
    const root = process.env.WHISPER_WORK_DIR?.trim() || (process.platform === 'win32'
      ? resolve(__dirname, '../../../.whisper/work') : join(tmpdir(), 'soraplay-visual'));
    await mkdir(root, { recursive: true });
    const directory = await mkdtemp(join(root, 'visual-'));
    try {
      await task.progress('downloading');
      let size = 0;
      const limit = new Transform({ transform(chunk, _encoding, next) {
        size += chunk.length;
        next(size > 105 * 1024 * 1024 ? new MediaError('视频原片过大，暂不支持画面解析。') : null, chunk);
      } });
      const path = join(directory, 'source');
      await pipeline(await this.infra.storage.getObject(source.file.bucket, source.file.objectKey), limit, createWriteStream(path), { signal: task.signal });
      return await work(path);
    } finally { await rm(directory, { recursive: true, force: true }); }
  }

  private async writeImage(source: Source, id: string, image: Buffer) {
    await this.infra.storage.putObject(this.infra.mediaBucket, source.prefix + '/' + id + '.jpg', image, image.length, { 'Content-Type': 'image/jpeg' });
  }

  async start(id: string, viewer: Pick<Account, 'id'>) {
    const source = await this.source(id);
    if (await this.read(source)) return { status: 'ready' as const };
    const current = await this.jobs.status(lock, source.hash);
    if (current?.status === 'processing') return current;
    await this.local(); await this.quota(viewer);
    return this.jobs.start(lock, source.hash, task => this.withVideo(source, task, async path => {
      await task.progress('extracting');
      const extracted = await extractVisualFrames(path, task.signal);
      const frames: VisualIndex['frames'] = [];
      for (const [i, frame] of extracted.frames.entries()) {
        await task.progress('recognizing', i, extracted.frames.length);
        const frameId = 'f' + String(i).padStart(3, '0');
        const observation = await this.ai.inspectFrame({ id: frameId, timeMs: frame.timeMs, image: frame.image }, task.signal, viewer.id);
        await task.check();
        await this.writeImage(source, frameId, frame.image);
        frames.push({ id: frameId, requestedMs: frame.requestedMs, timeMs: frame.timeMs, reason: frame.reason, ...observation });
      }
      await task.check();
      if ((await this.source(id)).hash !== source.hash) return;
      await task.progress('saving');
      const index = visualIndex.parse({ version: 1, analysisId: source.hash, durationMs: extracted.durationMs,
        sceneDetection: extracted.sceneDetection, sampled: true, generatedAt: new Date().toISOString(), frames });
      const payload = Buffer.from(JSON.stringify(index));
      await this.infra.storage.putObject(this.infra.mediaBucket, source.prefix + '/index.json', payload, payload.length, { 'Content-Type': 'application/json' });
    }), '画面解析失败，请检查 FFmpeg 和本地视觉模型后重试。', 1800000);
  }

  async image(id: string, frameId: string, version: string) {
    const source = await this.source(id);
    if (version !== source.hash || !/^(?:f\d{3}|at-\d{1,8})$/.test(frameId)) throw new NotFoundException();
    if (frameId.startsWith('f') && !(await this.read(source))?.frames.some(f => f.id === frameId)) throw new NotFoundException();
    const key = source.prefix + '/' + frameId + '.jpg';
    try {
      await this.infra.storage.statObject(this.infra.mediaBucket, key);
      return await this.infra.storage.getObject(this.infra.mediaBucket, key);
    } catch (error) {
      if (['NotFound', 'NoSuchKey'].includes((error as { code?: string }).code ?? '')) throw new NotFoundException();
      throw error;
    }
  }

  async ask(id: string, question: string, viewer: Pick<Account, 'id'>, atMs?: number) {
    const parsed = askInput.safeParse({ question, atMs });
    if (!parsed.success) throw new BadRequestException('请输入有效问题与视频时间。');
    const source = await this.source(id);
    const at = parsed.data.atMs ?? atTime(question);
    if (at !== undefined && (!Number.isSafeInteger(at) || at < 0 || at >= (source.durationMs || 14400000)))
      throw new BadRequestException('指定时间超出视频时长。');
    const index = at === undefined ? await this.read(source) : undefined;
    if (at === undefined && !index) throw new ConflictException('请先解析关键帧，或指定视频时间后提问。');
    await this.local(); await this.quota(viewer);
    const answer = deferred<VisualReply>();
    let completed: Awaited<typeof answer.promise> | undefined;
    void answer.promise.catch(() => {});
    await this.jobs.start(lock, 'ask-' + randomUUID(), async task => {
      try {
        let frames: VisualImage[];
        if (at !== undefined) {
          frames = await this.withVideo(source, task, async path => {
            const meta = await visualMetadata(path, task.signal);
            const frame = await visualFrame(path, at, meta, task.signal);
            const frameId = 'at-' + at;
            await this.writeImage(source, frameId, frame.image);
            return [{ id: frameId, timeMs: frame.timeMs, image: frame.image }];
          });
        } else {
          const selected = index!.frames.length > 1 ? [index!.frames[0], index!.frames.at(-1)!] : index!.frames;
          frames = await Promise.all(selected.map(async f => ({ id: f.id, timeMs: f.timeMs,
            image: await buffer(await this.infra.storage.getObject(this.infra.mediaBucket, source.prefix + '/' + f.id + '.jpg')) })));
        }
        await task.progress('answering');
        const result = await this.ai.answerVision(frames, parsed.data.question, task.signal, viewer.id);
        if (result.frameIds.some(ref => !frames.some(f => f.id === ref))) throw new BadGatewayException('视觉引用校验失败。');
        await task.check();
        if ((await this.source(id)).hash !== source.hash) throw new ConflictException('视频已更新，请重新提问。');
        let text = result.answer;
        if (/字幕|原话|台词|对白/.test(parsed.data.question)) {
          try {
            const transcript = await this.transcripts?.status(id);
            text += transcript?.cues?.length ? '\n\n语音字幕（已有转写）\n' + captionWindow(transcript.cues, at ?? frames[0].timeMs).captions
              : '\n\n语音字幕\n' + (transcript?.status === 'processing' ? '字幕正在生成。' : '暂无可用语音字幕。') + '画面文字不代表对白。';
          } catch { text += '\n\n暂时无法读取语音字幕，请稍后重试；画面文字不代表对白。'; }
        }
        completed = { answer: text, uncertain: result.uncertain, references: result.frameIds.map(ref => {
          const frame = frames.find(f => f.id === ref)!;
          return { id: ref, timeMs: frame.timeMs, imageUrl: this.imageUrl(id, ref, source.hash) };
        }) };
      } catch (error) {
        throw error;
      }
    }, '视觉问答未完成，请重新提问。', 300000, error => {
      if (!error && completed) answer.resolve(completed);
      else answer.reject(error instanceof MediaError ? new BadRequestException(error.message)
        : error instanceof HttpException ? error : new BadGatewayException('视觉问答失败，请稍后重试。'));
    });
    return answer.promise;
  }

  async assistant(id: string, viewer: Pick<Account, 'id'>, question: string, fallbackMs?: number) {
    if (!uuid.test(id)) return undefined;
    const at = atTime(question) ?? (/当前|现在|这里/.test(question) ? fallbackMs : undefined);
    if (at === undefined) {
      const state = await this.status(id);
      if (state.status !== 'ready') {
        if (state.status !== 'processing') await this.start(id, viewer);
        return '正在提取关键帧并识别画面文字，请稍后查看“画面分析”，或继续提问指定时间。';
      }
      if (/关键帧|OCR|画面文字|屏幕文字|文字识别/i.test(question)) return state.analysis.frames.map(f =>
        '[' + frameTime(f.timeMs) + '] ' + f.description.slice(0, 280) + '\n画面文字：' + (f.ocr.slice(0, 4).map(line => line.text.slice(0, 120) +
          (line.uncertain ? '（待核对）' : '')).join('；') || '未识别到清晰文字')).join('\n\n').slice(0, 7500) +
          '\n\n以上为采样画面，画面文字不等同于语音字幕。完整结果可在播放页“画面分析”查看。';
    }
    const result = await this.ask(id, question, viewer, at);
    return result.answer + '\n依据画面：' + result.references.map(r => frameTime(r.timeMs)).join('、') +
      (result.uncertain ? '\n画面信息有限，请结合原片核对。' : '') + '\n仅依据所列采样帧，不能确认未提供的声音或连续动作。';
  }
}

@Controller('videos/:id/visual')
export class VideoVisualController {
  constructor(private readonly auth: AuthService, private readonly visual: VideoVisualService) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  status(@Param('id', ParseUUIDPipe) id: string) { return this.visual.status(id); }
  @Post()
  @HttpCode(202)
  async start(@Req() request: IncomingMessage, @Param('id', ParseUUIDPipe) id: string) {
    requireAppRequest(request);
    return this.visual.start(id, await this.auth.requireAccount(request));
  }
  @Get('frames/:frameId')
  @Header('Cache-Control', 'no-store')
  async image(@Param('id', ParseUUIDPipe) id: string, @Param('frameId') frameId: string, @Query('v') version: string) {
    return new StreamableFile(await this.visual.image(id, frameId, version), { type: 'image/jpeg' });
  }
  @Post('ask')
  @HttpCode(200)
  async ask(@Req() request: IncomingMessage, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    requireAppRequest(request);
    const viewer = await this.auth.requireAccount(request);
    const parsed = askInput.safeParse(body);
    if (!parsed.success) throw new BadRequestException('请输入有效问题与视频时间。');
    return this.visual.ask(id, parsed.data.question, viewer, parsed.data.atMs);
  }
}
