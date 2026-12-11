'use client';

import type { Account, ConnectionPage, PageResult, PublicUser, VideoRecord } from '@platform/shared';
import { ArrowLeft, Check, MessageCircle, UserPlus } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { useAccount } from '@/lib/account';
import { accountStatusText } from '@/lib/account-status';
import { api } from '@/lib/api';
import { authPage } from '@/lib/auth-navigation';
import { catalogVideo } from '@/lib/catalog';
import { AccountAvatar } from './account-avatar';
import { VideoCard } from './video-card';
import avatarStyles from './account-avatar.module.css';
import styles from './social.module.css';

function FollowButton({ profile, changed }: { profile: PublicUser; changed?: (profile: PublicUser) => void }) {
  const { user, setUser } = useAccount();
  const pathname = usePathname();
  const searchParams = useSearchParams().toString();
  const [followed, setFollowed] = useState(profile.followed);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (user?.uid === profile.uid || profile.status !== 'ACTIVE') return null;
  const content = followed ? <><Check size={16} aria-hidden="true" />已关注</> : <><UserPlus size={16} aria-hidden="true" />关注</>;
  if (!user) return <Link className="button button-subtle" href={authPage('/login', searchParams ? `${pathname}?${searchParams}` : pathname)}>{content}</Link>;

  async function toggle() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const next = await api<PublicUser>(`/users/${profile.uid}/follow`, { method: 'PATCH', body: { following: !followed } });
      setFollowed(next.followed);
      changed?.(next);
      const viewer = await api<{ user: Account | null }>('/auth/me').catch(() => undefined);
      if (viewer?.user && viewer.user.id === user?.id) setUser(viewer.user);
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  return <div className={styles.followAction}>
    <button className={`button ${followed ? 'button-subtle' : 'button-primary'}`} type="button" onClick={() => void toggle()}
      aria-pressed={followed} aria-label={`${followed ? '取消关注' : '关注'}${profile.displayName}`} disabled={busy}>{content}</button>
    {error && <p className="form-status" role="alert">{error}</p>}
  </div>;
}

function UserRows({ items, showCounts = false }: { items: PublicUser[]; showCounts?: boolean }) {
  return <ul className={styles.personList}>{items.map((profile) => <li key={profile.uid}>
    <Link className={styles.person} href={`/users/${profile.uid}`}>
      <AccountAvatar className={styles.smallAvatar} name={profile.displayName} src={profile.avatarUrl} />
      <span><strong>{profile.displayName}</strong>{showCounts && <small>UID {profile.uid} · {accountStatusText[profile.status] || `${profile.followerCount} 粉丝`}</small>}</span>
    </Link>
    <FollowButton key={String(profile.followed)} profile={profile} />
  </li>)}</ul>;
}

export function ConnectionStatistics({ profile }: { profile: Pick<PublicUser, 'uid' | 'followingCount' | 'followerCount'> }) {
  return <>
    <div className={styles.stat}><dt><Link href={`/users/${profile.uid}/connections?kind=following`} aria-label={`关注列表，${profile.followingCount} 人`}>关注</Link></dt><dd>{profile.followingCount}</dd></div>
    <div className={styles.stat}><dt><Link href={`/users/${profile.uid}/connections?kind=followers`} aria-label={`粉丝列表，${profile.followerCount} 人`}>粉丝</Link></dt><dd>{profile.followerCount}</dd></div>
  </>;
}

function useUserResource<T>(path: string) {
  const { user, loading } = useAccount();
  const [result, setResult] = useState<{ path: string; viewer?: string; value?: T; error?: string }>();
  useEffect(() => {
    if (loading) return;
    const controller = new AbortController();
    api<T>(path, { signal: controller.signal }).then((value) => {
      if (!controller.signal.aborted) setResult({ path, viewer: user?.id, value });
    }).catch((cause: Error) => { if (!controller.signal.aborted) setResult({ path, viewer: user?.id, error: cause.message }); });
    return () => controller.abort();
  }, [path, user?.id, loading]);
  return !loading && result?.path === path && result.viewer === user?.id ? result : undefined;
}

function ResultPages({ page, more, navigate }: { page: number; more: boolean; navigate: (page: number) => void }) {
  if (page === 1 && !more) return null;
  return <div className="form-actions">
    <button className="button button-subtle" type="button" disabled={page === 1} onClick={() => navigate(page - 1)}>上一页</button>
    <span>第 {page} 页</span>
    <button className="button button-subtle" type="button" disabled={!more} onClick={() => navigate(page + 1)}>下一页</button>
  </div>;
}

export function UserSearchResults({ query, match }: { query: string; match?: 'name' | 'uid' }) {
  const [page, setPage] = useState(1);
  const params = new URLSearchParams({ q: query, page: String(page), limit: '6' });
  if (match) params.set('match', match);
  const result = useUserResource<PageResult<PublicUser>>(`/users/search?${params}`);
  return <section className={`panel ${styles.people}`} aria-label="用户搜索结果">
    <h2>用户{result?.value ? `（${result.value.total}）` : ''}</h2>
    {result?.error ? <p role="alert">{result.error}</p> : !result?.value ? <p role="status">正在搜索用户…</p> : <>
      {result.value.items.length ? <UserRows items={result.value.items} showCounts /> : <p className="muted">未找到匹配的用户。</p>}
      <ResultPages page={page} more={page * result.value.pageSize < result.value.total} navigate={setPage} />
    </>}
  </section>;
}

export function ExactUserResult({ query }: { query: string }) {
  const params = new URLSearchParams({ q: query });
  const result = useUserResource<{ match: { user: PublicUser; videos: VideoRecord[] } | null }>(`/users/search/exact?${params}`);
  if (!result?.value?.match) return null;
  const { user, videos } = result.value.match;
  return <section className={`panel ${styles.people}`} aria-label="匹配的用户">
    <UserRows items={[user]} showCounts />
    {videos.length > 0 && <>
      <h2 className={styles.recentHeading}>最近发布</h2>
      <div className={styles.recentVideos}>
        {videos.map((video) => <VideoCard key={video.id} video={catalogVideo(video)} />)}
      </div>
    </>}
  </section>;
}

export function PublicProfile({ uid }: { uid: string }) {
  const { user } = useAccount();
  const result = useUserResource<PublicUser>(`/users/${uid}`);
  const [updated, setUpdated] = useState<PublicUser>();
  const profile = updated ?? result?.value;
  return <section className="inner-page">
    {!profile ? <p className="empty-state" role={result?.error ? 'alert' : 'status'}>{result?.error ?? '正在加载用户资料…'}</p> :
      <div className="panel profile-hub">
        <div className="profile-sky" aria-hidden="true" />
        <div className="profile-banner">
          <AccountAvatar className={`profile-avatar ${avatarStyles.profile}`} name={profile.displayName} src={profile.avatarUrl} />
          <div className="profile-identity"><h1>{profile.displayName} <small className={styles.uid}>UID {profile.uid}</small></h1><p>{accountStatusText[profile.status] || profile.bio || '个人主页'}</p></div>
          {profile.status === 'ACTIVE' && <dl className="profile-statistics"><ConnectionStatistics profile={profile} /></dl>}
        </div>
        {profile.status === 'ACTIVE' && <div className={`profile-body ${styles.people}`}>
          <div className="form-actions">
            {user?.uid === uid ? <Link className="button button-subtle" href="/profile">我的主页</Link> : <>
              <FollowButton key={String(profile.followed)} profile={profile} changed={setUpdated} />
              <Link className="button button-subtle" href={`/messages?uid=${uid}`}><MessageCircle size={17} aria-hidden="true" />发消息</Link>
            </>}
          </div>
          <h2>个人资料</h2><p>UID {profile.uid}</p><p>{profile.bio || '暂无个性签名。'}</p>
        </div>}
      </div>}
  </section>;
}

export function UserConnections({ uid, kind }: { uid: string; kind: 'following' | 'followers' }) {
  const { user } = useAccount();
  const [page, setPage] = useState(1);
  const result = useUserResource<ConnectionPage>(`/users/${uid}/connections?kind=${kind}&page=${page}`);
  const label = kind === 'following' ? '关注' : '粉丝';
  return <section className="inner-page">
    <Link className="text-link phone-back" href={user?.uid === uid ? '/profile' : `/users/${uid}`}><ArrowLeft size={16} aria-hidden="true" />返回个人主页</Link>
    <div className={`panel ${styles.people}`}>
      <h1>{label}列表</h1>
      <nav className="form-actions" aria-label="关注和粉丝列表">
        <Link className={`button ${kind === 'following' ? 'button-primary' : 'button-subtle'}`} href={`/users/${uid}/connections?kind=following`} aria-current={kind === 'following' ? 'page' : undefined}>关注</Link>
        <Link className={`button ${kind === 'followers' ? 'button-primary' : 'button-subtle'}`} href={`/users/${uid}/connections?kind=followers`} aria-current={kind === 'followers' ? 'page' : undefined}>粉丝</Link>
      </nav>
      {result?.error ? <p role="alert">{result.error}</p> : !result?.value ? <p role="status">正在加载列表…</p> : result.value.hidden
        ? <p className="empty-state">该用户已隐藏{label}列表。</p> : <>
          {result.value.items.length ? <UserRows items={result.value.items} /> : <p className="empty-state">暂无{label}。</p>}
          <ResultPages page={page} more={page * result.value.pageSize < result.value.total} navigate={setPage} />
        </>}
    </div>
  </section>;
}

export function FollowPrivacy({ user }: { user: Account }) {
  const { setUser } = useAccount();
  const [showFollowing, setFollowing] = useState(user.showFollowing);
  const [showFollowers, setFollowers] = useState(user.showFollowers);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setStatus('');
    setError('');
    try {
      setUser(await api<Account>('/auth/me', { method: 'PATCH', body: { showFollowing, showFollowers } }));
      setStatus('列表公开设置已保存。');
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  return <form className={styles.privacy} method="post" onSubmit={save}>
    <fieldset disabled={busy}>
      <legend>列表公开设置</legend>
      <label><input type="checkbox" checked={showFollowing} onChange={(event) => setFollowing(event.target.checked)} />公开关注列表</label>
      <label><input type="checkbox" checked={showFollowers} onChange={(event) => setFollowers(event.target.checked)} />公开粉丝列表</label>
    </fieldset>
    <button className="button button-subtle" type="submit" disabled={busy || (showFollowing === user.showFollowing && showFollowers === user.showFollowers)}>保存公开设置</button>
    {status && <p role="status">{status}</p>}{error && <p className="form-status" role="alert">{error}</p>}
  </form>;
}
