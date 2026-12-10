import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { Prisma } from '@platform/database';
import type { Account, AuthChannel } from '@platform/shared';
import { isAdministrator } from '@platform/shared/account-role.js';
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { promisify } from 'node:util';
import { AuthCodeService } from './auth-code.service.js';
import { authContact, type AuthContact } from './auth-contact.js';
import {
  developmentAccountBlocked, developmentAccountEnabled, developmentAccountId, developmentAccountPhone,
  ensureDevelopmentAccount, isDevelopmentCredentials, isDevelopmentPassword, matchesDevelopmentAdminPassword,
} from './development-account.js';
import { InfrastructureService } from './infrastructure/infrastructure.service.js';
import { hashRefreshToken, readAccess, refreshHash, sessionSeconds, setSessionCookies, signingKey } from './session-token.js';
import { formatUid } from '@platform/shared/user-uid.js';

const derivePassword = promisify(scrypt) as (password: string, salt: string, length: number) => Promise<Buffer>;
const accountSelection = {
  id: true, uid: true, status: true, email: true, phone: true, displayName: true, bio: true, showFollowing: true, showFollowers: true,
  avatar: { select: { id: true } }, role: { select: { key: true } }, _count: { select: { following: true, followers: true } },
} as const;
const databaseUnavailableCodes = new Set(['P1000', 'P1001', 'P1002', 'P1003', 'P1008', 'P1010', 'P1017', 'P2024']);

function databaseErrorCode(error: unknown) {
  if (!error || typeof error !== 'object') return undefined;
  if ('code' in error && typeof error.code === 'string') return error.code;
  if ('errorCode' in error && typeof error.errorCode === 'string') return error.errorCode;
  return undefined;
}

async function accountQuery<T>(query: Promise<T>): Promise<T> {
  try {
    return await query;
  } catch (error) {
    const code = databaseErrorCode(error);
    if (code && databaseUnavailableCodes.has(code)) {
      throw new ServiceUnavailableException('账户数据库 PostgreSQL 暂时不可用，请检查数据库服务和连接配置。');
    }
    if (code === 'P2021' || code === 'P2022') {
      throw new ServiceUnavailableException('账户数据库结构尚未就绪，请检查数据库迁移。');
    }
    throw error;
  }
}

function account({ uid, status: _status, avatar, role, _count, passwordHash: _passwordHash, ...user }:
  Prisma.UserGetPayload<{ select: typeof accountSelection }> & { passwordHash?: string }): Account {
  return { ...user, uid: formatUid(uid), avatarUrl: avatar ? `/api/auth/avatars/${avatar.id}` : null, role: role.key,
    followingCount: _count.following, followerCount: _count.followers };
}

function contactWhere(contact: AuthContact) {
  return contact.channel === 'phone' ? { phone: contact.value } : { email: contact.value };
}

function displayNameFrom(value: unknown) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name.length || name.length > 40 || name.includes('\0')) throw new BadRequestException('请输入 1 到 40 个字符的昵称。');
  return name;
}

function bioFrom(value: unknown) {
  if (typeof value !== 'string' || value.length > 160 || value.includes('\0')) throw new BadRequestException('个性签名最多 160 个字符。');
  return value.trim();
}

function avatarFrom(value: unknown) {
  const maxBytes = 64 * 1024;
  if (typeof value !== 'string' || value.length > Math.ceil(maxBytes / 3) * 4 || !/^[a-z\d+/]+={0,2}$/i.test(value)) {
    throw new BadRequestException('请上传压缩后不超过 64 KB 的 JPEG 头像。');
  }
  const image = Buffer.from(value, 'base64');
  if (image.length < 8 || image.length > maxBytes || image.toString('base64') !== value ||
      image.readUIntBE(0, 3) !== 0xffd8ff || image.readUInt16BE(image.length - 2) !== 0xffd9) {
    throw new BadRequestException('头像文件无效，请重新选择图片。');
  }
  return { id: randomUUID(), image: Uint8Array.from(image) };
}

function passwordFrom(value: unknown) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 128) throw new BadRequestException('密码须为 8 到 128 个字符。');
  return value;
}

async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  const hash = await derivePassword(password, salt, 64);
  return `${salt}:${hash.toString('hex')}`;
}

export function requireAppRequest(request: IncomingMessage) {
  if (request.headers['x-frame-request'] !== '1') throw new ForbiddenException('请从 SoraPlay 页面提交此操作。');
}

@Injectable()
export class AuthService {
  constructor(private readonly infrastructure: InfrastructureService, private readonly codes: AuthCodeService) {}

  private get db() { return this.infrastructure.database; }

  async checkReadiness() {
    signingKey();
    await Promise.all([
      accountQuery(this.db.user.findFirst({ select: { uid: true, status: true, showFollowing: true, showFollowers: true, passwordHash: true } })),
      accountQuery(this.db.session.findFirst({ select: { userId: true, tokenHash: true, expiresAt: true } })),
      this.infrastructure.redis.ping().catch(() => {
        throw new ServiceUnavailableException('账户服务暂时无法连接 Redis。');
      }),
    ]);
  }

  async sendCode(request: IncomingMessage, body: Record<string, unknown>) {
    const contact = authContact(body);
    const purpose = body.purpose;
    if (purpose !== 'login' && purpose !== 'register') throw new BadRequestException('请选择验证码用途。');
    if (purpose === 'login' && contact.channel !== 'phone') throw new BadRequestException('验证码登录仅支持短信。');
    const registered = await accountQuery(this.db.user.findUnique({ where: contactWhere(contact), select: { id: true, status: true } }));
    const reserved = !registered && developmentAccountEnabled() && contact.value === developmentAccountPhone
      && (await accountQuery(this.db.user.findUnique({ where: { id: developmentAccountId }, select: { status: true } })))?.status !== 'CLOSED';
    if (registered?.id === developmentAccountId || reserved) {
      throw new BadRequestException('测试账号请使用手机号和密码登录。');
    }
    return this.codes.send(contact, purpose, request.socket.remoteAddress ?? 'unknown',
      purpose === 'register' ? !registered : registered?.status === 'ACTIVE', purpose === 'login' ? registered?.id : undefined);
  }

  private passwordRecoveryUser(contact: AuthContact) {
    return accountQuery(this.db.user.findUnique({
      where: { ...contactWhere(contact), status: 'ACTIVE', NOT: { id: developmentAccountId } },
      select: { id: true, passwordHash: true },
    }));
  }

  async sendPasswordResetCode(request: IncomingMessage, body: Record<string, unknown>) {
    const contact = authContact(body);
    const user = await this.passwordRecoveryUser(contact);
    const scope = user ? `${user.id}:${user.passwordHash}` : undefined;
    const { retryAfterSeconds } = await this.codes.send(contact, 'password-reset', request.socket.remoteAddress ?? 'unknown', Boolean(user), scope);
    return { retryAfterSeconds };
  }

  async resetPassword(request: IncomingMessage, response: ServerResponse, body: Record<string, unknown>) {
    const contact = authContact(body);
    const password = passwordFrom(body.password);
    await this.codes.limit('password-reset', request.socket.remoteAddress ?? 'unknown', 60, 600);
    const rejected = () => new BadRequestException('验证码错误或已失效，请检查或重新获取。');
    const user = await this.passwordRecoveryUser(contact);
    const scope = user ? `${user.id}:${user.passwordHash}` : undefined;
    await this.codes.confirm(contact, 'password-reset', body.code, scope);
    if (!user) throw rejected();
    const passwordHash = await hashPassword(password);
    await accountQuery(this.db.$transaction(async (tx) => {
      const updated = await tx.user.updateMany({
        where: { id: user.id, ...contactWhere(contact), status: 'ACTIVE', passwordHash: user.passwordHash },
        data: { passwordHash },
      });
      if (!updated.count) throw rejected();
      await tx.session.deleteMany({ where: { userId: user.id } });
    }));
    // Clear this browser's cookies only when they belong to the recovered account.
    if (readAccess(request)?.sub === user.id) setSessionCookies(response);
  }

  async current(request: IncomingMessage) {
    const token = readAccess(request);
    if (!token || developmentAccountBlocked(token.sub)) return null;
    const session = await accountQuery(this.db.session.findUnique({ where: { tokenHash: token.sid }, select: { expiresAt: true, user: { select: accountSelection } } }));
    return session && session.user.status === 'ACTIVE' && session.user.id === token.sub &&
      !developmentAccountBlocked(token.sub, session.user.role.key) && session.expiresAt > new Date() ? account(session.user) : null;
  }

  async me(request: IncomingMessage) {
    const user = await this.current(request);
    if (!user && refreshHash(request)) throw new UnauthorizedException('访问会话已过期，请刷新登录状态。');
    return { user };
  }

  async requireAccount(request: IncomingMessage, admin = false) {
    const user = await this.current(request);
    if (!user) throw new UnauthorizedException('请先登录。');
    if (admin && !isAdministrator(user.role)) throw new ForbiddenException('仅管理员可以执行此操作。');
    return user;
  }

  async canShowDemoCredentials() {
    if (!developmentAccountEnabled()) return false;
    const user = await accountQuery(this.db.user.findUnique({
      where: { id: developmentAccountId }, select: { status: true, role: { select: { key: true } } },
    }));
    return !user || (user.status === 'ACTIVE' && !isAdministrator(user.role.key));
  }

  async register(request: IncomingMessage, response: ServerResponse, body: Record<string, unknown>) {
    const contact = authContact(body);
    const displayName = displayNameFrom(body.displayName);
    const password = passwordFrom(body.password);
    const key = signingKey();
    await this.codes.limit('register', request.socket.remoteAddress ?? 'unknown', 30);
    const existing = await accountQuery(this.db.user.findUnique({ where: contactWhere(contact), select: { id: true } }));
    if (existing) throw new ConflictException('该手机号或邮箱已注册，请登录。');
    await this.codes.confirm(contact, 'register', body.code);
    const passwordHash = await hashPassword(password);
    const role = await accountQuery(this.db.role.upsert({ where: { key: 'member' }, update: {}, create: { key: 'member', name: '会员' } }));
    const user = await accountQuery(this.db.user.create({
      data: { ...contactWhere(contact), displayName, passwordHash, roleId: role.id }, select: accountSelection,
    })).catch((error: unknown) => {
      if (databaseErrorCode(error) === 'P2002') throw new ConflictException('该手机号或邮箱已注册，请登录。');
      throw error;
    });
    return this.startSession(request, response, account(user), key);
  }

  async login(request: IncomingMessage, response: ServerResponse, body: Record<string, unknown>) {
    const contact = authContact(body);
    const key = signingKey();
    if (body.method === 'code') {
      if (contact.channel !== 'phone') throw new BadRequestException('验证码登录仅支持短信。');
      const user = await accountQuery(this.db.user.findUnique({ where: contactWhere(contact), select: accountSelection }));
      if (!user || user.status !== 'ACTIVE' || user.id === developmentAccountId) throw new UnauthorizedException('验证码错误或已失效，请检查或重新获取。');
      await this.codes.confirm(contact, 'login', body.code, user.id);
      return this.startSession(request, response, account(user), key);
    }
    if (body.method !== undefined && body.method !== 'password') throw new BadRequestException('请选择登录方式。');
    const suppliedPassword = body.password;
    const testPassword = contact.channel === 'phone' && isDevelopmentPassword(suppliedPassword);
    const password = testPassword ? suppliedPassword : passwordFrom(suppliedPassword);
    const identity = createHash('sha256').update(`${contact.channel}:${contact.value}`).digest('hex');
    await this.codes.limit('password-login', identity, 12);
    if (testPassword && isDevelopmentCredentials(contact.value, password)) {
      await accountQuery(ensureDevelopmentAccount(this.db));
    }
    const user = await accountQuery(this.db.user.findUnique({ where: contactWhere(contact), select: { ...accountSelection, passwordHash: true } }));
    const [salt, hash] = user?.passwordHash.split(':') ?? ['0'.repeat(32), '0'.repeat(128)];
    const stored = Buffer.from(hash ?? '', 'hex');
    const supplied = await derivePassword(password, salt, 64);
    // The password displayed for the bundled demo account must never grant administrator access.
    const validPassword = user?.id === developmentAccountId && isAdministrator(user.role.key)
      ? matchesDevelopmentAdminPassword(password)
      : stored.length === supplied.length && timingSafeEqual(stored, supplied);
    if (!user || user.status !== 'ACTIVE' || developmentAccountBlocked(user.id, user.role.key) || (testPassword && user.id !== developmentAccountId) ||
        !validPassword) throw new UnauthorizedException('账号或密码错误。');
    return this.startSession(request, response, account(user), key, user.passwordHash);
  }

  private async startSession(request: IncomingMessage, response: ServerResponse, user: Account, key: ReturnType<typeof signingKey>, expectedPasswordHash?: string) {
    const token = randomBytes(32).toString('hex');
    const tokenHash = hashRefreshToken(token);
    const previous = refreshHash(request);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + sessionSeconds * 1000);
    await accountQuery(this.db.$transaction(async (tx) => {
      const [active] = await tx.$queryRaw<{ passwordHash: string }[]>`SELECT "passwordHash" FROM "User" WHERE id = ${user.id}::uuid AND status = 'ACTIVE' FOR UPDATE`;
      if (!active || (expectedPasswordHash !== undefined && active.passwordHash !== expectedPasswordHash)) {
        throw new UnauthorizedException('该账号当前无法登录。');
      }
      await tx.session.deleteMany({ where: { OR: [{ expiresAt: { lte: now } }, ...(previous ? [{ tokenHash: previous }] : [])] } });
      await tx.session.create({ data: { userId: user.id, tokenHash, expiresAt } });
    }));
    setSessionCookies(response, { userId: user.id, token, tokenHash, expiresAt, key });
    return user;
  }

  async refresh(request: IncomingMessage, response: ServerResponse) {
    const previous = refreshHash(request);
    if (!previous) return false;
    const session = await accountQuery(this.db.session.findUnique({ where: { tokenHash: previous }, include: { user: { select: { status: true, role: { select: { key: true } } } } } }));
    const now = new Date();
    if (!session || session.user.status !== 'ACTIVE' || session.expiresAt <= now || developmentAccountBlocked(session.userId, session.user.role.key)) return false;

    const key = signingKey();
    const token = randomBytes(32).toString('hex');
    const tokenHash = hashRefreshToken(token);
    const result = await accountQuery(this.db.session.updateMany({
      where: { tokenHash: previous, expiresAt: { gt: now }, user: { status: 'ACTIVE' } }, data: { tokenHash },
    }));
    if (!result.count) return false;
    setSessionCookies(response, { userId: session.userId, token, tokenHash, expiresAt: session.expiresAt, key });
    return true;
  }

  async logout(request: IncomingMessage, response: ServerResponse) {
    const tokenHash = refreshHash(request) ?? readAccess(request)?.sid;
    if (tokenHash) await accountQuery(this.db.session.deleteMany({ where: { tokenHash } }));
    setSessionCookies(response);
  }

  private async closingContact(request: IncomingMessage, body: Record<string, unknown>) {
    const user = await this.requireAccount(request);
    const contact = authContact(body);
    if (user[contact.channel] !== contact.value) throw new BadRequestException('请填写当前账号已绑定的手机号或邮箱。');
    if (user.id === developmentAccountId && !this.codes.consoleDelivery) throw new ForbiddenException('本地测试账号只能通过开发终端验证。');
    return { user, contact };
  }

  async sendCloseCode(request: IncomingMessage, body: Record<string, unknown>) {
    const { user, contact } = await this.closingContact(request, body);
    return this.codes.send(contact, 'close-account', request.socket.remoteAddress ?? 'unknown', true, user.id);
  }

  async closeAccount(request: IncomingMessage, response: ServerResponse, body: Record<string, unknown>) {
    const { user, contact } = await this.closingContact(request, body);
    if (body.confirm !== true) throw new BadRequestException('请确认注销账号。');
    const tokenHash = readAccess(request)?.sid;
    if (!tokenHash) throw new UnauthorizedException('请先登录。');
    await this.codes.confirm(contact, 'close-account', body.code, user.id);
    await accountQuery(this.db.$transaction(async (tx) => {
      const result = await tx.user.updateMany({ where: { id: user.id, status: 'ACTIVE', ...contactWhere(contact) },
        data: { status: 'CLOSED', email: null, phone: null, passwordHash: '', bio: '', showFollowers: false, showFollowing: false } });
      if (!result.count) throw new ConflictException('账号状态或联系方式已变化，请重新验证。');
      const session = await tx.session.findUnique({ where: { tokenHash }, select: { userId: true, expiresAt: true } });
      if (!session || session.userId !== user.id || session.expiresAt <= new Date()) throw new UnauthorizedException('登录会话已失效，请重新登录。');
      await tx.session.deleteMany({ where: { userId: user.id } });
      await tx.userAvatar.deleteMany({ where: { userId: user.id } });
      await tx.follow.deleteMany({ where: { OR: [{ followerId: user.id }, { targetId: user.id }] } });
    }));
    setSessionCookies(response);
  }

  async update(request: IncomingMessage, body: Record<string, unknown>) {
    const user = await this.requireAccount(request);
    if ('phone' in body || 'email' in body) throw new BadRequestException('请通过独立的账号安全流程修改绑定信息。');
    const data: Prisma.UserUpdateInput = {};
    for (const field of ['showFollowing', 'showFollowers'] as const) {
      if (body[field] === undefined) continue;
      if (typeof body[field] !== 'boolean') throw new BadRequestException('列表公开设置无效。');
      data[field] = body[field];
    }
    if (body.displayName !== undefined) data.displayName = displayNameFrom(body.displayName);
    if (body.bio !== undefined) data.bio = bioFrom(body.bio);
    if (body.avatar !== undefined && body.avatar !== null) {
      const avatar = avatarFrom(body.avatar);
      data.avatar = { upsert: { create: avatar, update: avatar } };
    }
    return account(await accountQuery(this.db.$transaction(async (tx) => {
      const updated = await tx.user.update({ where: { id: user.id, status: 'ACTIVE' }, data, select: accountSelection });
      if (body.avatar !== null) return updated;
      await tx.userAvatar.deleteMany({ where: { userId: user.id } });
      return { ...updated, avatar: null };
    })));
  }

  async avatar(id: string) {
    const avatar = await accountQuery(this.db.userAvatar.findFirst({ where: { id, user: { status: 'ACTIVE' } }, select: { image: true } }));
    if (!avatar) throw new NotFoundException('头像不存在。');
    return Buffer.from(avatar.image);
  }

  private async pendingContactBinding(request: IncomingMessage, body: Record<string, unknown>) {
    const user = await this.requireAccount(request);
    if (user.id === developmentAccountId) throw new ForbiddenException('本地测试账号无法绑定联系方式。');
    if (body.channel !== 'phone' && body.channel !== 'email') throw new BadRequestException('请选择绑定手机或邮箱。');
    const contact = authContact(body);
    const label = contact.channel === 'phone' ? '手机号' : '邮箱';
    if (user[contact.channel]) throw new ConflictException(`此账号已绑定${label}。`);
    if (contact.channel === 'phone' && contact.value === developmentAccountPhone) throw new BadRequestException('请选择其他手机号。');
    return { user, contact, label, scope: `contact-binding:${user.id}` };
  }

  async sendContactBindingCode(request: IncomingMessage, body: Record<string, unknown>) {
    const { user, contact, label, scope } = await this.pendingContactBinding(request, body);
    await this.codes.limit('contact-binding-send', user.id, 12, 3600);
    const used = await accountQuery(this.db.user.findUnique({ where: contactWhere(contact), select: { id: true } }));
    if (used) throw new ConflictException(`该${label}已绑定其他账号。`);
    return this.codes.send(contact, 'bind-contact', request.socket.remoteAddress ?? 'unknown', true, scope);
  }

  async bindContact(request: IncomingMessage, body: Record<string, unknown>) {
    const { user, contact, label, scope } = await this.pendingContactBinding(request, body);
    await this.codes.confirm(contact, 'bind-contact', body.code, scope);
    try {
      const updated = await accountQuery(this.db.user.update({
        where: { id: user.id, status: 'ACTIVE', AND: [{ [contact.channel]: null }] }, data: contactWhere(contact), select: accountSelection,
      }));
      return account(updated);
    } catch (error) {
      const code = databaseErrorCode(error);
      if (code === 'P2002') throw new ConflictException(`该${label}已绑定其他账号。`);
      if (code === 'P2025') throw new ConflictException(`此账号的${label}绑定状态已变化，请刷新后重试。`);
      throw error;
    }
  }

  private async contactChange(request: IncomingMessage, channel: AuthChannel, input: unknown) {
    const user = await this.requireAccount(request);
    const label = channel === 'phone' ? '手机号' : '邮箱';
    const current = user[channel];
    if (!current) throw new BadRequestException(`此账号尚未绑定${label}。`);
    if (user.id === developmentAccountId && (channel !== 'phone' || !this.codes.consoleDelivery)) {
      throw new ForbiddenException('本地测试账号只能通过开发终端验证。');
    }
    const old: AuthContact = { channel, value: current };
    const next = authContact({ channel, identifier: input });
    if (next.value === old.value) throw new BadRequestException(`新${label}须与原${label}不同。`);
    if (channel === 'phone' && next.value === developmentAccountPhone) throw new BadRequestException('请选择其他手机号。');
    return { user, old, next, label, scope: `${channel}-change:${user.id}:${old.value}:${next.value}` };
  }

  async sendContactChangeCode(request: IncomingMessage, body: Record<string, unknown>, channel: AuthChannel, phase: 'old' | 'new') {
    const { user, old, next, label, scope } = await this.contactChange(request, channel, body[channel]);
    if (phase === 'new') {
      await this.codes.requireOldContactProof(channel, scope, body.proof);
      const used = await accountQuery(this.db.user.findUnique({ where: contactWhere(next), select: { id: true } }));
      if (used) throw new ConflictException(`该${label}已绑定其他账号。`);
    }
    await this.codes.limit(`${channel}-change-send`, user.id, 12, 3600);
    return this.codes.send(phase === 'old' ? old : next, `${channel}-${phase}`, request.socket.remoteAddress ?? 'unknown', true, scope);
  }

  async verifyOldContact(request: IncomingMessage, body: Record<string, unknown>, channel: AuthChannel) {
    const { old, scope } = await this.contactChange(request, channel, body[channel]);
    return this.codes.confirmOldContact(old, body.code, scope);
  }

  async updateContact(request: IncomingMessage, body: Record<string, unknown>, channel: AuthChannel) {
    const { user, old, next, label, scope } = await this.contactChange(request, channel, body[channel]);
    const tokenHash = readAccess(request)?.sid;
    if (!tokenHash) throw new UnauthorizedException('请先登录。');
    await this.codes.requireOldContactProof(channel, scope, body.proof);
    await this.codes.confirm(next, `${channel}-new`, body.code, scope);
    return account(await accountQuery(this.db.$transaction(async (tx) => {
      const result = await tx.user.updateMany({ where: { id: user.id, status: 'ACTIVE', ...contactWhere(old) }, data: contactWhere(next) });
      if (!result.count) throw new ConflictException(`原${label}已发生变化，请刷新后重试。`);
      const session = await tx.session.findUnique({ where: { tokenHash }, select: { expiresAt: true } });
      if (!session || session.expiresAt <= new Date()) throw new UnauthorizedException('登录会话已失效，请重新登录。');
      await tx.session.deleteMany({ where: { userId: user.id, tokenHash: { not: tokenHash } } });
      return tx.user.findUniqueOrThrow({ where: { id: user.id }, select: accountSelection });
    })).catch((error: unknown) => {
      if (databaseErrorCode(error) === 'P2002') throw new ConflictException(`该${label}已绑定其他账号。`);
      throw error;
    }));
  }
}
