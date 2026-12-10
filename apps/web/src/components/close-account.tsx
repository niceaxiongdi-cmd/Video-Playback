'use client';

import type { Account, AuthChannel } from '@platform/shared';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAccount } from '@/lib/account';
import { api } from '@/lib/api';
import { ConfirmAction } from './confirm-action';

const closePath = '/auth/me/close';
const labels = { phone: '手机号', email: '邮箱' } as const;

export function CloseAccount() {
  const { user } = useAccount();
  return <section className="inner-page phone-settings">
    <Link className="text-link phone-back" href="/profile?tab=account"><ArrowLeft size={16} aria-hidden="true" />返回账号设置</Link>
    <div className="panel account-settings-card">
      <h1 className="account-settings-heading">注销账号</h1>
      {user && <CloseForm key={user.id} user={user} />}
    </div>
  </section>;
}

function CloseForm({ user }: { user: Account }) {
  const [channel, setChannel] = useState<AuthChannel>(user.phone ? 'phone' : 'email');
  const [identifier, setIdentifier] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'send' | 'close'>();
  const [confirming, setConfirming] = useState(false);
  const [receipt, setReceipt] = useState<{ contact: string; until: number; delivery: 'console' | 'provider' }>();
  const [now, setNow] = useState(0);
  const [error, setError] = useState('');
  const contactInput = useRef<HTMLInputElement>(null);
  const contact = identifier.trim();
  const receiptKey = `${channel}:${contact}`;
  const remaining = receipt?.contact === receiptKey ? Math.max(0, Math.ceil((receipt.until - now) / 1000)) : 0;
  const ticking = Boolean(receipt && receipt.until > now);

  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [ticking]);

  async function sendCode() {
    if (busy || remaining || !contactInput.current?.reportValidity()) return;
    setError('');
    setBusy('send');
    try {
      const result = await api<{ retryAfterSeconds: number; delivery: 'console' | 'provider' }>(`${closePath}/code`,
        { method: 'POST', body: { channel, identifier: contact } });
      const sentAt = Date.now();
      setNow(sentAt);
      setReceipt({ contact: receiptKey, until: sentAt + result.retryAfterSeconds * 1000, delivery: result.delivery });
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(undefined); }
  }

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!busy) setConfirming(true);
  }

  async function close() {
    if (busy) return;
    setBusy('close');
    setError('');
    try {
      await api(closePath, { method: 'POST', body: { channel, identifier: contact, code, confirm: true } });
      window.location.replace('/login');
    } catch (cause) {
      setError((cause as Error).message);
      setBusy(undefined);
      setConfirming(false);
    }
  }

  if (!user.phone && !user.email) return <p className="empty-state">请先绑定手机号或邮箱，再验证注销。</p>;

  return <>
    <form className="stack-form" method="post" onSubmit={review}>
      {user.phone && user.email && <label>验证方式<select value={channel} disabled={Boolean(busy)} onChange={(event) => {
        setChannel(event.target.value as AuthChannel); setCode(''); setIdentifier(''); setError('');
      }}><option value="phone">短信验证</option><option value="email">邮箱验证</option></select></label>}
      <label>已绑定的{labels[channel]}
        <input ref={contactInput} autoComplete={channel === 'phone' ? 'tel' : 'email'} type={channel === 'phone' ? 'tel' : 'email'}
          required maxLength={channel === 'phone' ? 30 : 254} value={identifier} disabled={Boolean(busy)}
          onChange={(event) => { setIdentifier(event.target.value); setCode(''); setError(''); }} />
      </label>
      <div className="auth-code-row">
        <label>验证码<input autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" required maxLength={6}
          value={code} onChange={(event) => setCode(event.target.value)} disabled={Boolean(busy)} /></label>
        <button className="button button-subtle" type="button" disabled={Boolean(busy) || remaining > 0} onClick={() => void sendCode()}>
          {busy === 'send' ? '发送中…' : remaining ? `${remaining} 秒后重发` : '发送验证码'}
        </button>
      </div>
      {receipt?.contact === receiptKey && <p className="auth-code-status" role="status">{receipt.delivery === 'console'
        ? '开发模式，验证码请查看 API 终端。' : '验证码已发送，5 分钟内有效。'}</p>}
      {error && <p className="form-status" role="alert">{error}</p>}
      <button type="submit" className="button button-danger" disabled={Boolean(busy)}>确认注销</button>
    </form>
    <ConfirmAction open={confirming} onClose={() => setConfirming(false)} onConfirm={() => void close()} busy={busy === 'close'}
      title="确定注销账号？" description="此操作一旦确认就无法撤回。原账号将退出登录，使用相同手机号或邮箱重新注册会创建新账号。" label="永久注销" />
  </>;
}
