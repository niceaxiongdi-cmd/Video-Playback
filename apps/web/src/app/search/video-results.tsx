'use client';

import { Clock, EyeOff, MoreHorizontal } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { VideoArtwork } from '@/components/video-artwork';
import { formatVideoDate, type Video } from '@/lib/catalog';
import { setVideoDismissed, setWatchLater, useLibrary } from '@/lib/local-library';
import styles from './search.module.css';

const dateFormat = new Intl.DateTimeFormat('zh-CN', { timeZone: 'UTC', dateStyle: 'medium' });

function VideoOptions({ title, saved, onSave, onDismiss }: { title: string; saved: boolean; onSave: () => void; onDismiss: () => void }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function closeOutside(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);

  return <div className={styles.resultOptions} ref={root}
    onPointerEnter={(event) => { if (event.pointerType === 'mouse') setOpen(true); }}
    onPointerLeave={(event) => { if (event.pointerType === 'mouse' && !event.currentTarget.contains(document.activeElement)) setOpen(false); }}
    onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    onKeyDown={(event) => {
      if (!open || event.key !== 'Escape') return;
      event.preventDefault();
      trigger.current?.focus();
      setOpen(false);
    }}>
    <button ref={trigger} className="icon-button" type="button" aria-label={`${title}的更多选项`}
      aria-expanded={open} aria-controls={id} onClick={() => setOpen(true)}><MoreHorizontal size={22} aria-hidden="true" /></button>
    <div className={styles.resultMenu} id={id} role="group" aria-label="视频操作" hidden={!open}>
      <button type="button" onClick={() => { trigger.current?.focus(); setOpen(false); onSave(); }}>
        <Clock size={16} aria-hidden="true" />{saved ? '移出稍后观看' : '稍后观看'}
      </button>
      <button type="button" onClick={onDismiss}><EyeOff size={16} aria-hidden="true" />不感兴趣</button>
    </div>
  </div>;
}

export function SearchVideoList({ videos, total, kind, query }: { videos: Video[]; total: number; kind: string; query: string }) {
  const { watchLater, dismissedVideos } = useLibrary();
  const [feedback, setFeedback] = useState<{ message: string; undo?: string }>();
  const savedIds = new Set(watchLater.map((video) => video.id));
  const dismissedIds = new Set(dismissedVideos);
  const visible = videos.filter((video) => !dismissedIds.has(video.id));
  const hiddenCount = videos.length - visible.length;

  function save(video: Video, saved: boolean) {
    const updated = setWatchLater(video, !saved);
    setFeedback({ message: updated ? (saved ? '已移出稍后观看。' : '已加入稍后观看。') : '无法更新稍后观看列表。' });
  }

  function dismissVideo(id: string) {
    const updated = setVideoDismissed(id, true);
    setFeedback(updated ? { message: '已隐藏该视频。', undo: id } : { message: '无法隐藏该视频。' });
  }

  return <>
    <div className={styles.resultsHeading}>
      <p className="results-count">{query ? `“${query}” · ` : ''}共 {total} 个{kind}结果{hiddenCount > 0 && ` · 本页已隐藏 ${hiddenCount} 个`}</p>
      {watchLater.length > 0 && <Link className="text-link" href="/watch-later">稍后观看（{watchLater.length}）</Link>}
    </div>
    {feedback && <div className={styles.resultFeedback}>
      <span role="status">{feedback.message}</span>
      {feedback.undo && <button type="button" className="text-link" onClick={() => {
        if (!feedback.undo) return;
        if (setVideoDismissed(feedback.undo, false)) setFeedback({ message: '已恢复隐藏的视频。' });
        else setFeedback({ ...feedback, message: '无法恢复隐藏的视频。' });
      }}>撤销</button>}
    </div>}
    {visible.length > 0 && <ul className={styles.resultList} aria-label={`${kind}搜索结果`}>
      {visible.map((video) => {
        const href = `/watch/${video.id}`;
        const saved = savedIds.has(video.id);
        return <li className={styles.resultRow} key={video.id}>
          <Link href={href} className={`thumbnail ${styles.resultCover}`} aria-label={`查看${video.title}`} prefetch={false}>
            <VideoArtwork video={video} />
            {video.duration && <span className="duration">{video.duration}</span>}
          </Link>
          <div className={styles.resultDetails}>
            <div>
              <h2><Link href={href} prefetch={false}>{video.title}</Link></h2>
              <dl className={styles.resultMeta}>
                <div><dt>发布日期</dt><dd>{video.publishedAt ? <time dateTime={video.publishedAt}>{formatVideoDate(video.publishedAt, dateFormat)}</time> : '未标注'}</dd></div>
                <div><dt>类型</dt><dd>{video.category}</dd></div>
                <div><dt>作者</dt><dd>{video.creator}</dd></div>
              </dl>
            </div>
            <VideoOptions title={video.title} saved={saved} onSave={() => save(video, saved)} onDismiss={() => dismissVideo(video.id)} />
          </div>
        </li>;
      })}
    </ul>}
    {hiddenCount > 0 && visible.length === 0 && <p className="empty-state">本页视频均已隐藏。</p>}
  </>;
}
