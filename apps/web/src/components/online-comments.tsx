'use client';

import type { VideoCommentPage, VideoComment } from '@platform/shared';
import { Send } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useAccount } from '@/lib/account';
import { api } from '@/lib/api';
import { mascotArtwork } from '@/lib/catalog';
import { CommentLogin } from './comment-login';
import styles from './social.module.css';

function CommentEntry({ videoId, comment, isReply, refresh }: { videoId: string; comment: VideoComment; isReply: boolean; refresh: () => void }) {
  const [showReplies, setShowReplies] = useState(false);
  const count = comment.replyCount;

  return <li>
    <span className="comment-avatar">{Array.from(comment.author.displayName)[0]}</span>
    <div className="comment-entry-body">
      <strong>{comment.author.displayName}</strong><time dateTime={comment.createdAt}>{new Date(comment.createdAt).toLocaleDateString('zh-CN')}</time>
      <p>{comment.body}</p>
      {!isReply && <button className="text-link" type="button" aria-expanded={showReplies} onClick={() => setShowReplies(!showReplies)}>
        {showReplies ? '收起回复' : count ? `查看回复（${count}）` : '回复'}
      </button>}
      {showReplies && <CommentThread videoId={videoId} parentId={comment.id} onReply={refresh} />}
    </div>
  </li>;
}

function CommentThread({ videoId, parentId, onReply, onCount }: { videoId: string; parentId?: string; onReply?: () => void; onCount?: (count: number) => void }) {
  const { user, loading } = useAccount();
  const inputId = useId();
  const [comments, setComments] = useState<VideoCommentPage>();
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [text, setText] = useState('');
  const [feedback, setFeedback] = useState('');
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const path = `/videos/${videoId}/comments`;

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page) });
    if (parentId) params.set('parentId', parentId);
    setLoadError('');
    api<VideoCommentPage>(`${path}?${params}`, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      setComments(result);
      onCount?.(result.commentCount ?? result.total);
    }).catch((error: Error) => {
      if (!controller.signal.aborted) setLoadError(error.message);
    });
    return () => controller.abort();
  }, [path, parentId, page, reload, onCount]);

  useEffect(() => {
    const field = box.current;
    if (!field) return;
    field.style.height = 'auto';
    field.style.height = `${Math.min(field.scrollHeight, 160)}px`;
  }, [text]);

  function sendOnEnter(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter 提交，Shift+Enter 换行；输入法候选确认时（isComposing / keyCode 229）不拦截。
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    event.preventDefault();
    if (busy || event.repeat) return;
    event.currentTarget.form?.requestSubmit();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || busy || !text.trim()) return;
    setBusy(true);
    setFeedback('');
    try {
      await api(path, { method: 'POST', body: { body: text, parentId } });
      setText('');
      setPage(1);
      setReload((current) => current + 1);
      onReply?.();
    } catch (error) { setFeedback((error as Error).message); }
    finally { setBusy(false); }
  }

  return <>
    {user ? <form className="comment-form" onSubmit={submit}>
      <img className="comment-avatar" src={mascotArtwork} alt="" width={38} height={38} />
      <label htmlFor={inputId} className="sr-only">{parentId ? '回复内容' : '评论内容'}</label>
      <textarea ref={box} id={inputId} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={sendOnEnter} maxLength={300} rows={1} aria-keyshortcuts="Enter" placeholder={parentId ? '写下你的回复…' : '分享你的观看感受…'} />
      <button className="button button-primary" type="submit" disabled={busy || !text.trim()}><Send size={15} />{busy ? '发送中…' : '发送'}</button>
    </form> : !loading && !parentId && <p className="comment-empty"><Link className="text-link" href="/login">登录</Link>后发表评论或回复。</p>}
    {feedback && <p role="alert" className="form-status">{feedback}</p>}
    {loadError && <p role="alert" className="form-status">{loadError} <button type="button" className="text-link" onClick={() => setReload((current) => current + 1)}>重新加载</button></p>}
    {!comments && !loadError && <p className="comment-empty" role="status">加载中…</p>}
    {comments && (comments.items.length ? <ul className="comment-list">
      {comments.items.map((comment) => <CommentEntry key={comment.id} videoId={videoId} comment={comment} isReply={Boolean(parentId)} refresh={() => setReload((current) => current + 1)} />)}
    </ul> : <p className="comment-empty">还没有{parentId ? '回复' : '评论'}。</p>)}
    {comments && (page > 1 || comments.page * comments.pageSize < comments.total) && <div className="form-actions" role="group" aria-label={parentId ? '回复分页' : '评论分页'}>
      <button type="button" className="button button-subtle" disabled={page <= 1} onClick={() => setPage(comments.page - 1)}>上一页</button>
      <span>第 {comments.page} 页</span>
      <button type="button" className="button button-subtle" disabled={comments.page * comments.pageSize >= comments.total} onClick={() => setPage(comments.page + 1)}>下一页</button>
    </div>}
  </>;
}

function GuestThread({ videoId, onCount }: { videoId: string; onCount: (count: number) => void }) {
  const [preview, setPreview] = useState<VideoCommentPage>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api<VideoCommentPage>(`/videos/${videoId}/comments?limit=3`, { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) { setPreview(result); onCount(result.commentCount); }
    }).catch((cause: Error) => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [videoId, onCount]);
  return <>
    {error && <p role="alert" className="form-status">{error}</p>}
    {preview && <ul className="comment-list">{preview.items.slice(0, 3).map((comment) => <li key={comment.id} className={comment.parentId ? styles.previewReply : undefined}>
      <span className="comment-avatar">{Array.from(comment.author.displayName)[0]}</span>
      <div className="comment-entry-body"><strong>{comment.author.displayName}</strong>
        <time dateTime={comment.createdAt}>{new Date(comment.createdAt).toLocaleDateString('zh-CN')}</time><p>{comment.body}</p></div>
    </li>)}</ul>}
    <CommentLogin />
  </>;
}

export function OnlineComments({ videoId, count, onCount }: { videoId: string; count: number | null; onCount: (count: number) => void }) {
  const { user } = useAccount();
  return <section id="watch-comments" className="watch-comments" aria-labelledby="comments-title">
    <div className="section-heading"><h2 id="comments-title">评论 {count !== null && <span>（{count}）</span>}</h2></div>
    {user ? <CommentThread key={user.id} videoId={videoId} onCount={onCount} /> : <GuestThread key={videoId} videoId={videoId} onCount={onCount} />}
  </section>;
}
