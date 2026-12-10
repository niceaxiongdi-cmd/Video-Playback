import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@platform/database';
import type { Account, VideoCommentPage, VideoComment } from '@platform/shared';
import { InfrastructureService } from './infrastructure/infrastructure.service.js';
import { pagination } from './pagination.js';

const publicVideo = { status: 'PUBLISHED', deletedAt: null } as const;
const newest = [{ createdAt: 'desc' }, { id: 'desc' }] satisfies Prisma.CommentOrderByWithRelationInput[];
const selection = {
  id: true, parentId: true, body: true, createdAt: true,
  author: { select: { id: true, displayName: true } },
  _count: { select: { replies: { where: { deletedAt: null } } } },
} as const satisfies Prisma.CommentSelect;

function commentRecord(comment: Prisma.CommentGetPayload<{ select: typeof selection }>): VideoComment {
  const { createdAt, _count, ...rest } = comment;
  return { ...rest, createdAt: createdAt.toISOString(), replyCount: _count.replies };
}

function parentId(value: unknown) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value)) {
    throw new BadRequestException('评论编号无效。');
  }
  return value;
}

@Injectable()
export class CommentService {
  constructor(private readonly infrastructure: InfrastructureService) {}

  private async checkThread(db: Prisma.TransactionClient, videoId: string, parent: string | null) {
    if (!await db.video.findFirst({ where: { id: videoId, ...publicVideo }, select: { id: true } })) {
      throw new NotFoundException('视频未找到。');
    }
    if (parent && !await db.comment.findFirst({
      where: { id: parent, videoId, parentId: null, deletedAt: null }, select: { id: true },
    })) throw new NotFoundException('可回复的评论未找到。');
  }

  async list(videoId: string, query: { parentId?: string; page?: string; limit?: string }): Promise<VideoCommentPage> {
    const parent = parentId(query.parentId);
    const { page, pageSize, skip } = pagination(query.page, query.limit, 10);
    const where = { videoId, parentId: parent, deletedAt: null };
    return this.infrastructure.database.$transaction(async (tx) => {
      await this.checkThread(tx, videoId, parent);
      const total = await tx.comment.count({ where });
      const comments = await tx.comment.findMany({ where, select: selection,
        orderBy: newest, skip, take: pageSize,
      });
      const commentCount = parent ? total : await tx.comment.count({ where: {
        videoId, deletedAt: null, OR: [{ parentId: null }, { parent: { deletedAt: null } }],
      } });
      return { items: comments.map(commentRecord), page, pageSize, total, commentCount };
    }, { isolationLevel: 'RepeatableRead' });
  }

  async preview(videoId: string): Promise<VideoCommentPage> {
    const pageSize = 3;
    return this.infrastructure.database.$transaction(async (tx) => {
      await this.checkThread(tx, videoId, null);
      const roots = await tx.comment.findMany({ where: { videoId, parentId: null, deletedAt: null }, orderBy: newest, take: pageSize,
        select: { ...selection, replies: { where: { deletedAt: null }, select: selection, orderBy: newest, take: pageSize - 1 } } });
      const commentCount = await tx.comment.count({ where: { videoId, deletedAt: null, OR: [{ parentId: null }, { parent: { deletedAt: null } }] } });
      const items = roots.flatMap(({ replies, ...root }) => [root, ...replies]).slice(0, pageSize).map(commentRecord);
      return { items, page: 1, pageSize, total: commentCount, commentCount, preview: true };
    }, { isolationLevel: 'RepeatableRead' });
  }

  async create(videoId: string, user: Account, input: Record<string, unknown>) {
    const body = typeof input.body === 'string' ? input.body.trim() : '';
    if (!body || body.length > 300 || body.includes('\0')) throw new BadRequestException('评论须为 1 到 300 个字符。');
    const parent = parentId(input.parentId);
    return this.infrastructure.database.$transaction(async (tx) => {
      await this.checkThread(tx, videoId, parent);
      return commentRecord(await tx.comment.create({
        data: { videoId, parentId: parent, authorId: user.id, body }, select: selection,
      }));
    });
  }
}
