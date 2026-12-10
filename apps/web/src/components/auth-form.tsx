'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowUpRight, Eye, EyeOff, Film } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { Account, AuthChannel } from '@platform/shared';
import { useAccount } from '@/lib/account';
import { api } from '@/lib/api';
import { authPage } from '@/lib/auth-navigation';
import { heroArtwork } from '@/lib/catalog';

type AuthMode = AuthChannel | 'code';
type CodeReceipt = { retryAfterSeconds: number; delivery: 'console' | 'provider' };

export function AuthForm({ register = false, initialMode = 'phone', testAccount, nextPath }: {
  register?: boolean; initialMode?: AuthChannel; testAccount?: Readonly<{ phone: string; password: string }>; nextPath?: string;
}) {
  const router = useRouter();
  const { setUser } = useAccount();
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [identifier, setIdentifier] = useState(testAccount?.phone ?? '');
  const [password, setPassword] = useState(testAccount?.password ?? '');
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [visible, setVisible] = useState(false);
  const [receipt, setReceipt] = useState<(CodeReceipt & { contact: string; expiresAt: number }) | null>(null);
  const [now, setNow] = useState(0);
  const contactInput = useRef<HTMLInputElement>(null);
  const action = register ? '注册' : '登录';
  const channel = mode === 'email' ? 'email' : 'phone';
  const needsCode = register || mode === 'code';
  const contactKey = `${channel}:${identifier.trim()}`;
  const activeReceipt = receipt?.contact === contactKey ? receipt : null;
  const codeStatus = needsCode && activeReceipt ? (activeReceipt.delivery === 'console'
    ? '本地开发模式，请在运行 API 的终端中查看验证码。'
    : `请查看${channel === 'phone' ? '手机短信' : '邮箱'}。验证码 5 分钟内有效。`) : '';
  const wait = activeReceipt ? Math.max(0, Math.ceil((activeReceipt.expiresAt - now) / 1000)) : 0;
  const countingDown = wait > 0;
  const locked = busy || sending;

  useEffect(() => {
    if (!countingDown) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [countingDown]);

  function chooseMode(next: AuthMode) {
    if (next === mode || locked) return;
    setMode(next);
    setIdentifier('');
    setPassword('');
    setVisible(false);
    setFeedback('');
  }

  async function sendCode() {
    if (locked || wait || !contactInput.current?.reportValidity()) return;
    setFeedback('');
    setSending(true);
    try {
      const result = await api<CodeReceipt>('/auth/code', {
        method: 'POST', body: { channel, identifier, purpose: register ? 'register' : 'login' },
      });
      const sentAt = Date.now();
      setNow(sentAt);
      setReceipt({ ...result, contact: contactKey, expiresAt: sentAt + result.retryAfterSeconds * 1000 });
    } catch (error) {
      setFeedback((error as Error).message);
    } finally {
      setSending(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked) return;
    const data = new FormData(event.currentTarget);
    const password = data.get('password');
    if (register && password !== data.get('confirmation')) {
      setFeedback('两次输入的密码需要一致。');
      return;
    }
    setBusy(true);
    setFeedback('');
    try {
      const user = await api<Account>(`/auth/${register ? 'register' : 'login'}`, {
        method: 'POST', body: {
          channel, identifier, method: mode === 'code' ? 'code' : 'password', password,
          code: data.get('code'), displayName: data.get('displayName'),
        },
      });
      setUser(user);
      router.replace(nextPath ?? (register ? '/profile' : '/'));
    } catch (error) {
      setFeedback((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="inner-page">
      <div className="auth-layout">
        <aside className="auth-feature" aria-label="SoraPlay">
          <img src={heroArtwork} alt="" />
          <div>
            <span className="brand-mark"><Film size={21} /></span>
            <h2>你的 SoraPlay 空间</h2>
            <p>收藏喜欢的影像，接着看未看完的视频。</p>
            <Link href="/watch/spring-beyond">观看春之彼方 <ArrowUpRight size={15} /></Link>
          </div>
        </aside>
        <div className="panel auth-panel">
          <header className="page-heading"><h1>{action}</h1></header>
          <div className="auth-modes" role="group" aria-label={`${action}方式`}>
            <button type="button" aria-pressed={mode === 'phone'} disabled={locked} onClick={() => chooseMode('phone')}>{register ? '手机号注册' : '手机号密码'}</button>
            <button type="button" aria-pressed={mode === 'email'} disabled={locked} onClick={() => chooseMode('email')}>{register ? '邮箱注册' : '邮箱密码'}</button>
            {!register && <button type="button" aria-pressed={mode === 'code'} disabled={locked} onClick={() => chooseMode('code')}>验证码登录</button>}
          </div>
          <form method="post" className="stack-form" onSubmit={submit}>
            {register && <label>昵称<input name="displayName" autoComplete="nickname" required maxLength={40} placeholder="输入昵称" disabled={locked} /></label>}
            <label>{channel === 'phone' ? '手机号' : '邮箱'}
              <input ref={contactInput} name="identifier" type={channel === 'phone' ? 'tel' : 'email'}
                autoComplete={register ? (channel === 'phone' ? 'tel' : 'email') : 'username'}
                placeholder={channel === 'phone' ? '输入手机号，例如 +86 13800138000' : 'name@example.com'}
                required maxLength={channel === 'phone' ? 30 : 254} disabled={locked} value={identifier}
                onChange={(event) => { setIdentifier(event.target.value); setFeedback(''); }} />
            </label>
            {needsCode && <div className="auth-code-row">
              <label>{channel === 'phone' ? '短信验证码' : '邮箱验证码'}
                <input key={contactKey} name="code" type="text" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required disabled={locked} placeholder="输入 6 位验证码" />
              </label>
              <button type="button" className="button button-subtle" disabled={locked || wait > 0} onClick={() => void sendCode()}>
                {sending ? '发送中…' : wait ? `${wait} 秒后重发` : '发送验证码'}
              </button>
            </div>}
            {register && codeStatus && <p className="auth-code-status" role="status">{codeStatus}</p>}
            {mode !== 'code' && <div className="auth-password">
              <label>密码<input name="password" type={visible ? 'text' : 'password'} autoComplete={register ? 'new-password' : 'current-password'} required minLength={register ? 8 : undefined} maxLength={128} disabled={locked} placeholder={register ? '至少 8 个字符' : '输入密码'}
                value={password} onChange={(event) => setPassword(event.target.value)} /></label>
              <button type="button" className="icon-button" aria-label={visible ? '隐藏密码' : '显示密码'} disabled={locked} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={18} /> : <Eye size={18} />}</button>
            </div>}
            {register && <label>确认密码<input key={mode} name="confirmation" type={visible ? 'text' : 'password'} autoComplete="new-password" required maxLength={128} disabled={locked} /></label>}
            <button className="button button-primary" type="submit" disabled={locked}>{busy ? `${action}中…` : action}<ArrowUpRight size={17} /></button>
            {register && feedback && <p className="form-status" role="alert">{feedback}</p>}
            {!register && <div className="auth-login-feedback">
              <p className="form-status" role="alert">{feedback}</p>
              <p className="auth-code-status" role="status">{feedback ? '' : codeStatus}</p>
            </div>}
          </form>
          {testAccount && <div className="auth-test-account">
            <strong>本地测试账号</strong>
            <span>手机号 <code>{testAccount.phone}</code></span>
            <span>密码 <code>{testAccount.password}</code></span>
          </div>}
          <p className="auth-switch">
            {register ? '已有账户？' : '还没有账户？'} <Link href={authPage(register ? '/login' : '/register', nextPath)}>{register ? '去登录' : '去注册'}</Link>
            {!register && <>　<Link href={authPage('/forgot-password', nextPath, channel)}>忘记密码</Link></>}
          </p>
        </div>
      </div>
    </section>
  );
}
