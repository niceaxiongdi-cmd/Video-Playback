import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@platform/database';
import type { CinemaFriend, Conversation, DirectMessage, VideoReviewNotice } from '@platform/shared';
import { InfrastructureService } from './infrastructure/infrastructure.service.js';
import { pagination } from './pagination.js';
import { chatUser, chatUserSelection, validUid } from './users.service.js';

const select = { id: true, body: true, cinemaPath: true, createdAt: true, sender: { select: chatUserSelection }, recipient: { select: chatUserSelection } } as const;
const newest = [{ createdAt: 'desc' }, { id: 'desc' }] satisfies Prisma.DirectMessageOrderByWithRelationInput[];
const cinemaInvitationCooldownMs = 15_000;

function invitationWait(last: Date | undefined, now: Date) {
  return last ? Math.max(0, last.getTime() + cinemaInvitationCooldownMs - now.getTime()) : 0;
}

function message(row: Prisma.DirectMessageGetPayload<{ select: typeof select }>): DirectMessage {
  return { id: row.id, body: row.body, cinemaPath: row.cinemaPath ?? undefined, createdAt: row.createdAt.toISOString(), sender: chatUser(row.sender), recipient: chatUser(row.recipient) };
}

function mutualFriends(userId: string): Prisma.UserWhereInput {
  return { status: 'ACTIVE', id: { not: userId }, followers: { some: { followerId: userId } }, following: { some: { targetId: userId } } };
}

@Injectable()
export class MessagesService {
  constructor(private readonly infrastructure: InfrastructureService) {}
  private get db() { return this.infrastructure.database; }

  async reviewNotices(userId: string, requestedPage?: string) {
    const { page, pageSize, skip } = pagination(requestedPage, undefined, 20);
    const rows = await this.db.videoReviewNotice.findMany({
      where: { userId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip, take: pageSize + 1,
      select: { id: true, videoId: true, title: true, approved: true, createdAt: true, readAt: true },
    });
    const items: VideoReviewNotice[] = rows.slice(0, pageSize).map(({ createdAt, readAt, ...notice }) => ({
      ...notice, createdAt: createdAt.toISOString(), readAt: readAt?.toISOString() ?? null,
    }));
    return { items, page, hasMore: rows.length > pageSize };
  }

  async unreadReviewNotices(userId: string) {
    return { count: await this.db.videoReviewNotice.count({ where: { userId, readAt: null } }) };
  }

  async unread(userId: string) {
    const [direct, reviews] = await this.db.$transaction([
      this.db.directMessage.count({ where: { recipientId: userId, readAt: null } }),
      this.db.videoReviewNotice.count({ where: { userId, readAt: null } }),
    ], { isolationLevel: 'RepeatableRead' });
    return { direct, reviews };
  }

  async readReviewNotices(userId: string, id?: string) {
    const { count } = await this.db.videoReviewNotice.updateMany({
      where: { id, userId, readAt: null }, data: { readAt: new Date() },
    });
    return count > 0;
  }

  async recent(userId: string) {
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const keys = await this.db.$queryRaw<{ id: string }[]>`
      SELECT id FROM (
        SELECT DISTINCT ON ("senderId") id, "createdAt"
        FROM "DirectMessage" WHERE "recipientId" = ${userId}::uuid AND "createdAt" >= ${since}
        ORDER BY "senderId", "createdAt" DESC, id DESC
      ) AS latest ORDER BY "createdAt" DESC, id DESC LIMIT 30
    `;
    const rows = await this.db.directMessage.findMany({
      where: { id: { in: keys.map(({ id }) => id) } }, select, orderBy: newest,
    });
    return rows.map(message);
  }

  async readConversation(userId: string, peerUid: bigint, lastMessageId: string) {
    const latest = await this.db.directMessage.findFirst({
      where: { id: lastMessageId, recipientId: userId, sender: { uid: peerUid } },
      select: { senderId: true, createdAt: true },
    });
    if (!latest) return false;
    const { count } = await this.db.directMessage.updateMany({
      where: {
        recipientId: userId, senderId: latest.senderId, readAt: null,
        OR: [
          { createdAt: { lt: latest.createdAt } },
          { createdAt: latest.createdAt, id: { lte: lastMessageId } },
        ],
      },
      data: { readAt: new Date() },
    });
    return count > 0;
  }

  async conversations(userId: string, viewerUid: string, requestedPage?: string) {
    const { page, pageSize, skip } = pagination(requestedPage, undefined, 24);
    const keys = await this.db.$queryRaw<{ id: string }[]>`
      SELECT latest.id FROM (
        SELECT DISTINCT ON (peer) id, "createdAt" FROM (
          SELECT id, "createdAt", "recipientId" AS peer FROM "DirectMessage" WHERE "senderId" = ${userId}::uuid
          UNION ALL
          SELECT id, "createdAt", "senderId" AS peer FROM "DirectMessage" WHERE "recipientId" = ${userId}::uuid
        ) AS sent_received ORDER BY peer, "createdAt" DESC, id DESC
      ) AS latest ORDER BY latest."createdAt" DESC, latest.id DESC LIMIT ${pageSize + 1} OFFSET ${skip}
    `;
    const rows = await this.db.directMessage.findMany({ where: { id: { in: keys.slice(0, pageSize).map((row) => row.id) } }, select, orderBy: newest });
    const items: Conversation[] = rows.map((row) => {
      const latest = message(row);
      return { latest, peer: latest.sender.uid === viewerUid ? latest.recipient : latest.sender };
    });
    return { items, page, hasMore: keys.length > pageSize };
  }

  async history(userId: string, uid: bigint, requestedPage?: string) {
    const { page, pageSize, skip } = pagination(requestedPage, undefined, 40);
    const peer = await this.db.user.findUnique({ where: { uid }, select: { id: true, ...chatUserSelection } });
    if (!peer) throw new NotFoundException('用户不存在。');
    const rows = await this.db.directMessage.findMany({ where: { OR: [
      { senderId: userId, recipientId: peer.id }, { senderId: peer.id, recipientId: userId },
    ] }, select, orderBy: newest, skip, take: pageSize + 1 });
    return { peer: chatUser(peer), items: rows.slice(0, pageSize).reverse().map(message), page, hasMore: rows.length > pageSize };
  }

  async send(senderId: string, target: unknown, content: unknown) {
    const uid = validUid(target);
    const body = typeof content === 'string' ? content.trim() : '';
    if (!body || body.length > 2000 || body.includes('\0')) throw new BadRequestException('消息须为 1 到 2000 个字符。');
    const recipient = await this.db.user.findUnique({ where: { uid }, select: { id: true, status: true } });
    if (!recipient || recipient.status !== 'ACTIVE') throw new NotFoundException('该用户当前无法接收私信。');
    if (recipient.id === senderId) throw new BadRequestException('无法给自己发送消息。');
    const result = await this.db.directMessage.create({ data: { senderId, recipientId: recipient.id, body }, select });
    return { message: message(result), recipientId: recipient.id };
  }

  async cinemaFriends(userId: string, cinemaPath: string): Promise<CinemaFriend[]> {
    const friends = await this.db.user.findMany({
      where: mutualFriends(userId),
      orderBy: [{ displayName: 'asc' }, { uid: 'asc' }],
      select: { ...chatUserSelection, receivedMessages: { where: { senderId: userId, cinemaPath },
        orderBy: newest, select: { createdAt: true }, take: 1 } },
    });
    const now = new Date();
    return friends.map(({ receivedMessages, ...friend }) => ({ ...chatUser(friend), retryAfterMs: invitationWait(receivedMessages[0]?.createdAt, now) }));
  }

  async inviteToCinema(senderId: string, target: unknown, cinemaPath: string) {
    const uid = validUid(target);
    return this.db.$transaction(async (tx) => {
      const recipient = await tx.user.findFirst({ where: { ...mutualFriends(senderId), uid }, select: { id: true } });
      if (!recipient) throw new NotFoundException('只能邀请互相关注的好友。');
      const scope = `${senderId}:${recipient.id}:${cinemaPath}`;
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${scope}, 0))`;
      const where = { senderId, recipientId: recipient.id, cinemaPath };
      const last = await tx.directMessage.findFirst({ where, orderBy: newest, select: { createdAt: true } });
      const [{ nowMs }] = await tx.$queryRaw<{ nowMs: bigint }[]>`
        SELECT floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint AS "nowMs"`;
      const now = new Date(Number(nowMs));
      const retryAfterMs = invitationWait(last?.createdAt, now);
      if (retryAfterMs > 0) return { retryAfterMs };
      const sent = await tx.directMessage.create({ data: { ...where, body: '邀请你一起观看视频', createdAt: now }, select });
      return { message: message(sent), recipientId: recipient.id, retryAfterMs: cinemaInvitationCooldownMs };
    }, { isolationLevel: 'ReadCommitted' });
  }
}
