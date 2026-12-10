'use client';

import { Bookmark, MessageCircle, Share2, ThumbsUp } from 'lucide-react';
import type { VideoEngagement } from '@platform/shared';
import { useEffect, useState } from 'react';
import { useAccount } from '@/lib/account';
import { api } from '@/lib/api';
import { toggleFavorite, toggleLike, useLibrary } from '@/lib/local-library';

export function VideoActions({ id, commentCount, persisted = false }: {
  id: string; commentCount?: number | null; persisted?: boolean;
}) {
  const library = useLibrary();
  const { user } = useAccount();
  const saved = library.favorites.includes(id);
  const useOnlineLike = persisted && Boolean(user);
  const [engagement, setEngagement] = useState<{ viewer?: string; value: VideoEngagement }>();
  const visibleEngagement = engagement?.viewer === user?.id ? engagement?.value : undefined;
  const liked = useOnlineLike ? visibleEngagement?.liked ?? false : library.likes.includes(id);
  const [liking, setLiking] = useState(false);
  const [feedback, setFeedback] = useState('');
  const showCounts = commentCount !== undefined;

  useEffect(() => {
    if (!persisted) return;
    const controller = new AbortController();
    api<VideoEngagement>(`/videos/${id}/engagement`, { signal: controller.signal }).then((value) => {
      if (!controller.signal.aborted) setEngagement({ viewer: user?.id, value });
    }).catch((cause: Error) => {
      if (!controller.signal.aborted && user) setFeedback(cause.message);
    });
    return () => controller.abort();
  }, [id, persisted, user?.id]);

  async function like() {
    if (!useOnlineLike) { setFeedback(toggleLike(id) ? '' : '无法保存点赞。'); return; }
    if (liking) return;
    setLiking(true);
    setFeedback('');
    try {
      const value = await api<VideoEngagement>(`/videos/${id}/like`, { method: 'PATCH', body: { liked: !liked } });
      setEngagement({ viewer: user?.id, value });
    } catch (cause) { setFeedback((cause as Error).message); }
    finally { setLiking(false); }
  }

  async function share() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setFeedback('已复制播放页链接。');
    } catch {
      setFeedback('可从地址栏复制此页面链接。');
    }
  }

  return <div className="video-actions">
    <button type="button" className="button button-subtle" aria-pressed={liked} disabled={liking || (useOnlineLike && !visibleEngagement)}
      title={persisted && !user ? '游客点赞只保存在当前浏览器' : undefined} onClick={() => void like()}>
      <ThumbsUp size={16} /> {liked ? '已点赞' : '点赞'} {showCounts && <span className="action-count">{persisted ? visibleEngagement?.likeCount ?? '—' : Number(liked)}</span>}
    </button>
    <button type="button" className="button button-subtle" aria-pressed={saved} title={showCounts ? '当前浏览器的收藏记录' : undefined} onClick={() => setFeedback(toggleFavorite(id) ? '' : '无法保存收藏。')}>
      <Bookmark size={16} fill={saved ? 'currentColor' : 'none'} /> {saved ? '已收藏' : '收藏'}
      {showCounts && <span className="action-count">{Number(saved)}</span>}
    </button>
    {showCounts && <a className="button button-subtle" href="#watch-comments"><MessageCircle size={16} /> 评论 <span className="action-count">{commentCount ?? '—'}</span></a>}
    <button type="button" className="button button-subtle" onClick={() => void share()}><Share2 size={16} /> 分享</button>
    <span className="form-status" role="status">{feedback}</span>
  </div>;
}
