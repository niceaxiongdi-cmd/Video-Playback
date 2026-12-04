import { BadRequestException, ConflictException, ForbiddenException, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { Account } from '@platform/shared';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { promisify } from 'node:util';
import { AuthCodeService } from './auth-code.service.js';
import { authContact, type AuthContact } from './auth-contact.js';
import { InfrastructureService } from './infrastructure/infrastructure.service.js';

const derivePassword = promisify(scrypt) as (password: string, salt: string, length: number) => Promise<Buffer>;
const sessionSeconds = 7 * 24 * 60 * 60;
const cookieName = 'frame_session';
const accountSelection = { id: true, email: true, phone: true, displayName: true, role: { select: { key: true } } } as const;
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

function account(user: { id: string; email: string | null; phone: string | null; displayName: string; role: { key: string } }): Account {
  return { id: user.id, email: user.email, phone: user.phone, displayName: user.displayName, role: user.role.key };
}

function contactWhere(contact: AuthContact) {
  return contact.channel === 'phone' ? { phone: contact.value } : { email: contact.value };
}

function displayNameFrom(value: unknown) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name.length || name.length > 40 || name.includes('\0')) throw new BadRequestException('请输入 1 到 40 个字符的昵称。');
  return name;
}

function passwordFrom(value: unknown) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 128) throw new BadRequestException('密码须为 8 到 128 个字符。');
  return value;
}

function sessionHash(request: IncomingMessage) {
  const token = request.headers.cookie?.match(/(?:^|;\s*)frame_session=([a-f0-9]{64})(?=;|$)/)?.[1];
  return token ? createHash('sha256').update(token).digest('hex') : undefined;
}

function setSessionCookie(response: ServerResponse, token = '') {
  const secure = process.env.SESSION_COOKIE_SECURE === 'true' ? '; Secure' : '';
  response.setHeader('Set-Cookie', `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? sessionSeconds : 0}${secure}`);
}

export function requireAppRequest(request: IncomingMessage) {
  if (request.headers['x-frame-request'] !== '1') throw new ForbiddenException('请从 SoraPlay 页面提交此操作。');
}

@Injectable()
export class AuthService {
  constructor(private readonly infrastructure: InfrastructureService, private readonly codes: AuthCodeService) {}

  private get db() { return this.infrastructure.database; }

  async sendCode(request: IncomingMessage, body: Record<string, unknown>) {
    const contact = authContact(body);
    const purpose = body.purpose;
    if (purpose !== 'login' && purpose !== 'register') throw new BadRequestException('请选择验证码用途。');
    if (purpose === 'login' && contact.channel !== 'phone') throw new BadRequestException('验证码登录仅支持短信。');
    const registered = await accountQuery(this.db.user.findUnique({ where: contactWhere(contact), select: { id: true } }));
    return this.codes.send(contact, purpose, request.socket.remoteAddress ?? 'unknown', purpose === 'register' ? !registered : !!registered);
  }

  async current(request: IncomingMessage) {
    const tokenHash = sessionHash(request);
    if (!tokenHash) return null;
    const session = await accountQuery(this.db.session.findUnique({ where: { tokenHash }, select: { expiresAt: true, user: { select: accountSelection } } }));
    return session && session.expiresAt > new Date() ? account(session.user) : null;
  }

  async requireAccount(request: IncomingMessage, admin = false) {
    const user = await this.current(request);
    if (!user) throw new UnauthorizedException('请先登录。');
    if (admin && user.role !== 'admin') throw new ForbiddenException('仅管理员可以执行此操作。');
    return user;
  }

  async register(request: IncomingMessage, response: ServerResponse, body: Record<string, unknown>) {
    const contact = authContact(body);
    const displayName = displayNameFrom(body.displayName);
    const password = passwordFrom(body.password);
    await this.codes.limit('register', request.socket.remoteAddress ?? 'unknown', 30);
    const existing = await accountQuery(this.db.user.findUnique({ where: contactWhere(contact), select: { id: true } }));
    if (existing) throw new ConflictException('该手机号或邮箱已注册，请登录。');
    await this.codes.confirm(contact, 'register', body.code);
    const salt = randomBytes(16).toString('hex');
    const hash = (await derivePassword(password, salt, 64)).toString('hex');
    const role = await accountQuery(this.db.role.upsert({ where: { key: 'member' }, update: {}, create: { key: 'member', name: '会员' } }));
    const user = await accountQuery(this.db.user.create({
      data: { ...contactWhere(contact), displayName, passwordHash: `${salt}:${hash}`, roleId: role.id }, select: accountSelection,
    })).catch((error: unknown) => {
      if (databaseErrorCode(error) === 'P2002') throw new ConflictException('该手机号或邮箱已注册，请登录。');
      throw error;
    });
    return this.startSession(request, response, account(user));
  }

  async login(request: IncomingMessage, response: ServerResponse, body: Record<string, unknown>) {
    const contact = authContact(body);
    if (body.method === 'code') {
      if (contact.channel !== 'phone') throw new BadRequestException('验证码登录仅支持短信。');
      await this.codes.confirm(contact, 'login', body.code);
      const user = await accountQuery(this.db.user.findUnique({ where: contactWhere(contact), select: accountSelection }));
      if (!user) throw new UnauthorizedException('验证码错误或已失效，请检查或重新获取。');
      return this.startSession(request, response, account(user));
    }
    if (body.method !== undefined && body.method !== 'password') throw new BadRequestException('请选择登录方式。');
    const password = passwordFrom(body.password);
    const identity = createHash('sha256').update(`${contact.channel}:${contact.value}`).digest('hex');
    await this.codes.limit('password-login', identity, 12);
    const user = await accountQuery(this.db.user.findUnique({ where: contactWhere(contact), select: { ...accountSelection, passwordHash: true } }));
    const [salt, hash] = user?.passwordHash.split(':') ?? ['0'.repeat(32), '0'.repeat(128)];
    const stored = Buffer.from(hash ?? '', 'hex');
    const supplied = await derivePassword(password, salt, 64);
    if (!user || stored.length !== supplied.length || !timingSafeEqual(stored, supplied)) throw new UnauthorizedException('账号或密码错误。');
    return this.startSession(request, response, account(user));
  }

  private async startSession(request: IncomingMessage, response: ServerResponse, user: Account) {
    const token = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const previous = sessionHash(request);
    const now = new Date();
    await accountQuery(this.db.$transaction([
      this.db.session.deleteMany({ where: { OR: [{ expiresAt: { lte: now } }, ...(previous ? [{ tokenHash: previous }] : [])] } }),
      this.db.session.create({ data: { userId: user.id, tokenHash, expiresAt: new Date(now.getTime() + sessionSeconds * 1000) } }),
    ]));
    setSessionCookie(response, token);
    return user;
  }

  async logout(request: IncomingMessage, response: ServerResponse) {
    const tokenHash = sessionHash(request);
    if (tokenHash) await accountQuery(this.db.session.deleteMany({ where: { tokenHash } }));
    setSessionCookie(response);
  }

  async update(request: IncomingMessage, body: Record<string, unknown>) {
    const user = await this.requireAccount(request);
    return account(await accountQuery(this.db.user.update({ where: { id: user.id }, data: { displayName: displayNameFrom(body.displayName) }, select: accountSelection })));
  }
}
