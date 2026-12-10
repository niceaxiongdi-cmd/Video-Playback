'use client';

import type { Account } from '@platform/shared';
import { ArrowLeft, Camera, ChevronRight, LogOut, Shield, UserRound } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { AccountAvatar } from '@/components/account-avatar';
import { useAccount } from '@/lib/account';
import { api } from '@/lib/api';
import { maskPhone, prepareAvatar } from '@/lib/profile-details';
import avatarStyles from './account-avatar.module.css';
import { FollowPrivacy } from './social';
import { ConfirmAction } from './confirm-action';

export function ProfileEdit() {
  const { user } = useAccount();
  return user && <section className="inner-page phone-settings">
    <Link className="text-link phone-back" href="/profile"><ArrowLeft size={16} aria-hidden="true" />返回我的主页</Link>
    <ProfileEditor key={user.id} user={user} />
  </section>;
}

function ProfileEditor({ user }: { user: Account }) {
  const { setUser } = useAccount();
  const router = useRouter();
  const [displayName, setDisplayName] = useState(user.displayName);
  const [bio, setBio] = useState(user.bio ?? '');
  const [avatar, setAvatar] = useState<string | null>();
  const [busy, setBusy] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const locked = busy || preparing;
  const preview = avatar ? `data:image/jpeg;base64,${avatar}` : avatar === undefined ? user.avatarUrl : null;
  const dirty = displayName.trim() !== user.displayName || bio.trim() !== (user.bio ?? '') || avatar !== undefined;

  async function pickAvatar(file: File) {
    setPreparing(true);
    setError('');
    try { setAvatar(await prepareAvatar(file)); }
    catch (cause) { setError((cause as Error).message); }
    finally { setPreparing(false); }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked || !displayName.trim()) return;
    setBusy(true);
    setError('');
    try {
      if (dirty) {
        const updated = await api<Account>('/auth/me', { method: 'PATCH', body: { displayName, bio, avatar } });
        setUser(updated);
      }
      router.replace('/profile');
    } catch (cause) {
      setError((cause as Error).message);
      setBusy(false);
    }
  }

  return (
    <form className="panel stack-form account-settings-card" aria-labelledby="profile-settings-title" onSubmit={save}>
      <h1 className="account-settings-heading" id="profile-settings-title"><UserRound size={20} aria-hidden="true" />修改个人资料</h1>
      <div className="account-photo">
        <AccountAvatar className={`account-photo-preview ${avatarStyles.preview}`} src={preview} name={displayName} label="头像预览" />
        <div>
          <div className="form-actions">
            <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void pickAvatar(file);
            }} />
            <button type="button" className="button button-subtle" disabled={locked} onClick={() => fileInput.current?.click()}>
              <Camera size={16} aria-hidden="true" />{preparing ? '处理中…' : '更换头像'}
            </button>
            {(user.avatarUrl || avatar) && avatar !== null && <button type="button" className="button button-subtle" disabled={locked} onClick={() => { setAvatar(user.avatarUrl ? null : undefined); setError(''); }}>恢复默认</button>}
          </div>
          <p>支持 JPG、PNG、WebP，最大 10 MB。</p>
        </div>
      </div>
      <label>昵称<input name="nickname" value={displayName} onChange={(event) => setDisplayName(event.target.value)} maxLength={40} required disabled={locked} /></label>
      <label>个性签名
        <textarea name="bio" value={bio} onChange={(event) => setBio(event.target.value)} maxLength={160} rows={3} placeholder="写一句介绍自己的话" disabled={locked} />
        <span className="account-bio-count">{bio.length} / 160</span>
      </label>
      <div className="form-actions"><button className="button button-primary" type="submit" disabled={locked || !displayName.trim()}>{busy ? '保存中…' : '保存资料'}</button></div>
      {error && <p className="form-status" role="alert">{error}</p>}
    </form>
  );
}

export function AccountSecurity({ user }: { user: Account }) {
  const { logout } = useAccount();
  const router = useRouter();
  const [confirmingClose, setConfirmingClose] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function signOut() {
    setBusy(true);
    setError('');
    try { await logout(); }
    catch (cause) { setError((cause as Error).message); setBusy(false); }
  }

  return (
    <section className="panel account-settings-card account-security" aria-labelledby="account-security-title">
      <h2 className="account-settings-heading" id="account-security-title"><Shield size={20} aria-hidden="true" />账号安全</h2>
      <div className="account-security-row">
        <div><strong>绑定手机</strong><p>{user.phone ? maskPhone(user.phone) : '未绑定'}</p></div>
        {user.phone ? <Link className="text-link" href="/profile/phone" aria-label="去换绑手机号">去换绑 <ChevronRight size={15} aria-hidden="true" /></Link>
          : <Link className="text-link" href="/profile/bind/phone" aria-label="去绑定手机">去绑定 <ChevronRight size={15} aria-hidden="true" /></Link>}
      </div>
      <div className="account-security-row">
        <div><strong>绑定邮箱</strong><p>{user.email || '未绑定'}</p></div>
        {user.email ? <Link className="text-link" href="/profile/email" aria-label="去换绑邮箱">去换绑 <ChevronRight size={15} aria-hidden="true" /></Link>
          : <Link className="text-link" href="/profile/bind/email" aria-label="去绑定邮箱">去绑定 <ChevronRight size={15} aria-hidden="true" /></Link>}
      </div>
      <FollowPrivacy key={user.id} user={user} />
      <div className="form-actions">
        <button className="button button-subtle" type="button" disabled={busy} onClick={() => void signOut()}><LogOut size={16} aria-hidden="true" />{busy ? '退出中…' : '退出登录'}</button>
        <button className="button button-subtle danger-text" type="button" onClick={() => setConfirmingClose(true)}>注销账号</button>
      </div>
      <ConfirmAction open={confirmingClose} onClose={() => setConfirmingClose(false)} onConfirm={() => {
        setConfirmingClose(false);
        router.push('/profile/close');
      }} title="注销账号" description="请先验证当前账号绑定的手机号或邮箱。验证后会再次请你确认。" label="前往验证" />
      {error && <p className="form-status" role="alert">{error}</p>}
    </section>
  );
}
