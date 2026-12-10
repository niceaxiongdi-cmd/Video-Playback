import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@platform/database';
import type { ConnectionPage, PublicUser } from '@platform/shared';
import { InfrastructureService } from './infrastructure/infrastructure.service.js';
import { pagination } from './pagination.js';

export const chatUserSelection = { uid: true, displayName: true, avatar: { select: { id: true } } } as const;

export function chatUser({ uid, displayName, avatar }: Prisma.UserGetPayload<{ select: typeof chatUserSelection }>) {
  return { uid, displayName, avatarUrl: avatar ? `/api/auth/avatars/${avatar.id}` : null };
}

export function validUid(value: unknown) {
  const uid = typeof value === 'string' && /^\d{1,10}$/.test(value) ? Number(value) : value;
  if (typeof uid !== 'number' || !Number.isInteger(uid) || uid < 1 || uid > 2_147_483_647) {
    throw new BadRequestException('用户 UID 无效。');
  }
  return uid;
}

function selection(viewerId?: string) {
  return {
    ...chatUserSelection, bio: true,
    _count: { select: { following: true, followers: true } },
    followers: { where: { followerId: { in: viewerId ? [viewerId] : [] } }, select: { followerId: true } },
  } as const;
}

function publicUser(user: Prisma.UserGetPayload<{ select: ReturnType<typeof selection> }>): PublicUser {
  return { ...chatUser(user), bio: user.bio, followingCount: user._count.following,
    followerCount: user._count.followers, followed: user.followers.length > 0 };
}

@Injectable()
export class UsersService {
  constructor(private readonly infrastructure: InfrastructureService) {}
  private get db() { return this.infrastructure.database; }

  async search(query: { q?: string; page?: string; limit?: string }, viewerId?: string) {
    const q = typeof query.q === 'string' ? query.q.trim().slice(0, 80) : '';
    const { page, pageSize, skip } = pagination(query.page, query.limit);
    if (!q) return { items: [], page, pageSize, total: 0 };
    const uidText = /^(?:UID\s*)?([1-9]\d{0,9})$/i.exec(q)?.[1];
    const uid = uidText ? Number(uidText) : 0;
    const where: Prisma.UserWhereInput = { OR: [
      { displayName: { contains: q.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' } },
      ...(uid && uid <= 2_147_483_647 ? [{ uid }] : []),
    ] };
    const [rows, total] = await this.db.$transaction([
      this.db.user.findMany({ where, select: selection(viewerId), skip, take: pageSize,
        orderBy: [{ followers: { _count: 'desc' } }, { uid: 'asc' }] }),
      this.db.user.count({ where }),
    ]);
    return { items: rows.map(publicUser), page, pageSize, total };
  }

  async profile(uid: number, viewerId?: string) {
    const user = await this.db.user.findUnique({ where: { uid }, select: selection(viewerId) });
    if (!user) throw new NotFoundException('用户不存在。');
    return publicUser(user);
  }

  async connections(uid: number, kind: unknown, query: { page?: string; limit?: string }, viewerId?: string): Promise<ConnectionPage> {
    if (kind !== 'followers' && kind !== 'following') throw new BadRequestException('列表类型无效。');
    const { page, pageSize, skip } = pagination(query.page, query.limit, 24);
    return this.db.$transaction(async (tx) => {
      const owner = await tx.user.findUnique({ where: { uid }, select: { id: true, showFollowing: true, showFollowers: true } });
      if (!owner) throw new NotFoundException('用户不存在。');
      const isFollowers = kind === 'followers';
      if (owner.id !== viewerId && !(isFollowers ? owner.showFollowers : owner.showFollowing)) {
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

  async follow(uid: number, followerId: string, following: unknown) {
    if (typeof following !== 'boolean') throw new BadRequestException('关注操作无效。');
    const target = await this.db.user.findUnique({ where: { uid }, select: { id: true } });
    if (!target) throw new NotFoundException('用户不存在。');
    if (target.id === followerId) throw new BadRequestException('无法关注自己。');
    const data = { followerId, targetId: target.id };
    if (following) await this.db.follow.createMany({ data, skipDuplicates: true });
    else await this.db.follow.deleteMany({ where: data });
    return this.profile(uid, followerId);
  }
}
