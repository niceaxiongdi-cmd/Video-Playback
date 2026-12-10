'use client';

import type { AuthChannel } from '@platform/shared';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useAccount } from '@/lib/account';
import { api } from '@/lib/api';
import { authPage } from '@/lib/auth-navigation';

export function PasswordRecovery({ channel, nextPath }: { channel: AuthChannel; nextPath?: string }) {
  const { user, retry } = useAccount();
  const contactInput = useRef<HTMLInputElement>(null);
  const [contact, setContact] = useState('');
  const [receipt, setReceipt] = useState<{ identifier: string; retryAt: number }>();
  const [now, setNow] = useState(0);
  const [action, setAction] = useState<'send' | 'reset'>();
  const [error, setError] = useState('');
  const [complete, setComplete] = useState(false);
  const phone = channel === 'phone';
  const label = phone ? '手机号' : '邮箱';
  const identifier = phone ? contact.trim() : contact.trim().toLowerCase();
  const requested = receipt?.identifier === identifier;
  const wait = requested ? Math.max(0, Math.ceil((receipt.retryAt - now) / 1000)) : 0;
  const countingDown = wait > 0;
  const loginPath = authPage('/login', nextPath, channel);

  useEffect(() => {
    if (!countingDown) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [countingDown]);

  async function sendCode() {
    if (action || countingDown || !contactInput.current?.reportValidity()) return;
    setAction('send');
    setError('');
    try {
      const { retryAfterSeconds } = await api<{ retryAfterSeconds: number }>('/auth/password-reset/code', {
        method: 'POST', body: { channel, identifier },
      });
      const sentAt = Date.now();
      setNow(sentAt);
      setReceipt({ identifier, retryAt: sentAt + retryAfterSeconds * 1000 });
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setAction(undefined);
    }
  }

  async function reset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (action) return;
    const data = new FormData(event.currentTarget);
    const password = data.get('password');
    if (password !== data.get('confirmation')) {
      setError('两次输入的密码需要一致。');
      return;
    }
    setAction('reset');
    setError('');
    try {
      await api('/auth/password-reset', {
        method: 'POST', body: { channel, identifier, code: data.get('code'), password },
      });
      if (user) retry();
      setComplete(true);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setAction(undefined);
    }
  }

  return <section className="inner-page phone-settings">
    <Link className="text-link phone-back" href={loginPath}><ArrowLeft size={16} aria-hidden="true" />返回登录</Link>
    <div className="panel account-settings-card">
      <h1 className="account-settings-heading"><ShieldCheck size={23} aria-hidden="true" />找回密码</h1>
      {complete ? <div className="stack-form">
        <p role="status">密码已重置，请用新密码登录。</p>
        <Link className="button button-primary" href={loginPath}>去登录</Link>
      </div> : <>
        <nav className="auth-modes" aria-label="找回方式">
          <Link href={authPage('/forgot-password', nextPath, 'phone')} aria-current={phone ? 'page' : undefined}>手机号找回</Link>
          <Link href={authPage('/forgot-password', nextPath, 'email')} aria-current={!phone ? 'page' : undefined}>邮箱找回</Link>
        </nav>
        <form className="stack-form" method="post" onSubmit={reset}>
          <label>已绑定{label}
            <input ref={contactInput} name="identifier" type={phone ? 'tel' : 'email'} autoComplete={phone ? 'tel' : 'email'}
              required maxLength={phone ? 30 : 254} value={contact} disabled={Boolean(action)}
              onChange={(event) => { setContact(event.target.value); setError(''); }} />
          </label>
          <div className="auth-code-row">
            <label>{phone ? '短信验证码' : '邮箱验证码'}
              <input key={identifier} name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6}
                placeholder="输入 6 位验证码" required disabled={Boolean(action)} />
            </label>
            <button className="button button-subtle" type="button" disabled={Boolean(action) || countingDown} onClick={() => void sendCode()}>
              {action === 'send' ? '发送中…' : wait ? `${wait} 秒后重发` : '发送验证码'}
            </button>
          </div>
          {requested && <p className="auth-code-status" role="status">如果此{label}已绑定有效账号，请查收{phone ? '短信' : '邮件'}验证码。验证码 5 分钟内有效。</p>}
          <label>新密码
            <input type="password" name="password" autoComplete="new-password" required minLength={8} maxLength={128}
              placeholder="至少 8 个字符" disabled={Boolean(action)} />
          </label>
          <label>确认新密码
            <input type="password" name="confirmation" autoComplete="new-password" required minLength={8} maxLength={128} disabled={Boolean(action)} />
          </label>
          <button type="submit" className="button button-primary" disabled={Boolean(action)}>{action === 'reset' ? '重置中…' : '重置密码'}</button>
          {error && <p className="form-status" role="alert">{error}</p>}
        </form>
      </>}
    </div>
  </section>;
}
