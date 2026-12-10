'use client';

import type { Account, AuthChannel } from '@platform/shared';
import { ArrowLeft, CheckCircle2, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAccount } from '@/lib/account';
import { api } from '@/lib/api';
import { maskPhone } from '@/lib/profile-details';

const settingsUrl = '/profile?tab=account';
type CodeReceipt = { retryAfterSeconds: number; delivery: 'console' | 'provider' };
type ProofReceipt = { proof: string; expiresInSeconds: number };

export function ContactChange({ channel }: { channel: AuthChannel }) {
  const { user } = useAccount();
  const label = channel === 'phone' ? '手机号' : '邮箱';
  const current = user?.[channel];
  return <section className="inner-page phone-settings">
    <Link className="text-link phone-back" href={settingsUrl}><ArrowLeft size={16} aria-hidden="true" />返回账号设置</Link>
    <div className="panel account-settings-card">
      <h1 className="account-settings-heading"><ShieldCheck size={23} aria-hidden="true" />换绑{label}</h1>
      {user && (current ? <ContactChangeForm key={`${user.id}:${channel}`} channel={channel} current={current} label={label} />
        : <p>此账号尚未绑定{label}。 <Link className="text-link" href={`/profile/bind/${channel}`}>去绑定</Link></p>)}
    </div>
  </section>;
}

function ContactChangeForm({ channel, current, label }: { channel: AuthChannel; current: string; label: string }) {
  const { setUser } = useAccount();
  const [nextContact, setNextContact] = useState('');
  const [proof, setProof] = useState('');
  const [proofDeadline, setProofDeadline] = useState(0);
  const [cooldown, setCooldown] = useState({ old: 0, new: 0 });
  const [now, setNow] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [completed, setCompleted] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const isPhone = channel === 'phone';
  const actionPath = `/auth/me/${channel}`;
  const displayedContact = isPhone ? maskPhone(current) : current;
  const phase = proof ? 'new' : 'old';
  const remaining = Math.max(0, Math.ceil((cooldown[phase] - now) / 1000));
  const timerActive = Boolean(remaining || (proof && proofDeadline > now));
  const proofExpired = Boolean(proof && proofDeadline <= now);

  useEffect(() => {
    if (!timerActive) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [timerActive]);

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setNotice('');
    setError('');
    try { await task(); }
    catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }

  function sendCode() {
    if (busy || remaining || proofExpired || (!proof && !input.current?.reportValidity())) return;
    void run(async () => {
      const receipt = await api<CodeReceipt>(`${actionPath}/${phase}-code`, { method: 'POST', body: { [channel]: nextContact, proof } });
      const timestamp = Date.now();
      setNow(timestamp);
      setCooldown((previous) => ({ ...previous, [phase]: timestamp + receipt.retryAfterSeconds * 1000 }));
      setNotice(receipt.delivery === 'console'
        ? '开发模式，验证码已输出到 API 终端。'
        : `验证码已发送至${proof ? '新' : '原'}${label}，5 分钟内有效。`);
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || proofExpired) return;
    const code = new FormData(event.currentTarget).get('code');
    void run(async () => {
      if (proof) {
        const updated = await api<Account>(actionPath, { method: 'PATCH', body: { [channel]: nextContact, proof, code } });
        setUser(updated);
        setCompleted(true);
      } else {
        const result = await api<ProofReceipt>(`${actionPath}/verify-old`, { method: 'POST', body: { [channel]: nextContact, code } });
        const timestamp = Date.now();
        setNow(timestamp);
        setProofDeadline(timestamp + result.expiresInSeconds * 1000);
        setProof(result.proof);
      }
    });
  }

  if (completed) return <div className="phone-success" role="status">
    <CheckCircle2 size={24} aria-hidden="true" />
    <div><strong>{label}已换绑</strong><p>当前绑定{label} {displayedContact}</p></div>
  </div>;

  return <form className="stack-form" method="post" onSubmit={submit}>
    <ol className="phone-steps" aria-label="换绑步骤">
      <li aria-current={!proof ? 'step' : undefined}>验证原{label}</li>
      <li aria-current={proof ? 'step' : undefined}>绑定新{label}</li>
    </ol>
    <p className="phone-current">原{label} <strong>{displayedContact}</strong></p>
    <label>新{label}
      <input ref={input} type={isPhone ? 'tel' : 'email'} autoComplete={isPhone ? 'tel' : 'email'}
        required maxLength={isPhone ? 30 : 254} value={nextContact} readOnly={Boolean(proof)} disabled={busy}
        onChange={(event) => { setNextContact(event.target.value); setNotice(''); setError(''); }} />
    </label>
    <div className="auth-code-row">
      <label>{proof ? '新' : '原'}{label}验证码
        <input key={`${phase}:${nextContact}`} name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}"
          required maxLength={6} placeholder="输入 6 位验证码" disabled={busy || proofExpired} />
      </label>
      <button className="button button-subtle" type="button" disabled={busy || Boolean(remaining) || proofExpired} onClick={sendCode}>
        {remaining ? `${remaining} 秒后重发` : '发送验证码'}
      </button>
    </div>
    <div className="form-actions">
      <button className="button button-primary" type="submit" disabled={busy || proofExpired}>
        {busy ? '处理中…' : proof ? '确认换绑' : `验证原${label}`}
      </button>
      {proof && <button className="button button-subtle" type="button" disabled={busy} onClick={() => {
        setProof(''); setNotice(''); setError('');
      }}>重新验证原{label}</button>}
    </div>
    {notice && <p className="auth-code-status" role="status">{notice}</p>}
    {(error || proofExpired) && <p className="form-status" role="alert">{error || `原${label}验证已过期，请重新验证。`}</p>}
  </form>;
}
