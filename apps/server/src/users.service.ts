import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@platform/database';
import type { ConnectionPage, PublicUser } from '@platform/shared';
import { formatUid, parseUid } from '@platform/shared/user-uid.js';
import { InfrastructureService } from './infrastructure/infrastructure.service.js';
import { pagination } from './pagination.js';
import { latestPublishedByUploader } from './video.service.js';

export const chatUserSelection = { uid: true, displayName: true, status: true, avatar: { select: { id: true } } } as const;

export function chatUser({ uid, displayName, status, avatar }: Prisma.UserGetPayload<{ select: typeof chatUserSelection }>) {
  return { uid: formatUid(uid), displayName, avatarUrl: avatar && status === 'ACTIVE' ? `/api/auth/avatars/${avatar.id}` : null };
}

export function validUid(value: unknown) {
  const uid = parseUid(value);
  if (uid === null) throw new BadRequestException('用户 UID 无效。');
  return uid;
}

export function mutualFriends(userId: string): Prisma.UserWhereInput {
  return { status: 'ACTIVE', id: { not: userId }, followers: { some: { followerId: userId } }, following: { some: { targetId: userId } } };
}

function selection(viewerId?: string) {
  return {
    ...chatUserSelection, bio: true,
    _count: { select: { following: true, followers: true } },
    followers: { where: { followerId: { in: viewerId ? [viewerId] : [] } }, select: { followerId: true } },
  } as const;
}

function publicUser(user: Prisma.UserGetPayload<{ select: ReturnType<typeof selection> }>): PublicUser {
  return { ...chatUser(user), status: user.status, bio: user.status === 'ACTIVE' ? user.bio : '', followingCount: user._count.following,
    followerCount: user._count.followers, followed: user.status === 'ACTIVE' && user.followers.length > 0 };
}

@Injectable()
export class UsersService {
  constructor(private readonly infrastructure: InfrastructureService) {}
  private get db() { return this.infrastructure.database; }

  async mentions(viewerId: string, query: { q?: string; page?: string }) {
    const q = typeof query.q === 'string' ? query.q.trim().slice(0, 80) : '';
    const { page, pageSize, skip } = pagination(query.page, undefined, 30);
    const uid = parseUid(q.replace(/^uid\s*/i, ''));
    const where: Prisma.UserWhereInput = q ? {
      status: 'ACTIVE', id: { not: viewerId }, followers: { some: { followerId: viewerId } },
      OR: [
        { displayName: { contains: q.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' } },
        ...(uid ? [{ uid }] : []),
      ],
    } : mutualFriends(viewerId);
    const users = await this.db.user.findMany({
      where, select: chatUserSelection, orderBy: [{ displayName: 'asc' }, { uid: 'asc' }],
      skip, take: pageSize + 1,
    });
    return { items: users.slice(0, pageSize).map(chatUser), page, hasMore: users.length > pageSize };
  }

  async search(query: { q?: string; page?: string; limit?: string; match?: string }, viewerId?: string) {
    const q = typeof query.q === 'string' ? query.q.trim().slice(0, 80) : '';
    const { page, pageSize, skip } = pagination(query.page, query.limit);
    if (!q) return { items: [], page, pageSize, total: 0 };
    const uidText = /^(?:UID\s*)?(\d{1,19})$/i.exec(q)?.[1];
    const uid = parseUid(uidText) ?? BigInt(0);
    const matches: Prisma.Sql[] = [];
    if (query.match !== 'uid') matches.push(Prisma.sql`u."displayName" ILIKE ${`%${q.replace(/[\\%_]/g, '\\$&')}%`}`);
    if (query.match !== 'name' && uidText) matches.push(Prisma.sql`
      lpad(u.uid::text, greatest(9, length(u.uid::text)), '0') LIKE ${`%${uidText}%`}`);
    if (!matches.length) return { items: [], page, pageSize, total: 0 };
    const where = Prisma.sql`(${Prisma.join(matches, ' OR ')}) ${viewerId ? Prisma.sql`AND u.id <> ${viewerId}::uuid` : Prisma.empty}`;
    return this.db.$transaction(async (tx) => {
      const keys = await tx.$queryRaw<{ id: string }[]>`
        SELECT u.id FROM "User" u WHERE ${where}
        ORDER BY (u.uid = ${query.match === 'name' ? BigInt(0) : uid}) DESC,
          (SELECT count(*) FROM "Follow" WHERE "targetId" = u.id) DESC, u.uid ASC
        LIMIT ${pageSize} OFFSET ${skip}`;
      const [{ total }] = await tx.$queryRaw<{ total: bigint }[]>`SELECT count(*) AS total FROM "User" u WHERE ${where}`;
      const rows = await tx.user.findMany({ where: { id: { in: keys.map(({ id }) => id) } }, select: { id: true, ...selection(viewerId) } });
      const users = new Map(rows.map((user) => [user.id, publicUser(user)]));
      return { items: keys.flatMap(({ id }) => users.get(id) ?? []), page, pageSize, total: Number(total) };
    }, { isolationLevel: 'RepeatableRead' });
  }

  async exactNickname(query: unknown, viewerId?: string) {
    const name = typeof query === 'string' ? query.trim() : '';
    if (!name || name.length > 80 || name.includes('\0')) return null;
    return this.db.$transaction(async (tx) => {
      const [match] = await tx.$queryRaw<{ id: string }[]>`
        SELECT u.id FROM "User" u
        WHERE lower(u."displayName") = lower(${name})
          ${viewerId ? Prisma.sql`AND u.id <> ${viewerId}::uuid` : Prisma.empty}
        ORDER BY (SELECT count(*) FROM "Follow" WHERE "targetId" = u.id) DESC, u.uid ASC
        LIMIT 1`;
      if (!match) return null;
      const user = await tx.user.findUniqueOrThrow({ where: { id: match.id }, select: selection(viewerId) });
      return { user: publicUser(user), videos: await latestPublishedByUploader(tx, match.id) };
    }, { isolationLevel: 'RepeatableRead' });
  }

  async profile(uid: bigint, viewerId?: string) {
    const user = await this.db.user.findUnique({ where: { uid }, select: selection(viewerId) });
    if (!user) throw new NotFoundException('用户不存在。');
    return publicUser(user);
  }

  async connections(uid: bigint, kind: unknown, query: { page?: string; limit?: string }, viewerId?: string): Promise<ConnectionPage> {
    if (kind !== 'followers' && kind !== 'following') throw new BadRequestException('列表类型无效。');
    const { page, pageSize, skip } = pagination(query.page, query.limit, 24);
    return this.db.$transaction(async (tx) => {
      const owner = await tx.user.findUnique({ where: { uid }, select: { id: true, status: true, showFollowing: true, showFollowers: true } });
      if (!owner) throw new NotFoundException('用户不存在。');
      const isFollowers = kind === 'followers';
      if (owner.status !== 'ACTIVE' || (owner.id !== viewerId && !(isFollowers ? owner.showFollowers : owner.showFollowing))) {
        return { items: [], page, pageSize, total: 0, hidden: true };
      }
      const where = isFollowers ? { targetId: owner.id } : { followerId: owner.id };
      const [edges, total] = await Promise.all([
        tx.follow.findMany({ where, skip, take: pageSize, orderBy: [{ createdAt: 'desc' }, { followerId: 'asc' }, { targetId: 'asc' }],
          select: { follower: { select: selection(viewerId) }, target: { select: selection(viewerId) } } }),
        tx.follow.count({ where }),
      ]);
      return { items: edges.map((edge) => publicUser(isFollowers ? edge.follower : edge.target)), page, pageSize, total, hidden: false };
    }, { isolationLevel: 'RepeatableRead' });
  }

  async follow(uid: bigint, followerId: string, following: unknown) {
    if (typeof following !== 'boolean') throw new BadRequestException('关注操作无效。');
    const target = await this.db.user.findUnique({ where: { uid }, select: { id: true, status: true } });
    if (!target) throw new NotFoundException('用户不存在。');
    if (following && target.status !== 'ACTIVE') throw new ConflictException('该用户当前无法关注。');
    if (target.id === followerId) throw new BadRequestException('无法关注自己。');
    const data = { followerId, targetId: target.id };
    if (following) await this.db.follow.createMany({ data, skipDuplicates: true });
    else await this.db.follow.deleteMany({ where: data });
    return this.profile(uid, followerId);
  }

  async moderate(uid: bigint, adminId: string, banned: unknown) {
    if (typeof banned !== 'boolean') throw new BadRequestException('请选择有效的账号状态。');
    await this.db.$transaction(async (tx) => {
      const target = await tx.user.findUnique({ where: { uid }, select: { id: true, status: true, role: { select: { key: true } } } });
      if (!target) throw new NotFoundException('用户不存在。');
      if (target.id === adminId || target.status === 'CLOSED' || target.role.key === 'super_admin') {
        throw new ConflictException('无法更改该账号的封禁状态。');
      }
      const updated = await tx.user.updateMany({
        where: { id: target.id, status: { not: 'CLOSED' }, role: { key: { not: 'super_admin' } } },
        data: { status: banned ? 'BANNED' : 'ACTIVE' },
      });
      if (!updated.count) throw new ConflictException('账号状态已变化，请重新查询。');
      if (banned) await tx.session.deleteMany({ where: { userId: target.id } });
    });
    return this.profile(uid, adminId);
  }
}
