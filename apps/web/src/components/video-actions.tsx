'use client';

import { Bookmark, MessageCircle, Share2, Star, ThumbsUp } from 'lucide-react';
import { useState } from 'react';
import { toggleFavorite, toggleLike, useLibrary } from '@/lib/local-library';

export function VideoActions({ id, follow = false, commentCount }: { id: string; follow?: boolean; commentCount?: number | null }) {
  const library = useLibrary();
  const saved = library.favorites.includes(id);
  const liked = library.likes.includes(id);
  const [feedback, setFeedback] = useState('');
  const SaveIcon = follow ? Star : Bookmark;
  const showCounts = commentCount !== undefined;

  async function share() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setFeedback('已复制播放页链接。');
    } catch {
      setFeedback('可从地址栏复制此页面链接。');
    }
  }

  return <div className="video-actions">
    {!follow && <button type="button" className="button button-subtle" aria-pressed={liked} title={showCounts ? '当前浏览器的点赞记录' : undefined} onClick={() => setFeedback(toggleLike(id) ? '' : '无法保存点赞。')}>
      <ThumbsUp size={16} /> {liked ? '已点赞' : '点赞'} {showCounts && <span className="action-count">{Number(liked)}</span>}
    </button>}
    <button type="button" className="button button-subtle" aria-pressed={saved} title={showCounts ? '当前浏览器的收藏记录' : undefined} onClick={() => setFeedback(toggleFavorite(id) ? '' : '无法保存收藏。')}>
      <SaveIcon size={16} fill={saved ? 'currentColor' : 'none'} /> {follow ? (saved ? '已追番' : '追番') : (saved ? '已收藏' : '收藏')}
      {showCounts && <span className="action-count">{Number(saved)}</span>}
    </button>
    {showCounts && <a className="button button-subtle" href="#watch-comments"><MessageCircle size={16} /> 评论 <span className="action-count">{commentCount ?? '—'}</span></a>}
    {!follow && <button type="button" className="button button-subtle" onClick={() => void share()}><Share2 size={16} /> 分享</button>}
    <span className="form-status" role="status">{feedback}</span>
  </div>;
}
