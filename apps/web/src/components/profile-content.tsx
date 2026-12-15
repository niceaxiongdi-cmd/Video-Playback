'use client';

import Link from 'next/link';
import { Bookmark, FileVideo, History, House, Pencil, Plus, Settings, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { VideoRecord } from '@platform/shared';
import { rejectedVideoMessage } from '@platform/shared/video-review.js';
import { AccountAvatar } from '@/components/account-avatar';
import { AccountSecurity } from '@/components/profile-settings';
import { VideoCard, VideoGrid } from '@/components/video-card';
import { catalogVideo, openFilmVideos, type Video, videoStateLabels, videos } from '@/lib/catalog';
import { draftLabels, markHistoryOwner, removeHistory, useLibrary } from '@/lib/local-library';
import { useAccount } from '@/lib/account';
import { api } from '@/lib/api';
import { useReviewUpdates } from '@/lib/message-connection';
import { useFavoriteFolders } from '@/lib/use-favorite-folders';
import { ProfileFavoriteFolders } from './profile-favorite-folders';
import avatarStyles from './account-avatar.module.css';
import { ConnectionStatistics } from './social';
import styles from './social.module.css';

const tabs = [
  { id: 'home', label: '我的主页', icon: House },
  { id: 'drafts', label: '我的投稿', icon: FileVideo },
  { id: 'favorites', label: '我的收藏', icon: Bookmark },
  { id: 'history', label: '观看历史', icon: History },
  { id: 'account', label: '账号设置', icon: Settings },
] as const;

export type ProfileTab = (typeof tabs)[number]['id'];

function Works({ userId, overview }: { userId?: string; overview: boolean }) {
  const { drafts } = useLibrary();
  const { loading: accountLoading, error: accountError } = useAccount();
  const [works, setWorks] = useState<VideoRecord[]>();
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState<string>();
  const { connected, revision } = useReviewUpdates(userId, true);

  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    api<VideoRecord[]>('/videos/mine', { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) {
        setWorks(result);
        setError('');
      }
    }).catch((cause: Error) => {
      if (!controller.signal.aborted) setError(cause.message);
    });
    return () => controller.abort();
  }, [userId, connected, revision]);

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
      {!uploaded.length && <><div className="section-heading profile-recommendations"><h2>推荐观看</h2></div><VideoGrid videos={openFilmVideos.slice(0, 4)} /></>}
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
        <div className="draft-summary">
          <strong>{work.title}</strong>
          <p>{[work.category, work.sourceName, ...work.tags].filter(Boolean).join(' · ')}</p>
          {work.status === 'REJECTED' && <p className="form-status" data-error="true">{rejectedVideoMessage}</p>}
        </div>
        <span className="service-badge" data-state={work.status === 'PUBLISHED' ? 'up' : work.status === 'REJECTED' ? 'down' : undefined}>{work.status === 'REJECTED' ? '视频上传失败' : videoStateLabels[work.status]}</span>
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
  const { history } = useLibrary();
  const favoriteLibrary = useFavoriteFolders();
  const { user } = useAccount();
  const [feedback, setFeedback] = useState('');
  const catalog = [...published, ...videos];
  const savedCount = favoriteLibrary.folders ? new Set(favoriteLibrary.folders.flatMap((folder) => folder.videoIds)).size : '—';
  const [importing, setImporting] = useState(false);
  const legacy = Object.entries(history).filter(([, entry]) => entry.ownerId === undefined);
  async function importHistory() {
    if (!user || importing) return;
    setImporting(true);
    const done: [string, number][] = [];
    try {
      for (const [id, entry] of legacy) {
        try {
          await api('/videos/' + encodeURIComponent(id) + '/progress', { method: 'POST', body: {
            expectedViewer: user.id, viewedAt: entry.viewedAt,
            positionMs: Math.round((entry.completed ? entry.duration ?? entry.position : entry.position) * 1000),
          } });
          done.push([id, entry.viewedAt]);
        } catch { /* Leave this record unclaimed for a later retry. */ }
      }
      const saved = markHistoryOwner(done, user.id);
      const remaining = legacy.length - done.length;
      setFeedback(!saved ? '已完成请求，但本机无法保存导入状态。' :
        '已同步 ' + done.length + ' 条记录。' + (remaining ? '还有 ' + remaining + ' 条未同步，可重试。' : ''));
    } finally { setImporting(false); }
  }
  const historyVideos = catalog.filter((video) => history[video.id] && (!history[video.id].ownerId || history[video.id].ownerId === user?.id)).sort((a, b) => history[b.id].viewedAt - history[a.id].viewedAt);

  return (
    <div className="panel profile-hub">
      <div className="profile-sky" aria-hidden="true" />
      <div className="profile-banner">
        <AccountAvatar className={`profile-avatar ${avatarStyles.profile}`} src={user?.avatarUrl} name={user?.displayName} />
        <div className="profile-identity"><h1>{user?.displayName ?? '访客'} {user && <small className={styles.uid}>UID {user.uid}</small>}</h1><p>{user ? (user.bio || '个人中心') : '登录后管理你的作品与账户'}</p></div>
        <dl className="profile-statistics">
          {user && <ConnectionStatistics profile={user} />}
          <div><dt>收藏</dt><dd>{savedCount}</dd></div><div><dt>观看记录</dt><dd>{historyVideos.length}</dd></div>
        </dl>
      </div>
      <nav className="tab-row" aria-label="个人中心">
        {tabs.map(({ id, label, icon: Icon }) => <Link key={id} href={id === 'home' ? '/profile' : `/profile?tab=${id}`} aria-current={tab === id ? 'page' : undefined}><Icon size={17} /> {label}</Link>)}
      </nav>
      <div className="profile-body">
      {tab === 'home' && user && <section className="panel profile-summary" aria-labelledby="profile-summary-title">
        <div className="section-heading">
          <h2 id="profile-summary-title">个人资料</h2>
          <Link className="button button-subtle" href="/profile/edit"><Pencil size={16} aria-hidden="true" />修改资料</Link>
        </div>
        <dl>
          <div><dt>昵称</dt><dd>{user.displayName}</dd></div>
          <div><dt>UID</dt><dd>{user.uid}</dd></div>
          <div><dt>个性签名</dt><dd>{user.bio || '还没有填写个性签名。'}</dd></div>
        </dl>
      </section>}
      {tab === 'favorites' && <ProfileFavoriteFolders catalog={catalog} folders={favoriteLibrary.folders} error={favoriteLibrary.error} retry={favoriteLibrary.retry} />}
      {tab === 'history' && user && legacy.length > 0 && <div className="form-actions">
        <button type="button" className="button button-primary" disabled={importing} onClick={importHistory}>
          {importing ? '正在导入…' : '导入旧版观看历史（' + legacy.length + '）'}
        </button>
        <small className="muted">同步到 {user.displayName}（UID {user.uid}），保留账号中已有的进度。</small>
      </div>}
      {tab === 'history' && (historyVideos.length ? (
        <div className="video-grid">
          {historyVideos.map((video) => {
            const progress = history[video.id];
            const seconds = Math.floor(progress.position);
            return (
              <div key={video.id} className="history-entry">
                <VideoCard video={video} progress={progress} />
                <div className="history-actions">
                  <span>{progress.completed ? '已看完' : `观看至 ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`}</span>
                  <button type="button" disabled={importing} className="icon-button" aria-label={`移除 ${video.title} 的观看记录`} onClick={async () => {
                    try {
                      if (user && progress.ownerId === user.id) await api('/videos/' + video.id + '/progress', { method: 'POST', body: { positionMs: null, expectedViewer: user.id } });
                      setFeedback(removeHistory(video.id) ? '已移除观看记录。' : '浏览器无法更新观看记录。');
                    } catch { setFeedback('移除失败，请重试。'); }
                  }}><X size={15} /></button>
                </div>
              </div>
            );
          })}
        </div>
      ) : <div className="empty-state"><p>观看过的视频会出现在这里。</p><Link className="button button-subtle" href="/">发现视频</Link></div>)}
      {(tab === 'drafts' || tab === 'home') && <Works key={user?.id ?? 'guest'} userId={user?.id} overview={tab === 'home'} />}
      {tab === 'account' && user && <AccountSecurity key={user.id} user={user} />}
      {feedback && <p role="status" className="form-status">{feedback}</p>}
      </div>
    </div>
  );
}
