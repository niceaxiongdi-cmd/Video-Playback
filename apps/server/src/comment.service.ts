import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@platform/database';
import type { Account, VideoCommentPage, VideoComment, VideoCommentReaction, VideoCommentReactionResult } from '@platform/shared';
import { builtInVideoIds } from '@platform/shared/built-in-video-ids.js';
import { openFilms } from '@platform/shared/open-films.js';
import { InfrastructureService } from './infrastructure/infrastructure.service.js';
import { CommentAssistantService, questionFromComment } from './comment-assistant.service.js';
import { pagination } from './pagination.js';

const publicVideo = { status: 'PUBLISHED', deletedAt: null } as const;
const catalogIds = new Set([...Object.values(builtInVideoIds), ...openFilms.map(({ id }) => id)]);
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const newest = [{ createdAt: 'desc' }, { id: 'desc' }] satisfies Prisma.CommentOrderByWithRelationInput[];
const selection = {
  id: true, parentId: true, body: true, createdAt: true,
  assistantForId: true, assistantStatus: true,
  replyToId: true, replyTo: { select: { author: { select: { displayName: true } } } },
  author: { select: { id: true, displayName: true } },
  _count: { select: { targetedReplies: { where: { deletedAt: null } }, replies: { where: { deletedAt: null } } } },
} as const satisfies Prisma.CommentSelect;

type CommentRow = Prisma.CommentGetPayload<{ select: typeof selection }>;

function assistantState(status: string | null, createdAt: Date) {
  if (status === 'pending') return Date.now() - createdAt.getTime() > 90000 ? 'failed' as const : 'pending' as const;
  return status === 'answered' || status === 'failed' ? status : null;
}

function commentRecord(comment: CommentRow, tally: Map<string, { like: number; dislike: number }>, mine: Map<string, number>): VideoComment {
  const { createdAt, _count, replyTo, author, assistantStatus, ...rest } = comment;
  const counts = tally.get(comment.id);
  const reaction = mine.get(comment.id);
  return {
    ...rest,
    author: author ?? { id: 'yoho-assistant', displayName: 'yoho助手', isAssistant: true },
    assistantStatus: assistantState(assistantStatus, createdAt),
    replyToName: replyTo ? replyTo.author?.displayName ?? 'yoho助手' : null,
    createdAt: createdAt.toISOString(),
    replyCount: _count.replies,
    hasConversation: !!comment.parentId && (!!comment.replyToId || _count.targetedReplies > 0),
    likeCount: counts?.like ?? 0,
    dislikeCount: counts?.dislike ?? 0,
    reaction: reaction === 1 ? 'like' : reaction === -1 ? 'dislike' : null,
  };
}

function parentId(value: unknown) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !uuid.test(value)) {
    throw new BadRequestException('评论编号无效。');
  }
  return value;
}

@Injectable()
export class CommentService {
  constructor(private readonly infrastructure: InfrastructureService, private readonly assistant: CommentAssistantService) {}

  private async checkThread(db: Prisma.TransactionClient, id: string, parent: string | null) {
    const videoId = uuid.test(id) ? id.toLowerCase() : null;
    const threadKey = videoId ?? id;
    const exists = videoId
      ? await db.video.findFirst({ where: { id: videoId, ...publicVideo }, select: { id: true } })
      : catalogIds.has(id);
    if (!exists) throw new NotFoundException('视频未找到。');

    if (parent && !await db.comment.findFirst({
      where: { id: parent, threadKey, parentId: null, deletedAt: null }, select: { id: true },
    })) throw new NotFoundException('可回复的评论未找到。');
    return { threadKey, videoId };
  }

  private async reactions(tx: Prisma.TransactionClient, ids: string[], viewerId?: string) {
    if (!ids.length) return { tally: new Map<string, { like: number; dislike: number }>(), mine: new Map<string, number>() };
    const [groups, own] = await Promise.all([
      tx.commentReaction.groupBy({
        by: ['commentId', 'value'],
        where: { commentId: { in: ids } },
        _count: { _all: true },
      }),
      viewerId
        ? tx.commentReaction.findMany({ where: { commentId: { in: ids }, userId: viewerId }, select: { commentId: true, value: true } })
        : Promise.resolve([]),
    ]);
    const tally = new Map<string, { like: number; dislike: number }>();
    for (const group of groups) {
      const entry = tally.get(group.commentId) ?? { like: 0, dislike: 0 };
      if (group.value === 1) entry.like = group._count._all;
      else if (group.value === -1) entry.dislike = group._count._all;
      tally.set(group.commentId, entry);
    }
    return { tally, mine: new Map(own.map((row) => [row.commentId, row.value])) };
  }

  private async ordered(tx: Prisma.TransactionClient, thread: string, parent: string | null,
    sort: string | undefined, skip: number, take: number, conversation: string | null = null) {
    const where = { threadKey: thread, parentId: parent, deletedAt: null };
    if (!parent && sort === 'time') {
      return tx.comment.findMany({ where, select: selection, orderBy: newest, skip, take });
    }
    // Walk both directions from any selected child. UNION visits each node once.
    const ids = conversation ? await tx.$queryRaw<{ id: string }[]>`
      WITH RECURSIVE chain AS (
        SELECT id, "replyToId", "createdAt" FROM "Comment"
        WHERE id = ${conversation}::uuid AND "threadKey" = ${thread}
          AND "parentId" = ${parent}::uuid AND "deletedAt" IS NULL
        UNION
        SELECT c.id, c."replyToId", c."createdAt" FROM "Comment" c
        JOIN chain p ON c.id = p."replyToId" OR c."replyToId" = p.id
        WHERE c."threadKey" = ${thread} AND c."parentId" = ${parent}::uuid AND c."deletedAt" IS NULL
      ) SELECT id FROM chain ORDER BY "createdAt", id`
      : await tx.$queryRaw<{ id: string }[]>`
        SELECT c.id FROM "Comment" c
        LEFT JOIN "CommentReaction" r ON r."commentId" = c.id AND r.value = 1
        WHERE c."threadKey" = ${thread} AND c."deletedAt" IS NULL
          AND ${parent ? Prisma.sql`c."parentId" = ${parent}::uuid` : Prisma.sql`c."parentId" IS NULL`}
        GROUP BY c.id ORDER BY count(r."commentId") DESC,
          c."createdAt" ASC, c.id ASC
        LIMIT ${take} OFFSET ${skip}`;
    if (conversation && !ids.length) throw new NotFoundException('对话未找到。');
    const rows = await tx.comment.findMany({ where: { ...where, id: { in: ids.map(row => row.id) } }, select: selection });
    const byId = new Map(rows.map(row => [row.id, row]));
    return ids.map(row => byId.get(row.id)!);
  }

  async list(videoId: string, query: { sort?: string; conversation?: string; parentId?: string; page?: string; limit?: string }, viewerId?: string): Promise<VideoCommentPage> {
    const parent = parentId(query.parentId);
    const conversation = parentId(query.conversation);
    if (conversation && !parent) throw new BadRequestException('请指定对话所属的主评论。');
    const { page, pageSize, skip } = pagination(query.page, query.limit, 10);
    return this.infrastructure.database.$transaction(async (tx) => {
      const { threadKey } = await this.checkThread(tx, videoId, parent);
      const where = { threadKey, parentId: parent, deletedAt: null };
      const comments = await this.ordered(tx, threadKey, parent, query.sort, skip, pageSize, conversation);
      const total = conversation ? comments.length : await tx.comment.count({ where });
      const commentCount = parent ? total : await tx.comment.count({ where: {
        threadKey, deletedAt: null, OR: [{ parentId: null }, { parent: { deletedAt: null } }],
      } });
      const { tally, mine } = await this.reactions(tx, comments.map(({ id }) => id), viewerId);
      return { items: comments.map((comment) => commentRecord(comment, tally, mine)), page: conversation ? 1 : page, pageSize: conversation ? total : pageSize, total, commentCount };
    }, { isolationLevel: 'RepeatableRead' });
  }

  async preview(videoId: string, viewerId?: string, sort?: string): Promise<VideoCommentPage> {
    const pageSize = 3;
    return this.infrastructure.database.$transaction(async (tx) => {
      const { threadKey } = await this.checkThread(tx, videoId, null);
      const roots = await this.ordered(tx, threadKey, null, sort, 0, pageSize);
      const items: CommentRow[] = [];
      for (const root of roots) {
        items.push(root);
        if (root._count.replies && items.length < pageSize) {
          items.push(...await this.ordered(tx, threadKey, root.id, undefined, 0, pageSize - items.length));
        }
        if (items.length === pageSize) break;
      }
      const commentCount = await tx.comment.count({ where: { threadKey, deletedAt: null, OR: [{ parentId: null }, { parent: { deletedAt: null } }] } });
      const { tally, mine } = await this.reactions(tx, items.map(({ id }) => id), viewerId);
      return {
        items: items.map((comment) => commentRecord(comment, tally, mine)),
        page: 1, pageSize, total: commentCount, commentCount, preview: true,
      };
    }, { isolationLevel: 'RepeatableRead' });
  }

  async create(id: string, user: Account, input: Record<string, unknown>) {
    const body = typeof input.body === 'string' ? input.body.trim() : '';
    if (!body || body.length > 300 || body.includes('\0')) throw new BadRequestException('评论须为 1 到 300 个字符。');
    const targetId = parentId(input.parentId);
    const question = questionFromComment(body);
    const comment = await this.infrastructure.database.$transaction(async (tx) => {
      const { threadKey, videoId } = await this.checkThread(tx, id, null);
      // parentId groups replies under the root. replyToId identifies the addressed child.
      const target = targetId ? await tx.comment.findFirst({
        where: { id: targetId, threadKey, deletedAt: null,
          OR: [{ parentId: null }, { parent: { deletedAt: null, parentId: null } }] },
        select: { id: true, parentId: true, assistantForId: true },
      }) : null;
      if (targetId && !target) throw new NotFoundException('可回复的评论未找到。');
      return commentRecord(await tx.comment.create({
        data: { threadKey, videoId, parentId: target?.parentId ?? targetId,
          replyToId: target?.parentId ? target.id : null, authorId: user.id, body,
          assistantStatus: question || target?.assistantForId ? 'pending' : null }, select: selection,
      }), new Map(), new Map());
    });
    if (comment.assistantStatus === 'pending') void this.assistant.respond(comment.id, question ?? body);
    return comment;
  }

  async assistantStatus(videoId: string, id: string, authorId: string) {
    const item = await this.infrastructure.database.comment.findFirst({
      where: { id, threadKey: uuid.test(videoId) ? videoId.toLowerCase() : videoId, authorId, deletedAt: null },
      select: { assistantStatus: true, createdAt: true },
    });
    if (!item) throw new NotFoundException('评论未找到。');
    return { status: assistantState(item.assistantStatus, item.createdAt) };
  }

  private reactionValue(value: unknown): number {
    if (value === 'like') return 1;
    if (value === 'dislike') return -1;
    if (value === null || value === undefined || value === '') return 0;
    throw new BadRequestException('请选择点赞或不满意。');
  }

  async react(videoId: string, user: Account, commentId: string, input: unknown): Promise<VideoCommentReactionResult> {
    if (typeof commentId !== 'string' || !uuid.test(commentId)) throw new BadRequestException('评论编号无效。');
    const value = this.reactionValue(input);
    return this.infrastructure.database.$transaction(async (tx) => {
      const { threadKey } = await this.checkThread(tx, videoId, null);
      const comment = await tx.comment.findFirst({ where: { id: commentId, threadKey, deletedAt: null }, select: { id: true } });
      if (!comment) throw new NotFoundException('评论未找到。');
      const key = { userId: user.id, commentId };
      if (value === 0) await tx.commentReaction.deleteMany({ where: key });
      else if (value === 1) {
        await tx.commentReaction.upsert({
          where: { userId_commentId: key }, update: { value: 1 }, create: { ...key, value: 1 },
        });
      } else {
        await tx.commentReaction.upsert({
          where: { userId_commentId: key }, update: { value: -1 }, create: { ...key, value: -1 },
        });
      }
      const [likes, dislikes] = await Promise.all([
        tx.commentReaction.count({ where: { commentId, value: 1 } }),
        tx.commentReaction.count({ where: { commentId, value: -1 } }),
      ]);
      const reaction: VideoCommentReaction | null = value === 1 ? 'like' : value === -1 ? 'dislike' : null;
      return { likeCount: likes, dislikeCount: dislikes, reaction };
    });
  }
}
