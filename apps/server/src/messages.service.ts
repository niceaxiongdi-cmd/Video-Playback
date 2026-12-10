import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@platform/database';
import type { Conversation, DirectMessage } from '@platform/shared';
import { InfrastructureService } from './infrastructure/infrastructure.service.js';
import { pagination } from './pagination.js';
import { chatUser, chatUserSelection, validUid } from './users.service.js';

const select = { id: true, body: true, createdAt: true, sender: { select: chatUserSelection }, recipient: { select: chatUserSelection } } as const;
const newest = [{ createdAt: 'desc' }, { id: 'desc' }] satisfies Prisma.DirectMessageOrderByWithRelationInput[];

function message(row: Prisma.DirectMessageGetPayload<{ select: typeof select }>): DirectMessage {
  return { id: row.id, body: row.body, createdAt: row.createdAt.toISOString(), sender: chatUser(row.sender), recipient: chatUser(row.recipient) };
}

@Injectable()
export class MessagesService {
  constructor(private readonly infrastructure: InfrastructureService) {}
  private get db() { return this.infrastructure.database; }

  async recent(userId: string) {
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const rows = await this.db.directMessage.findMany({ where: {
      OR: [{ recipientId: userId }, { senderId: userId }], createdAt: { gte: since },
    }, select, orderBy: newest, take: 30 });
    return rows.map(message);
  }

  async conversations(userId: string, viewerUid: number, requestedPage?: string) {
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

  async history(userId: string, uid: number, requestedPage?: string) {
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
    const recipient = await this.db.user.findUnique({ where: { uid }, select: { id: true } });
    if (!recipient) throw new NotFoundException('收件人不存在。');
    if (recipient.id === senderId) throw new BadRequestException('无法给自己发送消息。');
    const result = await this.db.directMessage.create({ data: { senderId, recipientId: recipient.id, body }, select });
    return { message: message(result), recipientId: recipient.id };
  }
}
