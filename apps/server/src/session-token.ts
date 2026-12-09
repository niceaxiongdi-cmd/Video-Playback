import { ServiceUnavailableException } from '@nestjs/common';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

export const sessionSeconds = 7 * 24 * 60 * 60;
const accessSeconds = 15 * 60;
const accessCookie = 'frame_access';
const refreshCookie = 'frame_session';
const issuer = 'soraplay';
const audience = 'soraplay-api';
const localSecret = randomBytes(32);
const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');

export function signingKey() {
  const secret = process.env.SESSION_JWT_SECRET;
  if (secret && Buffer.byteLength(secret) >= 32) return secret;
  if (!secret && process.env.NODE_ENV !== 'production') return localSecret;
  throw new ServiceUnavailableException('会话签名密钥尚未配置。');
}

function cookie(request: IncomingMessage, name: string) {
  return request.headers.cookie?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1);
}

export function hashRefreshToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export function refreshHash(request: IncomingMessage) {
  const value = cookie(request, refreshCookie);
  return value && /^[a-f0-9]{64}$/.test(value) ? hashRefreshToken(value) : undefined;
}

export function readAccess(request: IncomingMessage, now = Date.now()) {
  const value = cookie(request, accessCookie);
  if (!value || value.length > 512) return null;
  const [type, payload, signature, extra] = value.split('.');
  if (type !== header || !/^[a-zA-Z0-9_-]+$/.test(payload ?? '') || !/^[a-zA-Z0-9_-]{43}$/.test(signature ?? '') || extra !== undefined) return null;
  const expected = createHmac('sha256', signingKey()).update(`${type}.${payload}`).digest('base64url');
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  try {
    const claims: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!claims || typeof claims !== 'object') return null;
    const { sub, sid, iat, exp, iss, aud } = claims as Record<string, unknown>;
    const seconds = Math.floor(now / 1000);
    if (iss !== issuer || aud !== audience || typeof sub !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(sub)
      || typeof sid !== 'string' || !/^[a-f0-9]{64}$/.test(sid) || typeof iat !== 'number' || !Number.isInteger(iat)
      || iat > seconds || typeof exp !== 'number' || !Number.isInteger(exp) || exp <= seconds || exp > iat + accessSeconds) return null;
    return { sub, sid };
  } catch { return null; }
}

export function setSessionCookies(response: ServerResponse, session?: { userId: string; token: string; tokenHash: string; expiresAt: Date; key: ReturnType<typeof signingKey> }) {
  const secure = process.env.SESSION_COOKIE_SECURE === 'true' ? '; Secure' : '';
  const attributes = `; Path=/; HttpOnly; SameSite=Lax${secure}`;
  const iat = Math.floor(Date.now() / 1000);
  const exp = session ? Math.min(iat + accessSeconds, Math.floor(session.expiresAt.getTime() / 1000)) : iat;
  let access = '';
  if (session && exp > iat) {
    const payload = Buffer.from(JSON.stringify({ iss: issuer, aud: audience, sub: session.userId, sid: session.tokenHash, iat, exp })).toString('base64url');
    const value = `${header}.${payload}`;
    access = `${value}.${createHmac('sha256', session.key).update(value).digest('base64url')}`;
  }
  const refreshMaxAge = session ? Math.max(0, Math.floor(session.expiresAt.getTime() / 1000) - iat) : 0;
  response.setHeader('Set-Cookie', [
    `${accessCookie}=${access}${attributes}; Max-Age=${exp - iat}`,
    `${refreshCookie}=${session?.token ?? ''}${attributes}; Max-Age=${refreshMaxAge}`,
  ]);
}
