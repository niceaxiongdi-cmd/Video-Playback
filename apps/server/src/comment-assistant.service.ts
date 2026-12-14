import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { openFilms } from '@platform/shared/open-films.js';
import { AiService } from './ai/ai.service.js';
import { echoOnly } from './ai/models.js';
import { answerTokens, plain, yohoPrompt } from './ai/yoho-text.js';
import { InfrastructureService } from './infrastructure/infrastructure.service.js';
import { TranscriptService } from './video-transcript.js';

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
    private readonly transcripts: TranscriptService) {}

  private async context(threadKey: string, videoId: string | null) {
    if (!videoId) {
      const film = openFilms.find(item => item.id === threadKey);
      return film ? { title: film.title, description: film.description } : { title: '春之彼方' };
    }
    const info = await this.infra.database.video.findFirst({
      where: { id: videoId, status: 'PUBLISHED', deletedAt: null }, select: { title: true, description: true },
    });
    if (!info) throw new Error('Video unavailable');
    const transcript = await this.transcripts.status(videoId).catch(() => null);
    const captions = transcript?.cues?.map(c => '[' + Math.floor(c.startMs / 1000) + '秒] ' + c.text).join('\n');
    return { title: info.title, description: info.description.slice(0, 1000),
      captions: captions?.slice(0, 6000), partial: Boolean(captions && captions.length > 6000) };
  }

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
      if (echoOnly()) throw new Error('Model unavailable');
      const key = 'soraplay:yoho:comments:' + target.authorId + ':' + Math.floor(Date.now() / 60000);
      const count = await this.infra.redis.eval(
        "local n=redis.call('incr',KEYS[1]); if n==1 then redis.call('expire',KEYS[1],90) end; return n", 1, key);
      if (Number(count) > 5) throw new Error('Rate limited');
      const { parentId, threadKey, videoId } = target;
      const [video, history] = await Promise.all([
        this.context(threadKey, videoId), this.history(threadKey, parentId, target.replyToId),
      ]);
      const answer = plain(await this.ai.generate({
        history,
        system: yohoPrompt('comment'), prompt: JSON.stringify({ question, video }), maxOutputTokens: answerTokens, signal: AbortSignal.timeout(60000),
      })).trim().replaceAll('\0', '');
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
