'use client';

import Link from 'next/link';
import { Bookmark, FileVideo, History, House, Pencil, Plus, Settings, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Account, VideoRecord } from '@platform/shared';
import { VideoCard, VideoGrid } from '@/components/video-card';
import { animeVideos, catalogVideo, mascotArtwork, type Video, videoStateLabels, videos } from '@/lib/catalog';
import { draftLabels, removeHistory, useLibrary } from '@/lib/local-library';
import { useAccount } from '@/lib/account';
import { api } from '@/lib/api';

const tabs = [
  { id: 'home', label: '我的主页', icon: House },
  { id: 'drafts', label: '我的投稿', icon: FileVideo },
  { id: 'favorites', label: '我的收藏', icon: Bookmark },
  { id: 'history', label: '观看历史', icon: History },
  { id: 'account', label: '账号设置', icon: Settings },
] as const;

export type ProfileTab = (typeof tabs)[number]['id'];

function ProfileSettings() {
  const { user, setUser, loading, error } = useAccount();
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);

  if (loading) return <p role="status">正在加载账户…</p>;
  if (!user) {
    return <div className="empty-state"><p>{error || '登录后可编辑昵称。'}</p><Link className="button button-primary" href="/login">去登录</Link></div>;
  }

  return (
    <form className="panel stack-form profile-settings" onSubmit={async (event) => {
      event.preventDefault();
      const displayName = new FormData(event.currentTarget).get('nickname');
      setBusy(true);
      try {
        setUser(await api<Account>('/auth/me', { method: 'PATCH', body: { displayName } }));
        setFeedback('昵称已保存。');
      } catch (cause) { setFeedback((cause as Error).message); }
      finally { setBusy(false); }
    }}>
      {user.phone && <label>手机号<input value={user.phone} readOnly /></label>}
      {user.email && <label>邮箱<input value={user.email} readOnly /></label>}
      <label>昵称<input name="nickname" defaultValue={user.displayName} maxLength={40} required disabled={busy} /></label>
      <div className="form-actions">
        <button className="button button-primary" type="submit" disabled={busy}>保存资料</button>
        <button className="button button-subtle" type="button" disabled={busy} onClick={async () => {
          setBusy(true);
          try { await api('/auth/logout', { method: 'POST' }); setUser(null); }
          catch (cause) { setFeedback((cause as Error).message); }
          finally { setBusy(false); }
        }}>退出登录</button>
      </div>
      {feedback && <p role="status" className="form-status">{feedback}</p>}
    </form>
  );
}

function Works({ userId, overview }: { userId?: string; overview: boolean }) {
  const { drafts } = useLibrary();
  const { loading: accountLoading, error: accountError } = useAccount();
  const [works, setWorks] = useState<VideoRecord[]>();
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState<string>();

  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    api<VideoRecord[]>('/videos/mine', { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) setWorks(result);
    }).catch((cause: Error) => {
      if (!controller.signal.aborted) setError(cause.message);
    });
    return () => controller.abort();
  }, [userId]);

  async function remove(work: VideoRecord) {
    if (deleting || !window.confirm(`删除「${work.title}」？删除后该作品将从站内下架。`)) return;
    setDeleting(work.id);
    setError('');
    try {
      await api(`/videos/${encodeURIComponent(work.id)}`, { method: 'DELETE' });
      setWorks((items) => items?.filter((item) => item.id !== work.id));
    } catch (cause) { setError((cause as Error).message); }
    finally { setDeleting(undefined); }
  }

  if (overview) {
    const uploaded = works?.filter((work) => work.status === 'PUBLISHED').map(catalogVideo) ?? [];
    return <>
      <div className="section-heading"><h2>我的投稿{works && `（${works.length}）`}</h2><Link className="text-link" href="/profile?tab=drafts">管理投稿</Link></div>
      {uploaded.length ? <VideoGrid videos={uploaded.slice(0, 4)} /> : <div className="empty-state">
        <p>{accountLoading || (userId && !works && !error) ? '正在加载作品…' : error || accountError || (userId ? '已发布的作品将显示在这里。' : '登录后可查看和管理你的投稿。')}</p>
        {!accountLoading && <Link className="button button-subtle" href={userId ? '/upload' : '/login'}>{userId ? '上传视频' : '去登录'}</Link>}
      </div>}
      {!uploaded.length && <><div className="section-heading profile-recommendations"><h2>推荐观看</h2></div><VideoGrid videos={animeVideos.slice(0, 4)} /></>}
    </>;
  }

  return <>
    <div className="section-heading"><h2>视频作品</h2><Link className="button button-primary" href="/upload"><Plus size={16} /> 新建作品</Link></div>
    {accountLoading || (userId && !works && !error) ? <p role="status">正在加载作品…</p> : null}
    {(error || accountError) && <p className="form-status" role="alert">{error || accountError}</p>}
    {!accountLoading && !userId && !accountError && <p className="empty-state">登录后可查看账户下的视频作品。 <Link className="text-link" href="/login">去登录</Link></p>}
    {works && (works.length ? <ul className="draft-list">
      {works.map((work) => <li className="panel" key={work.id}>
        <FileVideo size={22} />
        <div className="draft-summary"><strong>{work.title}</strong><p>{[work.category, work.sourceName, ...work.tags].filter(Boolean).join(' · ')}</p></div>
        <span className="service-badge" data-state={work.status === 'PUBLISHED' ? 'up' : undefined}>{videoStateLabels[work.status]}</span>
        {(work.status === 'DRAFT' || work.status === 'REJECTED') && <Link className="button button-subtle" href={`/upload?draft=${work.id}`}><Pencil size={14} /> 编辑</Link>}
        {work.status === 'PUBLISHED' && <Link className="button button-subtle" href={`/watch/${work.id}`}>播放</Link>}
        <button className="button button-subtle" type="button" disabled={Boolean(deleting)} onClick={() => void remove(work)}>{deleting === work.id ? '删除中…' : '删除'}</button>
      </li>)}
    </ul> : <p className="empty-state">保存草稿或提交审核后，作品会显示在这里。</p>)}
    {drafts.length > 0 && <>
      <div className="section-heading"><h2>本机草稿</h2></div>
      <ul className="draft-list">{drafts.map((draft) => <li className="panel" key={draft.id}>
        <FileVideo size={22} />
        <div className="draft-summary"><strong>{draft.title}</strong><p>{draft.category} · {draft.fileName}</p></div>
        <span className="service-badge">{draftLabels[draft.status]}</span>
        <Link className="button button-subtle" href={`/upload?draft=${encodeURIComponent(draft.id)}`}><Pencil size={14} /> 继续编辑</Link>
      </li>)}</ul>
    </>}
  </>;
}

export function ProfileContent({ tab, published }: { tab: ProfileTab; published: Video[] }) {
  const { favorites, history } = useLibrary();
  const { user } = useAccount();
  const [feedback, setFeedback] = useState('');
  const catalog = [...published, ...videos];
  const savedVideos = favorites.toReversed().flatMap((id) => catalog.filter((video) => video.id === id));
  const historyVideos = catalog.filter((video) => history[video.id]).sort((a, b) => history[b.id].viewedAt - history[a.id].viewedAt);

  return (
    <div className="panel profile-hub">
      <div className="profile-sky" aria-hidden="true" />
      <div className="profile-banner">
        <img className="profile-avatar" src={mascotArtwork} alt="" width={104} height={104} />
        <div className="profile-identity"><h1>{user?.displayName ?? '访客'}</h1><p>{user ? '个人中心' : '登录后管理你的作品与账户'}</p></div>
        <dl className="profile-statistics">
          <div><dt>收藏</dt><dd>{favorites.length}</dd></div><div><dt>观看记录</dt><dd>{Object.keys(history).length}</dd></div>
        </dl>
        <Link className="button button-subtle profile-top-action" href={user ? '/profile?tab=account' : '/login'}><Settings size={16} />{user ? '编辑资料' : '登录'}</Link>
      </div>
      <nav className="tab-row" aria-label="个人中心">
        {tabs.map(({ id, label, icon: Icon }) => <Link key={id} href={id === 'home' ? '/profile' : `/profile?tab=${id}`} aria-current={tab === id ? 'page' : undefined}><Icon size={17} /> {label}</Link>)}
      </nav>
      <div className="profile-body">
      {tab === 'favorites' && (savedVideos.length ? <VideoGrid videos={savedVideos} /> : <div className="empty-state"><p>你收藏的视频会出现在这里。</p><Link className="button button-subtle" href="/">发现视频</Link></div>)}
      {tab === 'history' && (historyVideos.length ? (
        <div className="video-grid">
          {historyVideos.map((video) => {
            const progress = history[video.id];
            const seconds = Math.floor(progress.position);
            return (
              <div key={video.id} className="history-entry">
                <VideoCard video={video} play />
                <div className="history-actions">
                  <span>{progress.completed ? '已看完' : `观看至 ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`}</span>
                  <button type="button" className="icon-button" aria-label={`移除 ${video.title} 的观看记录`} onClick={() => setFeedback(removeHistory(video.id) ? '已移除观看记录。' : '浏览器无法更新观看记录。')}><X size={15} /></button>
                </div>
                {progress.duration && <progress aria-label="观看进度" max={progress.duration} value={progress.completed ? progress.duration : progress.position} />}
              </div>
            );
          })}
        </div>
      ) : <div className="empty-state"><p>播放样片后，可在这里继续观看。</p><Link className="button button-subtle" href="/watch/polar-night">试播本地样片</Link></div>)}
      {(tab === 'drafts' || tab === 'home') && <Works key={user?.id ?? 'guest'} userId={user?.id} overview={tab === 'home'} />}
      {tab === 'account' && <ProfileSettings key={user?.id ?? 'guest'} />}
      {feedback && <p role="status" className="form-status">{feedback}</p>}
      </div>
    </div>
  );
}
