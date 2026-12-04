import { BadRequestException } from '@nestjs/common';
import type { AuthChannel } from '@platform/shared';

export interface AuthContact {
  channel: AuthChannel;
  value: string;
}

export function authContact(body: Record<string, unknown>): AuthContact {
  const channel = body.channel ?? (body.phone !== undefined ? 'phone' : 'email');
  if (channel !== 'phone' && channel !== 'email') throw new BadRequestException('请选择手机号或邮箱。');
  const input = body.identifier ?? body[channel];
  const value = typeof input === 'string' ? input.trim() : '';
  if (channel === 'email') {
    if (value.length > 254 || !/^[^\s@\u0000-\u001f\u007f,;<>]+@[^\s@\u0000-\u001f\u007f,;<>]+\.[^\s@\u0000-\u001f\u007f,;<>]+$/u.test(value)) {
      throw new BadRequestException('请输入有效的邮箱。');
    }
    return { channel, value: value.toLowerCase() };
  }

  const number = value.replace(/[\s()\-]/g, '');
  const phone = /^1[3-9]\d{9}$/.test(number) ? `+86${number}` : number;
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) throw new BadRequestException('请输入有效的手机号，其他地区请带上国际区号。');
  return { channel, value: phone };
}
