'use client';

import type { Account, AuthChannel } from '@platform/shared';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAccount } from '@/lib/account';
import { api } from '@/lib/api';

const settingsPath = '/profile?tab=account';
const contactPath = '/auth/me/contact';
type CodeReceipt = { retryAfterSeconds: number; delivery: 'console' | 'provider' };

export function ContactBinding({ channel }: { channel: AuthChannel }) {
  const { user } = useAccount();
  const label = channel === 'phone' ? '手机号' : '邮箱';

  return <section className="inner-page phone-settings">
    <Link className="text-link phone-back" href={settingsPath}><ArrowLeft size={16} aria-hidden="true" />返回账号设置</Link>
    <div className="panel account-settings-card">
      <h1 className="account-settings-heading"><ShieldCheck size={23} aria-hidden="true" />绑定{label}</h1>
      {user && (user[channel] ? <p>此账号已绑定{label}。</p> : <BindingForm key={user.id} channel={channel} label={label} />)}
    </div>
  </section>;
}

function BindingForm({ channel, label }: { channel: AuthChannel; label: string }) {
  const router = useRouter();
  const { setUser } = useAccount();
  const contactInput = useRef<HTMLInputElement>(null);
  const [identifier, setIdentifier] = useState('');
  const [receipt, setReceipt] = useState<{ contact: string; deadline: number; delivery: CodeReceipt['delivery'] }>();
  const [now, setNow] = useState(0);
  const [busy, setBusy] = useState<'send' | 'bind'>();
  const [error, setError] = useState('');
  const contact = identifier.trim();
  const activeReceipt = receipt?.contact === contact ? receipt : undefined;
  const remaining = activeReceipt ? Math.max(0, Math.ceil((activeReceipt.deadline - now) / 1000)) : 0;
  const ticking = Boolean(receipt && receipt.deadline > now);

  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [ticking]);

  async function sendCode() {
    if (busy || remaining || !contactInput.current?.reportValidity()) return;
    setBusy('send');
    setError('');
    try {
      const { retryAfterSeconds, delivery } = await api<CodeReceipt>(`${contactPath}/code`, {
        method: 'POST', body: { channel, identifier: contact },
      });
      const sentAt = Date.now();
      setNow(sentAt);
      setReceipt({ contact, deadline: sentAt + retryAfterSeconds * 1000, delivery });
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(undefined); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const code = new FormData(event.currentTarget).get('code');
    setBusy('bind');
    setError('');
    try {
      const updated = await api<Account>(contactPath, { method: 'PATCH', body: { channel, identifier: contact, code } });
      setUser(updated);
      router.replace(settingsPath);
    } catch (cause) { setError((cause as Error).message); setBusy(undefined); }
  }

  return <form className="stack-form" method="post" onSubmit={submit}>
    <label>{label}
      <input ref={contactInput} type={channel === 'phone' ? 'tel' : 'email'} autoComplete={channel === 'phone' ? 'tel' : 'email'}
        maxLength={channel === 'phone' ? 30 : 254} required value={identifier} disabled={Boolean(busy)}
        onChange={(event) => { setIdentifier(event.target.value); setError(''); }} />
    </label>
    <div className="auth-code-row">
      <label>{channel === 'phone' ? '短信验证码' : '邮箱验证码'}
        <input key={contact} name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}"
          required maxLength={6} placeholder="输入 6 位验证码" disabled={Boolean(busy)} />
      </label>
      <button className="button button-subtle" type="button" disabled={Boolean(busy) || remaining > 0} onClick={() => void sendCode()}>
        {busy === 'send' ? '发送中…' : remaining ? `${remaining} 秒后重发` : '发送验证码'}
      </button>
    </div>
    {activeReceipt && <p className="auth-code-status" role="status">{activeReceipt.delivery === 'console'
      ? '开发模式，验证码请查看 API 终端。' : `请查看${channel === 'phone' ? '手机短信' : '邮箱'}。验证码 5 分钟内有效。`}</p>}
    <div className="form-actions"><button className="button button-primary" type="submit" disabled={Boolean(busy)}>
      {busy === 'bind' ? '绑定中…' : '确认绑定'}
    </button></div>
    {error && <p className="form-status" role="alert">{error}</p>}
  </form>;
}
