'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, ClipboardList, Film, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { VideoRecord, VideoState } from '@platform/shared';
import { isAdministrator } from '@platform/shared/account-role.js';
import { useAccount } from '@/lib/account';
import { api } from '@/lib/api';
import { videos, videoStateLabels } from '@/lib/catalog';
import { AdminStatus } from './admin-status';
import { AdminUsers } from './admin-users';

const panels = [
  { id: 'overview', label: '概览' },
  { id: 'review', label: '作品审核' },
  { id: 'catalog', label: '视频清单' },
  { id: 'users', label: '账号管理' },
] as const;

export type AdminTab = (typeof panels)[number]['id'];

function VideoQueue({ tab, records, refresh }: { tab: AdminTab; records: VideoRecord[]; refresh: () => Promise<void> }) {
  const router = useRouter();
  const [filter, setFilter] = useState<VideoState | 'all'>('READY');
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const published = records.filter((record) => record.status === 'PUBLISHED');
  const pending = records.filter((record) => record.status === 'READY');
  const entries = filter === 'all' ? records : records.filter((record) => record.status === filter);

  async function review(entry: VideoRecord, decision: 'publish' | 'reject') {
    setFeedback('');
    setBusy(true);
    try {
      await api(`/admin/videos/${entry.id}/review`, { method: 'POST', body: { decision, updatedAt: entry.updatedAt } });
      await refresh();
      router.refresh();
      setFeedback(decision === 'publish' ? '视频已发布。' : '作品已退回，创作者可修改后重新提交。');
    } catch (error) {
      setFeedback((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (tab === 'overview') return <div className="admin-totals">
    <Link className="panel admin-total" href="/admin?tab=review"><ClipboardList size={20} /><div><p>待审核作品</p><strong>{pending.length}</strong></div></Link>
    <Link className="panel admin-total" href="/admin?tab=catalog"><Film size={20} /><div><p>公开视频</p><strong>{published.length}</strong></div></Link>
  </div>;

  if (tab === 'catalog') return <section aria-labelledby="admin-catalog-title">
    <div className="section-heading"><h2 id="admin-catalog-title">视频清单</h2></div>
    <div className="panel table-panel"><table>
      <thead><tr><th scope="col">标题</th><th scope="col">分类</th><th scope="col">内容状态</th></tr></thead>
      <tbody>
        {published.map((video) => <tr key={video.id}><td><Link href={`/watch/${video.id}`}>{video.title}</Link></td><td>{video.category}</td><td>已发布</td></tr>)}
        {videos.map((video) => <tr key={video.id}><td><Link href={`/watch/${video.id}`}>{video.title}</Link></td><td>{video.category}</td><td>{video.clip?.startsWith('/') ? '本地样片' : video.clip ? '外链样片' : '专题预览'}</td></tr>)}
      </tbody>
    </table></div>
  </section>;

  return (
    <section aria-labelledby="review-title">
      <div className="section-heading">
        <h2 id="review-title">作品审核</h2>
        <label className="sort-control"><span className="sr-only">审核状态</span>
          <select value={filter} onChange={(event) => setFilter(event.target.value as VideoState | 'all')}>
            <option value="READY">待审核</option><option value="PUBLISHED">已发布</option><option value="REJECTED">已退回</option><option value="all">全部提交</option>
          </select>
        </label>
      </div>
      {feedback && <p className="form-status" role="status">{feedback}</p>}
      {entries.length ? <div className="panel table-panel"><table>
        <thead><tr><th scope="col">作品</th><th scope="col">分类</th><th scope="col">状态</th><th scope="col">操作</th></tr></thead>
        <tbody>{entries.map((entry) => <tr key={entry.id}>
          <td><strong>{entry.title}</strong><small>{entry.creator} · {entry.sourceName}</small>{entry.description && <small>{entry.description}</small>}</td>
          <td>{entry.category}</td><td>{videoStateLabels[entry.status]}</td>
          <td><div className="review-actions">
            {entry.mediaUrl && <a className="button button-subtle" href={entry.mediaUrl} target="_blank" rel="noopener">预览</a>}
            {entry.status === 'READY' && <>
              <button type="button" className="button button-subtle" disabled={busy} onClick={() => void review(entry, 'publish')}><Check size={15} /> 同意上传</button>
              <button type="button" className="button button-subtle" disabled={busy} onClick={() => void review(entry, 'reject')}><X size={15} /> 拒绝上传</button>
            </>}
          </div></td>
        </tr>)}</tbody>
      </table></div> : <p className="empty-state">没有符合此状态的作品。</p>}
    </section>
  );
}

function AdminVideos({ tab }: { tab: AdminTab }) {
  const [records, setRecords] = useState<VideoRecord[]>();
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    api<VideoRecord[]>('/admin/videos', { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) setRecords(result);
    }).catch((cause: Error) => {
      if (!controller.signal.aborted) setError(cause.message);
    });
    return () => controller.abort();
  }, []);

  if (error) return <p className="form-status" role="alert">{error}</p>;
  if (!records) return <p role="status">正在加载视频清单…</p>;
  return <VideoQueue tab={tab} records={records} refresh={async () => setRecords(await api<VideoRecord[]>('/admin/videos'))} />;
}

export function AdminConsole({ tab }: { tab: AdminTab }) {
  const { user, loading, error } = useAccount();
  const administrator = user && isAdministrator(user.role);
  const visiblePanels = administrator ? panels : panels.filter(({ id }) => id === 'overview');
  return <>
    <nav className="tab-row" aria-label="管理后台">
      {visiblePanels.map(({ id, label }) => <Link key={id} href={id === 'overview' ? '/admin' : `/admin?tab=${id}`} aria-current={tab === id ? 'page' : undefined}>{label}</Link>)}
    </nav>
    {administrator ? (tab === 'users' ? <AdminUsers key={user.id} viewerUid={user.uid} /> : <AdminVideos key={user.id} tab={tab} />) : tab !== 'overview' && (
      <p className="empty-state">{loading ? '正在检查管理权限…' : error || '请使用管理员账户登录。'} {!loading && !user && <Link href="/login" className="text-link">去登录</Link>}</p>
    )}
    {tab === 'overview' && <AdminStatus />}
  </>;
}
