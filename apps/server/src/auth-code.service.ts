import { BadRequestException, ForbiddenException, HttpException, Injectable, Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { AuthChannel, CodePurpose } from '@platform/shared';
import { createHmac, randomBytes, randomInt } from 'node:crypto';
import { sendAliyunSms } from './aliyun-sms.js';
import type { AuthContact } from './auth-contact.js';
import { InfrastructureService } from './infrastructure/infrastructure.service.js';
import { qqSmtpConfig, sendQqSmtp } from './qq-smtp.js';

const resendAfter = 60;
const expiresAfter = 300;
const maxAttempts = 5;
const redisUnavailable = '账户服务暂时无法使用 Redis，请检查 Redis 服务后重试。';
type VerificationPurpose = CodePurpose | `${AuthChannel}-${'old' | 'new'}` | 'bind-contact' | 'close-account' | 'password-reset';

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

  get consoleDelivery() { return this.usesConsole('phone'); }

  private usesConsole(channel: AuthChannel) {
    const host = process.env.API_HOST ?? '127.0.0.1';
    const override = channel === 'email' ? process.env.AUTH_EMAIL_CODE_DELIVERY : undefined;
    const selected = override || process.env.AUTH_CODE_DELIVERY || (process.env.FRAME_DEV === '1' ? 'console' : 'provider');
    return selected === 'console' && process.env.NODE_ENV !== 'production' && ['127.0.0.1', '::1', 'localhost'].includes(host);
  }

  private digest(value: string, channel: AuthChannel = 'phone') {
    const secret = process.env.AUTH_CODE_SECRET;
    if (secret && Buffer.byteLength(secret) >= 32) return createHmac('sha256', secret).update(value).digest('hex');
    if (this.usesConsole(channel)) return createHmac('sha256', this.localSecret).update(value).digest('hex');
    throw new ServiceUnavailableException('验证码服务尚未配置。');
  }

  private contactKey(contact: AuthContact) {
    return this.digest(`contact:${contact.channel}:${contact.value}`, contact.channel);
  }

  async limit(action: string, identity: string, max: number, window = 60) {
    const key = `frame:auth:limit:${action}:${identity}`;
    const result = await this.redis.multi().incr(key).expire(key, window, 'NX').exec().catch(() => null);
    if (!result || result.some(([error]) => error)) throw new ServiceUnavailableException(redisUnavailable);
    if (Number(result[0][1]) > max) throw new HttpException('操作过于频繁，请稍后再试。', 429);
  }

  async send(contact: AuthContact, purpose: VerificationPurpose, remoteAddress: string, deliver: boolean, scope?: string) {
    const consoleDelivery = this.usesConsole(contact.channel);
    if (purpose === 'password-reset' && consoleDelivery) {
      const delivery = contact.channel === 'phone' ? '短信' : '邮件';
      throw new ServiceUnavailableException(`找回密码需要启用${delivery}发送服务。`);
    }
    if (!consoleDelivery && contact.channel === 'phone' && process.env.AUTH_SMS_PROVIDER === 'aliyun' && !/^\+861[3-9]\d{9}$/.test(contact.value)) {
      throw new BadRequestException('当前短信服务仅支持中国大陆手机号。');
    }
    const identity = this.contactKey(contact);
    await this.limit('code-address', remoteAddress, 90, 600);
    const reserved = await this.redis.set(`frame:auth:code-cooldown:${identity}`, '1', 'EX', resendAfter, 'NX')
      .catch(() => { throw new ServiceUnavailableException(redisUnavailable); });
    if (reserved !== 'OK') throw new HttpException('请等待 60 秒后重新获取验证码。', 429);
    await this.limit('code-contact', identity, 6, 3600);
    if (deliver) {
      const delivery = this.issueCode(contact, purpose, identity, consoleDelivery, scope);
      // Delivery timing and errors must not distinguish existing recovery contacts.
      if (purpose === 'password-reset') void delivery.catch(() => this.logger.warn('Password reset code could not be issued'));
      else await delivery;
    }
    return { retryAfterSeconds: resendAfter, delivery: consoleDelivery ? 'console' : 'provider' } as const;
  }

  private async issueCode(contact: AuthContact, purpose: VerificationPurpose, identity: string, consoleDelivery: boolean, scope?: string) {
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    const key = this.codeKey(purpose, identity, contact.channel, scope);
    const digest = this.codeDigest(purpose, identity, code, contact.channel, scope);
    await this.deliver(contact, purpose, code, consoleDelivery);
    const result = await this.redis.multi().hset(key, { digest, attempts: 0 }).expire(key, expiresAfter).exec().catch(() => null);
    if (!result || result.some(([error]) => error)) throw new ServiceUnavailableException(redisUnavailable);
  }

  private codeKey(purpose: VerificationPurpose, identity: string, channel: AuthChannel, scope?: string) {
    return `frame:auth:code:${purpose}:${identity}${scope ? `:${this.digest(scope, channel)}` : ''}`;
  }

  private codeDigest(purpose: VerificationPurpose, identity: string, code: string, channel: AuthChannel, scope?: string) {
    return this.digest(`${purpose}:${identity}:${code}${scope ? `:${this.digest(scope, channel)}` : ''}`, channel);
  }

  async confirm(contact: AuthContact, purpose: VerificationPurpose, codeInput: unknown, scope?: string) {
    const code = typeof codeInput === 'string' ? codeInput.trim() : '';
    if (!/^\d{6}$/.test(code)) throw new BadRequestException('请输入 6 位验证码。');
    const identity = this.contactKey(contact);
    const key = this.codeKey(purpose, identity, contact.channel, scope);
    const digest = this.codeDigest(purpose, identity, code, contact.channel, scope);
    const result = await this.redis.eval(consumeCode, 1, key, digest, maxAttempts)
      .catch(() => { throw new ServiceUnavailableException(redisUnavailable); });
    if (result !== 1) {
      const message = '验证码错误或已失效，请检查或重新获取。';
      throw purpose === 'password-reset' || (scope && purpose !== 'login')
        ? new BadRequestException(message) : new UnauthorizedException(message);
    }
  }

  async confirmOldContact(contact: AuthContact, code: unknown, scope: string) {
    const { channel } = contact;
    await this.confirm(contact, `${channel}-old`, code, scope);
    const proof = randomBytes(32).toString('hex');
    await this.redis.set(`frame:auth:${channel}-proof:${this.digest(proof, channel)}`, this.digest(scope, channel), 'EX', 600)
      .catch(() => { throw new ServiceUnavailableException(redisUnavailable); });
    return { proof, expiresInSeconds: 600 };
  }

  async requireOldContactProof(channel: AuthChannel, scope: string, proof: unknown) {
    const rejected = () => new ForbiddenException(`原${channel === 'phone' ? '手机号' : '邮箱'}验证已失效，请重新验证。`);
    if (typeof proof !== 'string' || !/^[a-f0-9]{64}$/.test(proof)) throw rejected();
    const verified = await this.redis.get(`frame:auth:${channel}-proof:${this.digest(proof, channel)}`)
      .catch(() => { throw new ServiceUnavailableException(redisUnavailable); });
    if (verified !== this.digest(scope, channel)) throw rejected();
  }

  private async deliver(contact: AuthContact, purpose: VerificationPurpose, code: string, consoleDelivery: boolean) {
    if (consoleDelivery) {
      const suffix = contact.channel === 'phone' ? contact.value.slice(-4) : `${contact.value[0]}***@${contact.value.split('@')[1]}`;
      console.info(`[auth:dev-code] ${purpose} ${contact.channel} ${suffix}: ${code}`);
      return;
    }

    const smsProvider = process.env.AUTH_SMS_PROVIDER || 'twilio';
    if (contact.channel === 'phone' && smsProvider === 'aliyun') {
      await sendAliyunSms(contact.value, code, this.logger);
      return;
    }
    if (contact.channel === 'phone' && smsProvider !== 'twilio') {
      throw new ServiceUnavailableException('短信验证码发送渠道配置无效。');
    }

    const action = {
      login: '登录', register: '注册', 'bind-contact': '绑定联系方式', 'close-account': '注销账号', 'password-reset': '重置密码',
      'phone-old': '换绑手机号（原号码验证）', 'phone-new': '换绑手机号（新号码绑定）',
      'email-old': '换绑邮箱（原邮箱验证）', 'email-new': '换绑邮箱（新邮箱绑定）',
    }[purpose];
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
