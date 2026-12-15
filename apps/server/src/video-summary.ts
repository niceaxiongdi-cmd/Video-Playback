import { Controller, Get, Header, HttpCode, HttpException, Injectable, Param, ParseUUIDPipe, Post, Req, ServiceUnavailableException } from '@nestjs/common';
import type { Account } from '@platform/shared';
import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { json } from 'node:stream/consumers';
import { AuthService, requireAppRequest } from './auth.service.js';
import { InfrastructureService } from './infrastructure/infrastructure.service.js';
import { TranscriptService } from './video-transcript.js';
import { AiService } from './ai/ai.service.js';
import { MediaJobs } from './ai/media-jobs.js';
import { chatIdentity, echoOnly } from './ai/models.js';
import { savedSummary, summarizeTimeline, summaryParts } from './ai/hierarchical-summary.js';
import { z } from 'zod';
import { atTime } from './ai/video-evidence.js';

const lock = 'soraplay:summary:worker';
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
export const wantsFullSummary = (q: string) => /总结|概括|分层摘要|章节|知识点/.test(q) && atTime(q) === undefined &&
  !/怎么|如何|什么是|上面|上一条|上一个|这条评论|你的回答/.test(q);
export const wantsCommentSummary = (q: string) => wantsFullSummary(q) &&
  (/(?:这|本|该)(?:个|段|部|条)?(?:视频|作品|片)|视频的|视频内容/.test(q) ||
    /^(?:请|帮我|麻烦)?(?:(?:总结|概括)(?:一下|下)?|(?:列出)?(?:章节(?:和知识点)?|知识点))[。！?？]*$/.test(q.trim()));

@Injectable()
export class VideoSummaryService {
  constructor(private readonly infra: InfrastructureService, private readonly transcripts: TranscriptService,
    private readonly ai: AiService, private readonly jobs: MediaJobs) {}

  private async source(id: string) {
    const doc = await this.transcripts.document(id);
    const model = chatIdentity();
    const hash = createHash('sha256').update(JSON.stringify({ version: 1, source: doc.sourceId, title: doc.title, cues: doc.cues, model })).digest('hex');
    return { doc, model, hash, key: id + '/summaries/' + hash + '.json' };
  }

  private async read(key: string) {
    try {
      await this.infra.storage.statObject(this.infra.mediaBucket, key);
      return savedSummary.parse(await json(await this.infra.storage.getObject(this.infra.mediaBucket, key)));
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof z.ZodError) return;
      if (['NoSuchKey', 'NotFound'].includes((error as NodeJS.ErrnoException).code ?? '')) return;
      throw error;
    }
  }

  async status(id: string) {
    const source = await this.source(id);
    const summary = await this.read(source.key);
    if (summary) return { status: 'ready' as const, summary };
    return await this.jobs.status(lock, source.hash) ?? { status: 'idle' as const };
  }

  async start(id: string, viewer: Pick<Account, 'id'>) {
    // source() permits published, non-deleted videos only. Summary results use
    // public subtitles, contain no account records, and can be reused by viewers.
    if (echoOnly()) throw new ServiceUnavailableException('请先配置支持结构化输出的 AI 模型。');
    const source = await this.source(id);
    summaryParts(source.doc.cues); // Fail before starting an over-budget job.
    if (await this.read(source.key)) return { status: 'ready' as const };
    const current = await this.jobs.status(lock, source.hash);
    if (current?.status === 'processing') return current;
    const quota = await this.infra.redis.eval("local n=redis.call('incr',KEYS[1]); if n==1 then redis.call('expire',KEYS[1],90) end; return n",
      1, 'soraplay:summary:rate:' + viewer.id + ':' + Math.floor(Date.now() / 60000));
    if (Number(quota) > 5) throw new HttpException('生成总结过于频繁，请稍后重试。', 429);
    return this.jobs.start(lock, source.hash, async task => {
      const summary = await summarizeTimeline(this.ai, source.doc.title, source.doc.cues, task.signal,
        (done, total) => task.progress('summarizing', done, total), viewer.id);
      await task.check();
      if ((await this.source(id)).hash !== source.hash) return;
      await task.progress('saving');
      const payload = Buffer.from(JSON.stringify({ ...summary, model: source.model }));
      await this.infra.storage.putObject(this.infra.mediaBucket, source.key, payload, payload.length, { 'Content-Type': 'application/json' });
    }, '视频总结失败，请检查模型配置后重试。', 1800000);
  }

  async assistant(id: string, viewer: Pick<Account, 'id'>, question: string) {
    if (!uuid.test(id)) return '完整视频总结暂时支持已生成字幕的本站投稿视频。';
    try {
      const state = await this.status(id);
      if (state.status === 'ready' && 'summary' in state) {
        const { summary } = state;
        const chapters = summary.chapters.map(c => `${c.title}（${format(c.startMs)}–${format(c.endMs)}）\n${c.summary}`);
        const points = summary.knowledgePoints.map(p => '• ' + p.text + ' ' + p.references.map(r => format(r.startMs)).join('、'));
        return '《' + summary.title + '》\n' + (/只要.*(?:章节)|章节列表/.test(question) ? '' : summary.overview + '\n\n') +
          '章节\n' + chapters.join('\n\n') + '\n\n知识点\n' + points.join('\n') + '\n\n依据完整可用字幕整理，未分析全部画面。';
      }
      if (state.status === 'processing') return '正在分段总结完整字幕' +
        ('total' in state && state.total ? `（${state.completed ?? 0}/${state.total}）` : '') + '，请稍后发送“查看这个视频的总结”。';
      if (state.status === 'failed' && !/重新|重试/.test(question)) return '上次总结未完成。请在播放页查看提示并重新生成。';
      await this.start(id, viewer);
      return '已开始生成视频分层摘要、章节和知识点，请稍后查看总结。';
    } catch (error) {
      if (error instanceof ServiceUnavailableException) return '视频总结暂不可用，请确认已配置支持结构化输出的模型。';
      if ((error as { status?: number }).status === 409) return '请先生成这个视频的字幕，或等待正在处理的视频完成后再试。';
      throw error;
    }
  }
}
const format = (ms: number) => String(Math.floor(ms / 3600000)).padStart(2, '0') + ':' +
  String(Math.floor(ms / 60000) % 60).padStart(2, '0') + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0');

@Controller('videos/:id/summary')
export class VideoSummaryController {
  constructor(private readonly auth: AuthService, private readonly summaries: VideoSummaryService) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  status(@Param('id', ParseUUIDPipe) id: string) { return this.summaries.status(id); }
  @Post()
  @HttpCode(202)
  async start(@Req() request: IncomingMessage, @Param('id', ParseUUIDPipe) id: string) {
    requireAppRequest(request);
    return this.summaries.start(id, await this.auth.requireAccount(request));
  }
}
