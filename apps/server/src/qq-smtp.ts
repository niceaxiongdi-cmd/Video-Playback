import { ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { connect, type TLSSocket } from 'node:tls';

const host = 'smtp.qq.com';
const port = 465;
const mailbox = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i;

export function qqSmtpConfig() {
  const user = process.env.AUTH_QQ_SMTP_USER?.trim();
  const authorizationCode = process.env.AUTH_QQ_SMTP_AUTH_CODE?.trim();
  if (!user || !mailbox.test(user) || !/@(?:qq\.com|vip\.qq\.com|foxmail\.com)$/i.test(user) || !authorizationCode) {
    throw new ServiceUnavailableException('QQ 邮箱发送服务尚未配置。');
  }
  return { user, authorizationCode };
}

async function* replyCodes(socket: TLSSocket): AsyncGenerator<number, void> {
  let pending = '';
  let continuedCode: number | undefined;
  for await (const chunk of socket) {
    pending += chunk.toString('ascii');
    let end: number;
    while ((end = pending.indexOf('\r\n')) !== -1) {
      const line = pending.slice(0, end);
      pending = pending.slice(end + 2);
      const match = /^([2-5]\d{2})([- ]|$)/.exec(line);
      if (!match) throw new Error('Invalid SMTP reply');
      const code = Number(match[1]);
      if (continuedCode !== undefined && code !== continuedCode) throw new Error('Invalid multiline SMTP reply');
      if (match[2] === '-') continuedCode = code;
      else {
        continuedCode = undefined;
        yield code;
      }
    }
    if (pending.length > 4096) throw new Error('SMTP reply line is too long');
  }
}

export async function sendQqSmtp(
  { user, authorizationCode }: ReturnType<typeof qqSmtpConfig>,
  { to, subject, text }: { to: string; subject: string; text: string },
) {
  if (!mailbox.test(to)) throw new Error('Invalid SMTP recipient');
  const encode = (value: string) => Buffer.from(value, 'utf8').toString('base64');
  const socket = connect({ host, port, servername: host, minVersion: 'TLSv1.2', rejectUnauthorized: true });
  const replies = replyCodes(socket);
  const timeout = setTimeout(() => socket.destroy(new Error('SMTP request timed out')), 12_000);
  timeout.unref();

  async function expect(...codes: number[]) {
    const response = await replies.next();
    if (response.done) throw new Error('SMTP connection closed');
    if (!codes.includes(response.value)) throw new Error(`Unexpected SMTP status ${response.value}`);
  }

  async function command(line: string, ...codes: number[]) {
    socket.write(`${line}\r\n`);
    await expect(...codes);
  }

  try {
    await expect(220);
    await command('EHLO soraplay.local', 250);
    await command('AUTH LOGIN', 334);
    await command(encode(user), 334);
    await command(encode(authorizationCode), 235);
    await command(`MAIL FROM:<${user}>`, 250);
    await command(`RCPT TO:<${to}>`, 250, 251);
    await command('DATA', 354);
    const mail = [
      `From: SoraPlay <${user}>`, `To: <${to}>`, `Subject: =?UTF-8?B?${encode(subject)}?=`,
      `Date: ${new Date().toUTCString()}`, `Message-ID: <${randomUUID()}@${user.split('@')[1]}>`,
      'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64',
      '', ...(encode(text).match(/.{1,76}/g) ?? []), '.',
    ].join('\r\n');
    await command(mail, 250);
    await command('QUIT', 221).catch(() => {});
  } finally {
    clearTimeout(timeout);
    socket.destroy();
  }
}
