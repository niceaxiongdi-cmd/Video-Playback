'use client';

import type { VideoCommentPage, VideoComment, VideoCommentReactionResult } from '@platform/shared';
import { Bot, Send, ThumbsUp, ThumbsDown } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useAccount } from '@/lib/account';
import { api } from '@/lib/api';
import { mascotArtwork } from '@/lib/catalog';
import { CommentMentions } from './comment-mentions';
import { CommentTime } from './comment-time';
import { CommentLogin } from './comment-login';
import styles from './social.module.css';

function CommentIdentity({ comment }: { comment: VideoComment }) {
  return <strong>{comment.author.displayName}{comment.author.isAssistant && <small className={styles.aiBadge}>AI</small>}</strong>;
}

function CommentAvatar({ comment }: { comment: VideoComment }) {
  return <span className="comment-avatar">{comment.author.isAssistant
    ? <Bot size={20} aria-hidden="true" /> : Array.from(comment.author.displayName)[0]}</span>;
}

function CommentBody({ comment }: { comment: VideoComment }) {
  return <p className={styles.commentText}>
    {comment.replyToName && <span className={styles.replyName}>回复{comment.replyToName}：</span>}{comment.body}
  </p>;
}

function Actions({ comment, videoId, reply, children }: {
  comment: VideoComment; videoId: string; reply?: () => void; children?: React.ReactNode;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<VideoCommentReactionResult>(comment);
  useEffect(() => setResult(comment), [comment]);

  async function react(value: 'like' | 'dislike') {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      setResult(await api<VideoCommentReactionResult>(`/videos/${videoId}/comments/${comment.id}/reaction`, {
        method: 'PATCH', body: { reaction: result.reaction === value ? null : value },
      }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作失败，请重试。');
    } finally {
      setPending(false);
    }
  }

  return <>
    <div className={styles.actionLine}>
      {children}
      <div className={styles.commentActions}>
        {(['like', 'dislike'] as const).map(value => {
          const label = value === 'like' ? '点赞' : '踩';
          const count = value === 'like' ? result.likeCount : result.dislikeCount;
          const Icon = value === 'like' ? ThumbsUp : ThumbsDown;
          const active = result.reaction === value;
          const content = <><Icon size={16} fill={active ? 'currentColor' : 'none'} />{count > 0 && count}</>;
          return reply ? <button type="button" key={value} aria-label={label} title={label}
            aria-pressed={active} disabled={pending} onClick={() => void react(value)}>{content}</button>
            : <Link key={value} href="/login" aria-label={label} title={label}>{content}</Link>;
        })}
        {reply ? <button type="button" onClick={reply}>回复</button> : <Link href="/login">回复</Link>}
      </div>
    </div>
    {error && <small role="alert" className="form-status">{error}</small>}
  </>;
}

type ReplyTarget = Pick<VideoComment, 'id' | 'author'>;

function CommentEntry({ videoId, comment, refresh, justAsked, onTarget, viewConversation }: {
  viewConversation?: () => void;
  justAsked: boolean; videoId: string; comment: VideoComment; refresh: () => void; onTarget?: (target: ReplyTarget) => void;
}) {
  const { user } = useAccount();
  const own = comment.author.id === user?.id;
  const [showReplies, setShowReplies] = useState(false);
  const [target, setTarget] = useState<ReplyTarget>();
  useEffect(() => {
    if (justAsked && comment.assistantStatus === 'answered' && !comment.parentId) setShowReplies(true);
  }, [justAsked, comment.assistantStatus, comment.parentId]);
  const count = comment.replyCount;

  function beginReply(item: ReplyTarget) {
    setTarget({ id: item.id, author: item.author });
    setShowReplies(true);
  }

  return <li>
    <CommentAvatar comment={comment} />
    <div className="comment-entry-body">
      <CommentIdentity comment={comment} /><CommentTime value={comment.createdAt} />
      <CommentBody comment={comment} />
      <Actions comment={comment} videoId={videoId} reply={() => (onTarget ?? beginReply)(comment)}>
        {comment.hasConversation && viewConversation &&
          <button type="button" className={styles.replyToggle} onClick={viewConversation}>查看对话</button>}
        {!comment.parentId && count > 0 && <button className={styles.replyToggle} type="button" aria-expanded={showReplies}
          onClick={() => { setShowReplies(!showReplies); setTarget(undefined); }}>
          {showReplies ? '收起回复' : `查看回复（${count}）`}
        </button>}
      </Actions>
      {own && comment.assistantStatus === 'pending' && <small role="status" className="muted">yoho助手正在回复…</small>}
      {own && comment.assistantStatus === 'failed' && <small role="status" className="muted">评论已发布，yoho助手暂时无法回复。</small>}
      {!comment.parentId && showReplies && (count > 0 || target) && <CommentThread revision={count}
        videoId={videoId} parentId={comment.id} onReply={refresh} target={target} onTarget={beginReply}
        cancel={() => setTarget(undefined)} />}
    </div>
  </li>;
}

type Sort = 'likes' | 'time';

function CommentThread({ sort = 'likes', videoId, parentId, onReply, onCount, revision, target, onTarget, cancel }: {
  sort?: Sort; target?: ReplyTarget; onTarget?: (target: ReplyTarget) => void; cancel?: () => void; revision?: number; videoId: string; parentId?: string; onReply?: () => void; onCount?: (count: number) => void }) {
  const { user, loading } = useAccount();
  const inputId = useId();
  const [comments, setComments] = useState<VideoCommentPage>();
  const [pages, setPages] = useState({ likes: 1, time: 1 });
  const page = pages[sort];
  const setPage = (value: number) => setPages(current => ({ ...current, [sort]: value }));
  const [conversation, setConversation] = useState('');
  const [displayedConversation, setDisplayedConversation] = useState('');
  const displayed = useRef('');
  const list = useRef<HTMLDivElement>(null);
  const [reload, setReload] = useState(0);
  const followAnswer = useRef(false);
  const [justAsked, setJustAsked] = useState('');
  const [text, setText] = useState('');
  const [feedback, setFeedback] = useState('');
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const [picker, setPicker] = useState<{ start: number; end: number; below: boolean }>();
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!picker) return;
    function dismiss(event: Event) {
      if (!form.current?.contains(event.target as Node)) setPicker(undefined);
    }
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, [picker]);

  function detect(field: HTMLTextAreaElement) {
    const end = field.selectionStart;
    const match = /[@＠][^\s@＠]{0,80}$/u.exec(field.value.slice(0, end));
    if (!match || end !== field.selectionEnd) { setPicker(undefined); return; }
    const rect = field.getBoundingClientRect();
    setPicker({ start: match.index, end, below: rect.top < 365 && innerHeight - rect.bottom > rect.top });
  }

  function pick(name: string) {
    if (!picker) return;
    const before = text.slice(0, picker.start) + '@' + name + ' ';
    const next = before + text.slice(picker.end);
    if (next.length > 300) { setFeedback('加入提及后将超过 300 字，请先缩短评论。'); return; }
    setFeedback('');
    setText(next);
    setPicker(undefined);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(before.length, before.length);
    });
  }
  useEffect(() => {
    if (target) box.current?.focus();
  }, [target]);
  const path = `/videos/${videoId}/comments`;

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page) });
    params.set('sort', sort);
    if (conversation) params.set('conversation', conversation);
    if (parentId) params.set('parentId', parentId);
    setLoadError('');
    api<VideoCommentPage>(`${path}?${params}`, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      if (followAnswer.current && !conversation) {
        followAnswer.current = false;
        const last = Math.max(1, Math.ceil(result.total / result.pageSize));
        if (last !== page) {
          setPages(current => ({ ...current, [sort]: last }));
          return;
        }
      }
      // Keep the old rows until the new list is ready, including its navigation.
      if (list.current && displayed.current !== conversation) {
        const box = list.current;
        const roomBelow = document.documentElement.scrollHeight - window.scrollY - window.innerHeight;
        // scrollHeight is rounded to CSS pixels at fractional zoom levels.
        box.style.minHeight = Math.max(0, Math.ceil(box.getBoundingClientRect().height - roomBelow) + 1) + 'px';
      }
      displayed.current = conversation;
      setDisplayedConversation(conversation);
      setComments(result);
      onCount?.(result.commentCount ?? result.total);
    }).catch((error: Error) => {
      if (!controller.signal.aborted) setLoadError(error.message);
    });
    return () => controller.abort();
  }, [path, parentId, page, reload, onCount, revision, conversation, sort]);

  const waiting = comments?.items.find(c => c.author.id === user?.id && c.assistantStatus === 'pending');
  useEffect(() => {
    if (!waiting) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function check(id: string) {
      try {
        const result = await api<{ status: string }>(path + '/' + id + '/assistant', { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (result.status === 'pending') {
          timer = setTimeout(() => void check(id), 2000);
          return;
        }
        followAnswer.current = !!parentId && !conversation && id === justAsked && result.status === 'answered';
        setReload(value => value + 1);
        onReply?.();
      } catch {
        if (!controller.signal.aborted) setReload(value => value + 1);
      }
    }
    timer = setTimeout(() => void check(waiting.id), 1500);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [waiting, path, onReply, justAsked, conversation, parentId]);

  function mention() {
    if (picker) { pick('yoho助手'); return; }
    if (!/[@＠]yoho助手/i.test(text)) {
      const next = '@yoho助手 ' + text.trimStart();
      if (next.length > 300) { setFeedback('请为 @yoho助手 留出足够的字数。'); return; }
      setText(next);
    }
    box.current?.focus();
  }

  useEffect(() => {
    const field = box.current;
    if (!field) return;
    field.style.height = 'auto';
    field.style.height = `${Math.min(field.scrollHeight, 160)}px`;
  }, [text]);

  function sendOnEnter(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Escape') { setPicker(undefined); return; }
    // Enter 提交，Shift+Enter 换行；输入法候选确认时（isComposing / keyCode 229）不拦截。
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    event.preventDefault();
    if (busy || event.repeat) return;
    event.currentTarget.form?.requestSubmit();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || busy || !text.trim()) return;
    setPicker(undefined);
    setBusy(true);
    setFeedback('');
    try {
      const created = await api<VideoComment>(path, { method: 'POST', body: { body: text, parentId: target?.id } });
      if (created.assistantStatus === 'pending') setJustAsked(created.id);
      setText('');
      cancel?.();
      if (conversation && target?.id === parentId) setConversation('');
      if (!conversation) setPage((parentId || sort === 'likes') && comments ? Math.ceil((comments.total + 1) / comments.pageSize) : 1);
      setReload((current) => current + 1);
      onReply?.();
    } catch (error) { setFeedback((error as Error).message); }
    finally { setBusy(false); }
  }

  return <>
    {user && (!parentId || target) ? <form ref={form} className="comment-form" style={{ position: 'relative' }} onSubmit={submit}>
      {target && <div className={styles.replyTarget}><span>回复{target.author.displayName}</span>
        <button type="button" disabled={busy} onClick={() => { setText(''); setPicker(undefined); setFeedback(''); cancel?.(); }}>取消</button></div>}
      {picker && <CommentMentions typed={text.slice(picker.start + 1, picker.end)} below={picker.below}
        select={pick} close={() => { setPicker(undefined); box.current?.focus(); }} />}
      <img className="comment-avatar" src={mascotArtwork} alt="" width={38} height={38} />
      <label htmlFor={inputId} className="sr-only">{parentId ? '回复内容' : '评论内容'}</label>
      <textarea readOnly={busy} ref={box} id={inputId} value={text} onChange={event => { setText(event.target.value); detect(event.currentTarget); }}
        onClick={event => detect(event.currentTarget)}
        onKeyUp={event => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'ArrowUp', 'ArrowDown'].includes(event.key)) detect(event.currentTarget); }}
        onKeyDown={sendOnEnter} maxLength={300} rows={1} aria-keyshortcuts="Enter" placeholder={parentId ? '写下你的回复…' : '分享你的观看感受…'} />
      <button className="button button-primary" type="submit" disabled={busy || !text.trim()}><Send size={15} />{busy ? '发送中…' : '发送'}</button>
      <button type="button" disabled={busy} className={styles.mention} onClick={mention}>
        <Bot size={15} aria-hidden="true" /> @yoho助手
      </button>
    </form> : !loading && !parentId && <p className="comment-empty"><Link className="text-link" href="/login">登录</Link>后发表评论或回复。</p>}
    {feedback && <p role="alert" className="form-status">{feedback}</p>}
    <div ref={list} className={parentId ? styles.replyList : undefined}>
    {parentId && <div className={styles.conversation}>
      {displayedConversation && <button type="button" className={styles.replyToggle} onClick={() => setConversation('')}>← 返回全部回复</button>}
    </div>}
    {loadError && <p role="alert" className="form-status">{loadError} <button type="button" className="text-link" onClick={() => setReload((current) => current + 1)}>重新加载</button></p>}
    {!comments && !loadError && <p className="comment-empty" role="status">加载中…</p>}
    {comments && (comments.items.length ? <ul className="comment-list">
      {comments.items.map((comment) => <CommentEntry
        viewConversation={parentId && !displayedConversation ? () => setConversation(comment.id) : undefined}
        justAsked={justAsked === comment.id} key={comment.id} videoId={videoId} comment={comment} onTarget={onTarget} refresh={() => setReload((current) => current + 1)} />)}
    </ul> : !parentId && <p className="comment-empty">还没有评论。</p>)}
    {!displayedConversation && comments && (page > 1 || comments.page * comments.pageSize < comments.total) && <div className="form-actions" role="group" aria-label={parentId ? '回复分页' : '评论分页'}>
      <button type="button" className="button button-subtle" disabled={page <= 1} onClick={() => setPage(comments.page - 1)}>上一页</button>
      <span>第 {comments.page} 页</span>
      <button type="button" className="button button-subtle" disabled={comments.page * comments.pageSize >= comments.total} onClick={() => setPage(comments.page + 1)}>下一页</button>
    </div>}
    </div>
  </>;
}

function GuestThread({ videoId, onCount, sort }: { sort: Sort; videoId: string; onCount: (count: number) => void }) {
  const [preview, setPreview] = useState<VideoCommentPage>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api<VideoCommentPage>(`/videos/${videoId}/comments?limit=3&sort=${sort}`, { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) { setPreview(result); onCount(result.commentCount); }
    }).catch((cause: Error) => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [videoId, onCount, sort]);
  return <>
    {error && <p role="alert" className="form-status">{error}</p>}
    {preview && <ul className="comment-list">{preview.items.slice(0, 3).map((comment) => <li key={comment.id} className={comment.parentId ? styles.previewReply : undefined}>
      <CommentAvatar comment={comment} />
      <div className="comment-entry-body"><CommentIdentity comment={comment} />
        <CommentTime value={comment.createdAt} /><CommentBody comment={comment} /><Actions comment={comment} videoId={videoId} /></div>
    </li>)}</ul>}
    <CommentLogin />
  </>;
}

export function OnlineComments({ videoId, count, onCount }: { videoId: string; count: number | null; onCount: (count: number) => void }) {
  const { user } = useAccount();
  const [sort, setSort] = useState<Sort>('likes');
  return <section id="watch-comments" className="watch-comments" aria-labelledby="comments-title">
    <div className="section-heading"><h2 id="comments-title">评论 {count !== null && <span>（{count}）</span>}</h2>
      <div className={styles.commentSort} role="group" aria-label="评论排序">
        <button type="button" aria-pressed={sort === 'likes'} onClick={() => setSort('likes')}>按点赞数排序</button>
        <span aria-hidden="true">|</span>
        <button type="button" aria-pressed={sort === 'time'} onClick={() => setSort('time')}>按时间排序</button>
      </div>
    </div>
    {user ? <CommentThread sort={sort} key={user.id + videoId} videoId={videoId} onCount={onCount} /> : <GuestThread sort={sort} key={videoId} videoId={videoId} onCount={onCount} />}
  </section>;
}
