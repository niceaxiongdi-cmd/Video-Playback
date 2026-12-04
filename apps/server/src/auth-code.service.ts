import { BadRequestException, HttpException, Injectable, Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { CodePurpose } from '@platform/shared';
import { createHmac, randomBytes, randomInt } from 'node:crypto';
import type { AuthContact } from './auth-contact.js';
import { InfrastructureService } from './infrastructure/infrastructure.service.js';
import { qqSmtpConfig, sendQqSmtp } from './qq-smtp.js';

const resendAfter = 60;
const expiresAfter = 300;
const maxAttempts = 5;
const redisUnavailable = '账户服务暂时无法使用 Redis，请检查 Redis 服务后重试。';

const consumeCode = `
local digest = redis.call('HGET', KEYS[1], 'digest')
if not digest then return 0 end
if digest == ARGV[1] then
  redis.call('DEL', KEYS[1])
  return 1
end
local attempts = redis.call('HINCRBY', KEYS[1], 'attempts', 1)
if attempts >= tonumber(ARGV[2]) then redis.call('DEL', KEYS[1]) end
return 0
`;

@Injectable()
export class AuthCodeService {
  private readonly logger = new Logger(AuthCodeService.name);
  private readonly localSecret = randomBytes(32);

  constructor(private readonly infrastructure: InfrastructureService) {}

  private get redis() { return this.infrastructure.redis; }

  private get consoleDelivery() {
    const host = process.env.API_HOST ?? '127.0.0.1';
    const selected = process.env.AUTH_CODE_DELIVERY || (process.env.FRAME_DEV === '1' ? 'console' : 'provider');
    return selected === 'console' && process.env.NODE_ENV !== 'production' && ['127.0.0.1', '::1', 'localhost'].includes(host);
  }

  private digest(value: string) {
    const secret = process.env.AUTH_CODE_SECRET;
    if (secret && Buffer.byteLength(secret) >= 32) return createHmac('sha256', secret).update(value).digest('hex');
    if (this.consoleDelivery) return createHmac('sha256', this.localSecret).update(value).digest('hex');
    throw new ServiceUnavailableException('验证码服务尚未配置。');
  }

  private contactKey(contact: AuthContact) {
    return this.digest(`contact:${contact.channel}:${contact.value}`);
  }

  async limit(action: string, identity: string, max: number, window = 60) {
    const key = `frame:auth:limit:${action}:${identity}`;
    const result = await this.redis.multi().incr(key).expire(key, window, 'NX').exec().catch(() => null);
    if (!result || result.some(([error]) => error)) throw new ServiceUnavailableException(redisUnavailable);
    if (Number(result[0][1]) > max) throw new HttpException('操作过于频繁，请稍后再试。', 429);
  }

  async send(contact: AuthContact, purpose: CodePurpose, remoteAddress: string, deliver: boolean) {
    const identity = this.contactKey(contact);
    await this.limit('code-address', remoteAddress, 90, 600);
    const reserved = await this.redis.set(`frame:auth:code-cooldown:${identity}`, '1', 'EX', resendAfter, 'NX')
      .catch(() => { throw new ServiceUnavailableException(redisUnavailable); });
    if (reserved !== 'OK') throw new HttpException('请等待 60 秒后重新获取验证码。', 429);
    await this.limit('code-contact', identity, 6, 3600);
    if (deliver) {
      const code = String(randomInt(1_000_000)).padStart(6, '0');
      const key = `frame:auth:code:${purpose}:${identity}`;
      const digest = this.digest(`${purpose}:${identity}:${code}`);
      await this.deliver(contact, purpose, code);
      const result = await this.redis.multi().hset(key, { digest, attempts: 0 }).expire(key, expiresAfter).exec().catch(() => null);
      if (!result || result.some(([error]) => error)) throw new ServiceUnavailableException(redisUnavailable);
    }
    return { retryAfterSeconds: resendAfter, delivery: this.consoleDelivery ? 'console' : 'provider' } as const;
  }

  async confirm(contact: AuthContact, purpose: CodePurpose, codeInput: unknown) {
    const code = typeof codeInput === 'string' ? codeInput.trim() : '';
    if (!/^\d{6}$/.test(code)) throw new BadRequestException('请输入 6 位验证码。');
    const identity = this.contactKey(contact);
    const digest = this.digest(`${purpose}:${identity}:${code}`);
    const result = await this.redis.eval(consumeCode, 1, `frame:auth:code:${purpose}:${identity}`, digest, maxAttempts)
      .catch(() => { throw new ServiceUnavailableException(redisUnavailable); });
    if (result !== 1) throw new UnauthorizedException('验证码错误或已失效，请检查或重新获取。');
  }

  private async deliver(contact: AuthContact, purpose: CodePurpose, code: string) {
    if (this.consoleDelivery) {
      const suffix = contact.channel === 'phone' ? contact.value.slice(-4) : `${contact.value[0]}***@${contact.value.split('@')[1]}`;
      console.info(`[auth:dev-code] ${purpose} ${contact.channel} ${suffix}: ${code}`);
      return;
    }

    const action = purpose === 'login' ? '登录' : '注册';
    const message = `SoraPlay ${action}验证码：${code}。5 分钟内有效，请勿转发。`;
    const emailProvider = process.env.AUTH_EMAIL_PROVIDER || 'resend';
    if (contact.channel === 'email' && emailProvider === 'qq') {
      const config = qqSmtpConfig();
      try {
        await sendQqSmtp(config, { to: contact.value, subject: `SoraPlay ${action}验证码`, text: message });
        return;
      } catch {
        this.logger.warn('Verification delivery failed (QQ SMTP)');
        throw new ServiceUnavailableException('验证码发送失败，请稍后重试。');
      }
    }
    if (contact.channel === 'email' && emailProvider !== 'resend') {
      throw new ServiceUnavailableException('邮箱验证码发送渠道配置无效。');
    }
    const config = contact.channel === 'phone' ? smsRequest(contact.value, message) : emailRequest(contact.value, action, message);
    try {
      const response = await fetch(config.url, { ...config.options, method: 'POST', signal: AbortSignal.timeout(8_000) });
      await response.body?.cancel();
      if (response.ok) return;
      this.logger.warn(`Verification delivery failed (${contact.channel}, HTTP ${response.status})`);
    } catch {
      this.logger.warn(`Verification delivery unavailable (${contact.channel})`);
    }
    throw new ServiceUnavailableException('验证码发送失败，请稍后重试。');
  }
}

function smsRequest(phone: string, message: string) {
  const { AUTH_TWILIO_ACCOUNT_SID: account, AUTH_TWILIO_AUTH_TOKEN: token, AUTH_TWILIO_MESSAGING_SERVICE_SID: service } = process.env;
  if (!account || !token || !service) throw new ServiceUnavailableException('短信验证码尚未配置。');
  return {
    url: `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(account)}/Messages.json`,
    options: {
      headers: { Authorization: `Basic ${Buffer.from(`${account}:${token}`).toString('base64')}` },
      body: new URLSearchParams({ To: phone, MessagingServiceSid: service, Body: message }),
    },
  };
}

function emailRequest(to: string, action: string, text: string) {
  const { AUTH_RESEND_API_KEY: token, AUTH_RESEND_FROM: from } = process.env;
  if (!token || !from) throw new ServiceUnavailableException('邮箱验证码尚未配置。');
  return {
    url: 'https://api.resend.com/emails',
    options: {
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject: `SoraPlay ${action}验证码`, text }),
    },
  };
}
