'use client';

import type { ChatUser, Conversation, DirectMessage, VideoReviewNotice } from '@platform/shared';
import { rejectedVideoMessage } from '@platform/shared/video-review.js';
import { ClipboardCheck, Mail, MessageCircle, Send } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAccount } from '@/lib/account';
import { api } from '@/lib/api';
import { useMessageConnection, useReviewUpdates } from '@/lib/message-connection';
import { YohoLink, YohoThread } from './yoho-thread';
import { AccountAvatar } from './account-avatar';
import styles from './messages.module.css';

const formatter = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

function Person({ person, summary, date }: { person: ChatUser; summary?: string; date?: string }) {
  return <>
    <AccountAvatar className={styles.avatar} src={person.avatarUrl} name={person.displayName} />
    <span className={styles.personText}><strong>{person.displayName}</strong>{summary && <small>{summary}</small>}</span>
    {date && <time dateTime={date}>{formatter.format(new Date(date))}</time>}
  </>;
}

export function MessageMenu() {
  const { user } = useAccount();
  const { connected, subscribe } = useMessageConnection();
  const [open, setOpen] = useState(false);
  const [recent, setRecent] = useState<{ viewer: string; items: DirectMessage[] }>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const viewer = user?.uid;
  const [unread, setUnread] = useState<{ viewer: string; direct: number; reviews: number }>();
  const reviewUpdates = useReviewUpdates(viewer);
  useEffect(() => {
    if (!viewer) return;
    const controller = new AbortController();
    api<{ direct: number; reviews: number }>('/messages/unread', { signal: controller.signal }).then((counts) => {
      if (!controller.signal.aborted) setUnread({ viewer, ...counts });
    }).catch(() => {});
    return () => controller.abort();
  }, [viewer, revision, reviewUpdates.revision, reviewUpdates.connected]);

  useEffect(() => subscribe((event) => {
    if (event.type === 'direct-messages-read' || (event.type === 'message' && event.message.recipient.uid === viewer)) {
      setRevision((value) => value + 1);
    }
  }), [subscribe, viewer]);
  useEffect(() => {
    if (!viewer || !open) return;
    const controller = new AbortController();
    setError('');
    api<DirectMessage[]>('/messages/recent', { signal: controller.signal }).then((items) => {
      if (!controller.signal.aborted) setRecent({ viewer, items });
    }).catch((cause: Error) => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [open, viewer, revision, connected]);

  const items = recent?.viewer === viewer ? recent?.items : undefined;
  const directUnread = unread?.viewer === viewer ? unread?.direct ?? 0 : 0;
  const reviewUnread = unread?.viewer === viewer ? unread?.reviews ?? 0 : 0;
  const unreadCount = directUnread + reviewUnread;
  return <div className={styles.menu} onPointerEnter={(event) => { if (event.pointerType !== 'touch') setOpen(true); }} onPointerLeave={() => setOpen(false)}
    onFocus={() => setOpen(true)} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    onKeyDown={(event) => { if (event.key === 'Escape') setOpen(false); }}>
    <Link className={`icon-button ${styles.messageLink}`} href={reviewUnread && !directUnread ? '/messages?tab=reviews' : '/messages'}
      aria-label={unreadCount ? `消息，${unreadCount} 条未读` : '消息'} onClick={() => setOpen(false)}>
      <Mail size={20} aria-hidden="true" />
      {unreadCount > 0 && <span className={styles.unreadCount} aria-hidden="true">{unreadCount > 99 ? '99+' : unreadCount}</span>}
    </Link>
    {open && <div className={styles.preview} aria-label="最近一周消息">
      <div className={styles.previewHeading}><strong>最近一周消息</strong><Link className="text-link" href="/messages" onClick={() => setOpen(false)}>查看全部</Link></div>
      {viewer && <Link className={styles.row} href="/messages?tab=reviews" onClick={() => setOpen(false)}>
        <ClipboardCheck size={17} aria-hidden="true" />审核通知{reviewUnread > 0 && <small>{reviewUnread} 条未读</small>}
      </Link>}
      {viewer && <YohoLink close={() => setOpen(false)} />}
      {!viewer ? <p>登录后查看私信。</p> : error ? <p role="alert">{error}</p> : !items ? <p role="status">正在加载…</p> : items.length ?
        <ul>{items.map((item) => <li key={item.sender.uid}>
          <Link className={styles.row} href={`/messages?uid=${item.sender.uid}`} onClick={() => setOpen(false)}>
            <Person person={item.sender} summary={item.body} date={item.createdAt} />
          </Link>
        </li>)}</ul> : <p>最近一周没有收到私信。</p>}
    </div>}
  </div>;
}

export function Messages({ selected, reviews = false }: { selected?: string; reviews?: boolean }) {
  const { user } = useAccount();
  const { connected, subscribe } = useMessageConnection();
  const [conversations, setConversations] = useState<{ items: Conversation[]; hasMore: boolean }>();
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [reviewVisits, setReviewVisits] = useState(0);
  useEffect(() => subscribe((event) => {
    if (event.type === 'message') { setPage(1); setRevision((value) => value + 1); }
  }), [subscribe]);
  useEffect(() => {
    if (!user) return;
    const controller = new AbortController();
    setError('');
    api<{ items: Conversation[]; hasMore: boolean }>(`/messages/conversations?page=${page}`, { signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) setConversations(data);
    }).catch((cause: Error) => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [page, user?.id, connected, revision]);

  return <section className="inner-page" aria-label="消息中心">
    <div className={`panel ${styles.layout}`}>
      <aside className={styles.sidebar} aria-label="会话列表">
        <h1>消息</h1>
        <Link className={styles.row} href="/messages?tab=reviews" aria-current={reviews ? 'page' : undefined}
          onNavigate={() => { if (reviews) setReviewVisits((visits) => visits + 1); }}>
          <ClipboardCheck size={18} aria-hidden="true" />审核通知
        </Link>
        {user && <YohoLink selected={selected === 'yoho'} />}
        {error && <p className="form-status" role="alert">{error}</p>}
        {!conversations && !error ? <p className="muted" role="status">正在加载会话…</p> : conversations?.items.length ?
          <ul>{conversations.items.map(({ peer, latest }) => <li key={peer.uid}>
            <Link className={styles.row} href={`/messages?uid=${peer.uid}`} aria-current={!reviews && selected === peer.uid ? 'page' : undefined} scroll={false}>
              <Person person={peer} summary={latest.body} date={latest.createdAt} />
            </Link>
          </li>)}</ul> : !error && <p className="muted">暂无其他私信。</p>}
        {(page > 1 || conversations?.hasMore) && <div className="form-actions">
          <button className="button button-subtle" type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</button>
          <button className="button button-subtle" type="button" disabled={!conversations?.hasMore} onClick={() => setPage(page + 1)}>下一页</button>
        </div>}
      </aside>
      {reviews && user ? <ReviewNotices key={user.id} viewer={user.id} visits={reviewVisits} /> :
        user && selected === 'yoho' ? <YohoThread key={user.id} /> :
        user && selected && user.uid !== selected ? <ChatThread key={`${user.uid}:${selected}`} uid={selected} self={user.uid} /> :
        <div className={styles.empty}><MessageCircle size={36} aria-hidden="true" /><h2>选择一个会话</h2><p>搜索昵称或 UID，在用户主页发起私信。</p><Link className="button button-subtle" href="/search">搜索用户</Link></div>}
    </div>
  </section>;
}

function ReviewNotices({ viewer, visits }: { viewer: string; visits: number }) {
  const { connected, revision } = useReviewUpdates(viewer);
  const { refreshReviewNotices } = useMessageConnection();
  const [data, setData] = useState<{ items: VideoReviewNotice[]; hasMore: boolean }>();
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [readError, setReadError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setReadError('');
    api('/messages/reviews/read', { method: 'POST', signal: controller.signal }).then(() => {
      if (!controller.signal.aborted) refreshReviewNotices();
    }).catch((cause: Error) => { if (!controller.signal.aborted) setReadError(cause.message); });
    return () => controller.abort();
  }, [viewer, visits, refreshReviewNotices]);

  useEffect(() => {
    const controller = new AbortController();
    api<{ items: VideoReviewNotice[]; hasMore: boolean }>(`/messages/reviews?page=${page}`, { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) setData(result);
    }).catch((cause: Error) => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [page, connected, revision]);

  return <section className={styles.reviewNotices} aria-labelledby="review-notices-title">
    <h2 id="review-notices-title">审核通知</h2>
    {readError && <p className="form-status" role="alert">{readError}</p>}
    {error && <p className="form-status" role="alert">{error}</p>}
    {!data && !error && <p className="muted" role="status">正在加载审核通知…</p>}
    {data && !data.items.length && <p className="muted">暂无审核通知。</p>}
    {data && <ul>{data.items.map((notice) => <li key={notice.id} className={styles.reviewNotice}>
      <div>
        <strong>{notice.approved ? '视频已发布' : '视频上传失败'}</strong>
        <p>《{notice.title}》{notice.approved ? '已通过审核。' : ` · ${rejectedVideoMessage}`}</p>
        <time dateTime={notice.createdAt}>{formatter.format(new Date(notice.createdAt))}</time>
      </div>
      <Link className="text-link" href={notice.approved ? `/watch/${notice.videoId}` : '/profile?tab=drafts'}>{notice.approved ? '观看视频' : '查看投稿'}</Link>
    </li>)}</ul>}
    {(page > 1 || data?.hasMore) && <div className="form-actions">
      <button type="button" className="button button-subtle" disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</button>
      <button type="button" className="button button-subtle" disabled={!data?.hasMore} onClick={() => setPage(page + 1)}>下一页</button>
    </div>}
  </section>;
}

function merge(before: DirectMessage[], after: DirectMessage[]) {
  return [...new Map([...before, ...after].map((msg) => [msg.id, msg])).values()]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

function VoiceBubble({ message, current }: {
  message: DirectMessage;
  current: { current: HTMLAudioElement | null };
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const [seconds, setSeconds] = useState(message.voiceSeconds);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const player = audio.current;
    return () => {
      player?.pause();
      if (current.current === player) current.current = null;
    };
  }, [current]);

  function toggle() {
    const player = audio.current;
    if (!player) return;
    const previous = current.current;
    if (previous) {
      previous.pause();
      previous.currentTime = 0;
      current.current = null;
      if (previous === player) return;
    }
    if (player.error) player.load();
    setFailed(false);
    current.current = player;
    void player.play().catch(() => {
      if (current.current === player) {
        current.current = null;
        setPlaying(false);
        setFailed(true);
      }
    });
  }

  return <>
    <audio ref={audio} src={`/api/messages/attachment/${message.id}`} preload={seconds ? 'none' : 'metadata'}
      onLoadedMetadata={(event) => {
        const length = event.currentTarget.duration;
        if (Number.isFinite(length)) setSeconds(Math.max(1, Math.round(length)));
      }}
      onPlaying={() => setPlaying(true)} onWaiting={() => setPlaying(false)}
      onPause={() => setPlaying(false)}
      onEnded={() => {
        if (current.current === audio.current) current.current = null;
        setPlaying(false);
      }} />
    <button type="button" className={styles.voice} onClick={toggle} data-playing={playing}
      aria-label={`${playing ? '停止' : '播放'}语音${seconds ? '，' + seconds + ' 秒' : ''}`}>
      <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
        <path d="M3 9h4l5-4v14l-5-4H3z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/>
        <g fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
          <path d="M15.5 8.5a5 5 0 0 1 0 7"/>
          <path d="M18.5 5.5a9 9 0 0 1 0 13"/>
        </g>
      </svg>
      {seconds ? `${seconds} 秒` : '语音'}{failed && ' · 重试'}
    </button>
  </>;
}

function ChatThread({ uid, self }: { uid: string; self: string }) {
  const { connected, subscribe, send, refreshDirectMessages } = useMessageConnection();
  const [peer, setPeer] = useState<ChatUser>();
  const activeVoice = useRef<HTMLAudioElement | null>(null);
  const [thread, setThread] = useState<DirectMessage[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [reading, setReading] = useState(false);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<string>();
  const [error, setError] = useState('');
  const log = useRef<HTMLDivElement>(null);
  const scrollBottom = useRef(true);
  const markedThrough = useRef<string>(undefined);
  const lastIncoming = thread.findLast((item) => item.sender.uid === uid && item.recipient.uid === self)?.id;
  const canSend = connected && Boolean(peer) && Boolean(draft.trim()) && !pending;

  useEffect(() => { if (scrollBottom.current && log.current) log.current.scrollTop = log.current.scrollHeight; }, [thread]);
  useEffect(() => subscribe((event) => {
    if (event.type === 'review-notices' || event.type === 'direct-messages-read') return;
    if (event.requestId && event.requestId === pending) {
      setPending(undefined);
      if (event.type === 'error') setError(event.message);
      else setDraft('');
    }
    if (event.type !== 'message') return;
    const received = event.message;
    if ((received.sender.uid === self && received.recipient.uid === uid) || (received.sender.uid === uid && received.recipient.uid === self)) {
      scrollBottom.current = true;
      setThread((items) => merge(items, [received]));
    }
  }), [self, uid, subscribe, pending]);

  useEffect(() => {
    if (!lastIncoming) return;
    const controller = new AbortController();
    let inFlight = false;
    function markRead() {
      if (inFlight || document.visibilityState !== 'visible' || markedThrough.current === lastIncoming) return;
      inFlight = true;
      api(`/messages/conversations/${uid}/read/${lastIncoming}`, { method: 'POST', signal: controller.signal })
        .then(() => {
          if (controller.signal.aborted) return;
          markedThrough.current = lastIncoming;
          refreshDirectMessages();
        }).catch(() => {}).finally(() => { inFlight = false; });
    }
    markRead();
    document.addEventListener('visibilitychange', markRead);
    return () => {
      controller.abort();
      document.removeEventListener('visibilitychange', markRead);
    };
  }, [uid, lastIncoming, connected, refreshDirectMessages]);

  useEffect(() => {
    if (!pending) return;
    if (!connected) { setPending(undefined); setError('连接已断开，请重连后确认消息是否送达。'); return; }
    const timer = setTimeout(() => { setPending(undefined); setError('发送结果未确认，请查看会话后重试。'); }, 12_000);
    return () => clearTimeout(timer);
  }, [connected, pending]);

  useEffect(() => {
    const controller = new AbortController();
    setReading(true);
    api<{ peer: ChatUser; items: DirectMessage[]; hasMore: boolean }>(`/messages/conversations/${uid}?page=${page}`, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      setPeer(result.peer);
      setHasMore(result.hasMore);
      scrollBottom.current = page === 1;
      setThread((items) => merge(items, result.items));
    }).catch((cause: Error) => { if (!controller.signal.aborted) setError(cause.message); })
      .finally(() => { if (!controller.signal.aborted) setReading(false); });
    return () => controller.abort();
  }, [uid, page, connected]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSend) return;
    const requestId = `${Date.now().toString(36)}-${Array.from(crypto.getRandomValues(new Uint32Array(2))).map((value) => value.toString(36)).join('-')}`;
    setError('');
    if (send(uid, draft, requestId)) setPending(requestId);
    else setError('消息连接正在恢复，请稍后重试。');
  }

  return <div className={styles.thread}>
    <header className={styles.threadHeading}>
      {peer ? <Link className={styles.row} href={`/users/${peer.uid}`}><Person person={peer} /></Link> : <span>正在打开会话…</span>}
      <span className={styles.connection} role="status">{connected ? '已连接' : '连接中…'}</span>
    </header>
    <div className={styles.history} ref={log} role="log" aria-label="聊天记录">
      {hasMore && <button className={`text-link ${styles.older}`} type="button" disabled={reading} onClick={() => setPage((value) => value + 1)}>加载更早的消息</button>}
      {!thread.length && peer && <p className="muted">还没有聊天记录。</p>}
      {thread.map((msg) => <div key={msg.id} className={styles.bubble} data-own={msg.sender.uid === self}>
        <time dateTime={msg.createdAt}>{formatter.format(new Date(msg.createdAt))}</time>
        <p>{msg.body === '[语音]' ? <VoiceBubble message={msg} current={activeVoice} />
          : ['[图片]', '[视频]'].includes(msg.body)
          ? <a className="text-link" href={`/api/messages/attachment/${msg.id}`} download>{msg.body} 下载</a>
          : msg.body}{msg.cinemaPath && <> · <Link className="text-link" href={msg.cinemaPath}>进入影院</Link></>}</p>
      </div>)}
    </div>
    <form className={styles.composer} method="post" onSubmit={submit}>
      <label className="sr-only" htmlFor="message-draft">消息内容</label>
      <textarea id="message-draft" rows={2} maxLength={2000} value={draft} onChange={(event) => setDraft(event.target.value)} readOnly={Boolean(pending)} placeholder="输入消息"
        onKeyDown={(event) => {
          // Some browsers report keyCode 229 when Enter confirms an IME candidate.
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          event.preventDefault();
          if (canSend && !event.repeat) event.currentTarget.form?.requestSubmit();
        }} />
      <button className="button button-primary" type="submit" disabled={!canSend}><Send size={16} aria-hidden="true" />{pending ? '发送中…' : '发送'}</button>
      {error && <p role="alert" className="form-status">{error}</p>}
    </form>
  </div>;
}
