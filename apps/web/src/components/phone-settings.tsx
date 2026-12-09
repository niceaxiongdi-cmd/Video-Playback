'use client';

import type { Account } from '@platform/shared';
import { ArrowLeft, CheckCircle2, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAccount } from '@/lib/account';
import { api } from '@/lib/api';
import { maskPhone } from '@/lib/profile-details';

const settingsUrl = '/profile?tab=account';
const actionPath = '/auth/me/phone';
type CodeReceipt = { retryAfterSeconds: number; delivery: 'console' | 'provider' };
type ProofReceipt = { proof: string; expiresInSeconds: number };

export function PhoneSettings() {
  const { user, loading, error } = useAccount();
  return <section className="inner-page phone-settings">
    <Link className="text-link phone-back" href={settingsUrl}><ArrowLeft size={16} aria-hidden="true" />返回账号设置</Link>
    <div className="panel account-settings-card">
      <h1 className="account-settings-heading"><ShieldCheck size={23} aria-hidden="true" />更换手机号</h1>
      {loading ? <p role="status">正在加载账户…</p> : !user
        ? <p>{error || '登录后可更换手机号。'} <Link className="text-link" href="/login">去登录</Link></p>
        : !user.phone ? <p>此账号未绑定原手机号。</p> : <PhoneForm key={user.id} phone={user.phone} />}
    </div>
  </section>;
}

function PhoneForm({ phone }: { phone: string }) {
  const { setUser } = useAccount();
  const [nextPhone, setNextPhone] = useState('');
  const [proof, setProof] = useState('');
  const [proofDeadline, setProofDeadline] = useState(0);
  const [cooldown, setCooldown] = useState({ old: 0, new: 0 });
  const [now, setNow] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [completed, setCompleted] = useState(false);
  const input = useRef<HTMLInputElement>(null);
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
      const receipt = await api<CodeReceipt>(`${actionPath}/${phase}-code`, { method: 'POST', body: { phone: nextPhone, proof } });
      const timestamp = Date.now();
      setNow(timestamp);
      setCooldown((previous) => ({ ...previous, [phase]: timestamp + receipt.retryAfterSeconds * 1000 }));
      setNotice(receipt.delivery === 'console'
        ? '开发模式，验证码已输出到 API 终端。'
        : `验证码已发送至${proof ? '新' : '原'}手机号，5 分钟内有效。`);
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || proofExpired) return;
    const code = new FormData(event.currentTarget).get('code');
    void run(async () => {
      if (proof) {
        const updated = await api<Account>(actionPath, { method: 'PATCH', body: { phone: nextPhone, proof, code } });
        setUser(updated);
        setCompleted(true);
      } else {
        const result = await api<ProofReceipt>(`${actionPath}/verify-old`, { method: 'POST', body: { phone: nextPhone, code } });
        const timestamp = Date.now();
        setNow(timestamp);
        setProofDeadline(timestamp + result.expiresInSeconds * 1000);
        setProof(result.proof);
      }
    });
  }

  if (completed) return <div className="phone-success" role="status">
    <CheckCircle2 size={24} aria-hidden="true" />
    <div><strong>手机号已更换</strong><p>当前绑定手机 {maskPhone(phone)}</p></div>
  </div>;

  return <form className="stack-form" onSubmit={submit}>
    <ol className="phone-steps" aria-label="换绑步骤">
      <li aria-current={!proof ? 'step' : undefined}>验证原手机</li>
      <li aria-current={proof ? 'step' : undefined}>绑定新手机</li>
    </ol>
    <p className="phone-current">原手机号 <strong>{maskPhone(phone)}</strong></p>
    <label>新手机号
      <input ref={input} type="tel" inputMode="tel" autoComplete="tel" placeholder="例如 +86 13800138000"
        required maxLength={30} value={nextPhone} readOnly={Boolean(proof)} disabled={busy}
        onChange={(event) => { setNextPhone(event.target.value); setNotice(''); setError(''); }} />
    </label>
    <div className="auth-code-row">
      <label>{proof ? '新手机验证码' : '原手机验证码'}
        <input key={phase} name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}"
          required maxLength={6} placeholder="输入 6 位验证码" disabled={busy || proofExpired} />
      </label>
      <button className="button button-subtle" type="button" disabled={busy || Boolean(remaining) || proofExpired} onClick={sendCode}>
        {remaining ? `${remaining} 秒后重发` : '发送验证码'}
      </button>
    </div>
    <div className="form-actions">
      <button className="button button-primary" type="submit" disabled={busy || proofExpired}>
        {busy ? '处理中…' : proof ? '确认更换' : '验证原手机号'}
      </button>
      {proof && <button className="button button-subtle" type="button" disabled={busy} onClick={() => {
        setProof(''); setNotice(''); setError('');
      }}>重新验证原手机</button>}
    </div>
    {notice && <p className="auth-code-status" role="status">{notice}</p>}
    {(error || proofExpired) && <p className="form-status" role="alert">{error || '原手机号验证已过期，请重新验证。'}</p>}
  </form>;
}
