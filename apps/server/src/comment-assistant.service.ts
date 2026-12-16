import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { videoEvidence, commentaryPrompt, wantsCommentCommentary } from './ai/video-evidence.js';
import { AiService } from './ai/ai.service.js';
import { RagService } from './ai/rag.service.js';
import { discoverVideos, discoveryQuery } from './ai/video-discovery.js';
import { referenced } from './ai/citations.js';
import { echoOnly } from './ai/models.js';
import { answerTokens, plain, yohoPrompt } from './ai/yoho-text.js';
import { InfrastructureService } from './infrastructure/infrastructure.service.js';
import { TranscriptService } from './video-transcript.js';
import { VideoSummaryService, wantsCommentSummary } from './video-summary.js';
import { VideoVisualService, wantsCommentVisual } from './video-visual.js';

export function questionFromComment(body: string) {
  const mention = /[@＠]yoho助手/gi;
  if (!mention.test(body)) return null;
  const question = body.replace(mention, '').replace(/^[\s:：,，+＋、]+/u, '').trim();
  if (!/[\p{L}\p{N}\p{S}]/u.test(question)) throw new BadRequestException('请在 @yoho助手 后写下你的问题。');
  return question;
}

@Injectable()
export class CommentAssistantService {
  private readonly logger = new Logger(CommentAssistantService.name);

  constructor(private readonly infra: InfrastructureService, private readonly ai: AiService,
    private readonly transcripts: TranscriptService, @Optional() private readonly rag?: RagService,
    @Optional() private readonly summaries?: VideoSummaryService,
    @Optional() private readonly visual?: VideoVisualService) {}

  private async history(threadKey: string, parentId: string | null, replyToId: string | null) {
    const turns: { question: string; answer: string }[] = [];
    // Follow only direct replies, never neighboring conversations under the same root.
    while (parentId && replyToId && turns.length < 3) {
      const answer = await this.infra.database.comment.findFirst({
        where: { id: replyToId, threadKey, parentId, deletedAt: null, assistantForId: { not: null } },
        select: { body: true, assistantFor: {
          select: { id: true, parentId: true, threadKey: true, deletedAt: true, body: true, replyToId: true },
        } },
      });
      const previous = answer?.assistantFor;
      if (!previous || previous.deletedAt || previous.threadKey !== threadKey ||
          (previous.id !== parentId && previous.parentId !== parentId)) break;
      turns.unshift({ question: questionFromComment(previous.body) ?? previous.body, answer: answer.body.slice(0, 4000) });
      replyToId = previous.replyToId;
    }
    return turns;
  }

  async respond(id: string, question: string) {
    const db = this.infra.database;
    const pending = { id, assistantStatus: 'pending', deletedAt: null };
    try {
      const target = await db.comment.findFirst({ where: pending,
        select: { parentId: true, replyToId: true, threadKey: true, videoId: true, authorId: true } });
      if (!target?.authorId) return;

      const key = 'soraplay:yoho:comments:' + target.authorId + ':' + Math.floor(Date.now() / 60000);
      const count = await this.infra.redis.eval(
        "local n=redis.call('incr',KEYS[1]); if n==1 then redis.call('expire',KEYS[1],90) end; return n", 1, key);
      if (Number(count) > 5) throw new Error('Rate limited');
      const { parentId, threadKey, videoId } = target;
      const history = await this.history(threadKey, parentId, target.replyToId);
      const commentary = wantsCommentCommentary(question) ||
        (wantsCommentCommentary(history.at(-1)?.question ?? '') && /再详细|展开|具体|优点|缺点|改进|为什么这么说/.test(question));
      const analysisQuestion = commentary ? '讲解和评价这个视频，' + question : question;
      const discovery = discoveryQuery(question);
      const catalogAnswer = discovery ? (await discoverVideos(db, discovery)).text : undefined;
      const vision = !commentary && this.visual && wantsCommentVisual(question)
        ? await this.visual.assistant(threadKey, { id: target.authorId }, question) : undefined;
      const summary = catalogAnswer ?? vision ?? (!commentary && this.summaries && wantsCommentSummary(question)
        ? await this.summaries.assistant(threadKey, { id: target.authorId }, question) : undefined);
      const evidence = summary ? { direct: summary, video: undefined }
        : await videoEvidence(this.infra, this.transcripts, this.ai, threadKey, analysisQuestion);
      if (!evidence || (!evidence.direct && echoOnly())) throw new Error('Unavailable');
      const { video } = evidence;
      const knowledge = !commentary && !evidence.direct && this.rag?.retrieve ? await this.rag.retrieve(question, history) : undefined;
      const snippets = commentary ? '本轮只分析提供的视频资料。' : knowledge?.context ?? (evidence.direct || knowledge ? undefined : await this.rag?.context(question, history));
      let answer = plain(evidence.direct ?? await this.ai.generate({
        actorId: target.authorId, operation: 'comment',
        history,
        system: yohoPrompt('comment', snippets) + (commentary ? commentaryPrompt : ''), prompt: JSON.stringify({ question, video }), maxOutputTokens: answerTokens, signal: AbortSignal.timeout(60000),
      })).trim().replaceAll('\0', '');
      if (knowledge) {
        const checked = referenced(answer, knowledge.citations);
        const sources = checked.citations?.filter(c => c.cited) ?? [];
        answer = checked.text + (sources.length ? '\n\n来源：' + sources.map(c => '[' + c.number + '] ' + c.title).join('；') : '');
      }
      if (!answer) throw new Error('Empty answer');
      await db.$transaction(async tx => {
        const claimed = await tx.comment.updateMany({ where: {
          ...pending, authorId: target.authorId,
          ...(parentId ? { parent: { deletedAt: null } } : {}),
          ...(videoId ? { video: { status: 'PUBLISHED', deletedAt: null } } : {}),
        }, data: { assistantStatus: 'answered' } });
        if (!claimed.count) return;
        await tx.comment.create({ data: {
          threadKey, videoId, parentId: parentId ?? id, assistantForId: id, replyToId: parentId ? id : null, body: answer,
        } });
      });
    } catch {
      this.logger.warn('Could not generate a yoho comment reply for ' + id);
      await db.comment.updateMany({ where: pending, data: { assistantStatus: 'failed' } }).catch(() => {});
    }
  }
}
