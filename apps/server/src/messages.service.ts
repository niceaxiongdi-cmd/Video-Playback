import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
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
    const rows = await this.db.directMessage.findMany({
      where: { id: { in: keys.slice(0, pageSize).map((row) => row.id) } },
      select: { ...select, senderId: true, recipientId: true }, orderBy: newest,
    });
    const peerId = (row: typeof rows[number]) => row.senderId === userId ? row.recipientId : row.senderId;
    const counts = await this.db.directMessage.groupBy({
      by: ['senderId'],
      where: {
        recipientId: userId, readAt: null,
        senderId: { in: rows.map(peerId) },
      },
      _count: { _all: true },
    });
    const unread = new Map(counts.map((row) => [row.senderId, row._count._all]));
    const items: Conversation[] = rows.map((row) => {
      const latest = message(row);
      const peer = latest.sender.uid === viewerUid ? latest.recipient : latest.sender;
      return { latest, peer, unread: unread.get(peerId(row)) ?? 0 };
    });
    return { items, page, hasMore: keys.length > pageSize };
  }

  // Android records mono 16-bit PCM at 16 kHz with a 44-byte WAV header.
  private readonly durations = new Map<string, number>();

  private withDuration(item: DirectMessage, size: number): DirectMessage {
    const seconds = Math.max(1, Math.round((size - 44) / 32000));
    if (this.durations.size >= 2048) this.durations.delete(this.durations.keys().next().value!);
    this.durations.set(item.id, seconds);
    return { ...item, voiceSeconds: seconds };
  }

  private async voiceDuration(item: DirectMessage): Promise<DirectMessage> {
    if (item.body !== '[语音]') return item;
    const cached = this.durations.get(item.id);
    if (cached) return { ...item, voiceSeconds: cached };
    try {
      const { storage, sourceBucket } = this.infrastructure;
      const info = await storage.statObject(sourceBucket, 'messages/' + item.id);
      return this.withDuration(item, info.size);
    } catch {
      // A missing recording must not block the rest of the conversation.
      return item;
    }
  }

  async history(userId: string, uid: bigint, requestedPage?: string) {
    const { page, pageSize, skip } = pagination(requestedPage, undefined, 40);
    const peer = await this.db.user.findUnique({ where: { uid }, select: { id: true, ...chatUserSelection } });
    if (!peer) throw new NotFoundException('用户不存在。');
    const rows = await this.db.directMessage.findMany({ where: { OR: [
      { senderId: userId, recipientId: peer.id }, { senderId: peer.id, recipientId: userId },
    ] }, select, orderBy: newest, skip, take: pageSize + 1 });
    return { peer: chatUser(peer), items: await Promise.all(rows.slice(0, pageSize).reverse().map(row => this.voiceDuration(message(row)))), page, hasMore: rows.length > pageSize };
  }

  async attachment(userId: string, id: string) {
    const allowed = await this.db.directMessage.findFirst({
      where: { id, OR: [{ senderId: userId }, { recipientId: userId }] }, select: { body: true },
    });
    if (!allowed || !/^\[(图片|视频|语音)\]$/.test(allowed.body)) throw new NotFoundException('附件不存在。');
    const file = await this.infrastructure.storage.getObject(this.infrastructure.sourceBucket, 'messages/' + id);
    return { file, voice: allowed.body === '[语音]' };
  }

  async upload(senderId: string, target: string, kind: string, request: IncomingMessage) {
    const body = kind === 'image' ? '[图片]' : kind === 'video' ? '[视频]' : kind === 'voice' ? '[语音]' : '';
    const length = Number(request.headers['content-length']);
    const limit = kind === 'video' ? 100 : kind === 'voice' ? 2 : 10;
    if (!body || request.headers['content-type'] !== 'application/octet-stream' ||
        !Number.isSafeInteger(length) || length < 12 || length > limit * 1024 * 1024) {
      throw new BadRequestException('附件类型或大小不符合要求。');
    }
    const recipient = await this.recipient(senderId, validUid(target));
    // Read only the signature before streaming the rest of the request to storage.
    const iterator = request.iterator({ destroyOnReturn: false });
    let head = Buffer.alloc(0);
    while (head.length < 44) {
      const chunk = await iterator.next();
      if (chunk.done) break;
      head = Buffer.concat([head, chunk.value]);
    }
    const signature = head.toString('hex', 0, 8);
    const at = (start: number) => head.toString('latin1', start, start + 4);
    const image = signature.startsWith('ffd8ff') || signature === '89504e470d0a1a0a' ||
      (at(0) === 'RIFF' && at(8) === 'WEBP');
    const video = at(4) === 'ftyp' || signature.startsWith('1a45dfa3');
    const voice = head.length >= 44 && at(0) === 'RIFF' && at(8) === 'WAVE' && at(36) === 'data' &&
      head.readUInt16LE(20) === 1 && head.readUInt16LE(22) === 1 && head.readUInt32LE(24) === 16000 &&
      head.readUInt16LE(34) === 16 && head.readUInt32LE(40) === length - 44;
    if (!(kind === 'image' ? image : kind === 'video' ? video : voice)) {
      await iterator.return?.();
      throw new BadRequestException('无法识别附件格式。');
    }
    const stream = Readable.from((async function* () {
      yield head;
      for await (const chunk of iterator) yield chunk;
    })(), { objectMode: false });
    const id = randomUUID();
    const { storage, sourceBucket } = this.infrastructure;
    const key = 'messages/' + id;
    await storage.putObject(sourceBucket, key, stream, length, { 'Content-Type': 'application/octet-stream' });
    try {
      const row = await this.db.directMessage.create({ data: { id, senderId, recipientId: recipient.id, body }, select });
      const item = message(row);
      return { message: kind === 'voice' ? this.withDuration(item, length) : item, recipientId: recipient.id };
    } catch (error) {
      await storage.removeObject(sourceBucket, key).catch(() => undefined);
      throw error;
    }
  }

  private async recipient(senderId: string, uid: bigint) {
    const recipient = await this.db.user.findUnique({ where: { uid }, select: { id: true, status: true } });
    if (!recipient || recipient.status !== 'ACTIVE') throw new NotFoundException('该用户当前无法接收私信。');
    if (recipient.id === senderId) throw new BadRequestException('无法给自己发送消息。');
    return recipient;
  }

  async send(senderId: string, target: unknown, content: unknown) {
    const uid = validUid(target);
    const body = typeof content === 'string' ? content.trim() : '';
    if (!body || body.length > 2000 || body.includes('\0')) throw new BadRequestException('消息须为 1 到 2000 个字符。');
    if (/^\[(图片|视频|语音)\]$/.test(body)) throw new BadRequestException('请通过附件入口发送。');
    const recipient = await this.recipient(senderId, uid);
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
