'use client';

import { Bookmark, Share2, Star, ThumbsUp } from 'lucide-react';
import { useState } from 'react';
import { toggleFavorite, toggleLike, useLibrary } from '@/lib/local-library';

export function VideoActions({ id, follow = false }: { id: string; follow?: boolean }) {
  const library = useLibrary();
  const saved = library.favorites.includes(id);
  const liked = library.likes.includes(id);
  const [feedback, setFeedback] = useState('');
  const SaveIcon = follow ? Star : Bookmark;

  async function share() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setFeedback('已复制播放页链接。');
    } catch {
      setFeedback('可从地址栏复制此页面链接。');
    }
  }

  return <div className="video-actions">
    {!follow && <button type="button" className="button button-subtle" aria-pressed={liked} onClick={() => setFeedback(toggleLike(id) ? '' : '无法保存点赞。')}><ThumbsUp size={16} /> {liked ? '已点赞' : '点赞'}</button>}
    <button type="button" className="button button-subtle" aria-pressed={saved} onClick={() => setFeedback(toggleFavorite(id) ? '' : '无法保存收藏。')}>
      <SaveIcon size={16} fill={saved ? 'currentColor' : 'none'} /> {follow ? (saved ? '已追番' : '追番') : (saved ? '已收藏' : '收藏')}
    </button>
    {!follow && <button type="button" className="button button-subtle" onClick={() => void share()}><Share2 size={16} /> 分享</button>}
    <span className="form-status" role="status">{feedback}</span>
  </div>;
}
