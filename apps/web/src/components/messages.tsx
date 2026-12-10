'use client';

import type { ChatUser, Conversation, DirectMessage } from '@platform/shared';
import { Mail, MessageCircle, Send } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAccount } from '@/lib/account';
import { api } from '@/lib/api';
import { useMessageConnection } from '@/lib/message-connection';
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
  const [recent, setRecent] = useState<{ viewer: number; items: DirectMessage[] }>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const viewer = user?.uid;
  useEffect(() => subscribe((event) => {
    if (event.type === 'message') setRevision((value) => value + 1);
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
  return <div className={styles.menu} onPointerEnter={(event) => { if (event.pointerType !== 'touch') setOpen(true); }} onPointerLeave={() => setOpen(false)}
    onFocus={() => setOpen(true)} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    onKeyDown={(event) => { if (event.key === 'Escape') setOpen(false); }}>
    <Link className="icon-button" href="/messages" aria-label="消息" onClick={() => setOpen(false)}><Mail size={20} aria-hidden="true" /></Link>
    {open && <div className={styles.preview} aria-label="最近一周消息">
      <div className={styles.previewHeading}><strong>最近一周消息</strong><Link className="text-link" href="/messages" onClick={() => setOpen(false)}>查看全部</Link></div>
      {!viewer ? <p>登录后查看私信。</p> : error ? <p role="alert">{error}</p> : !items ? <p role="status">正在加载…</p> : items.length ?
        <ul>{items.map((item) => {
          const own = item.sender.uid === viewer;
          const peer = own ? item.recipient : item.sender;
          return <li key={item.id}><Link className={styles.row} href={`/messages?uid=${peer.uid}`} onClick={() => setOpen(false)}>
            <Person person={peer} summary={own ? `我：${item.body}` : item.body} date={item.createdAt} />
          </Link></li>;
        })}</ul> : <p>最近一周没有消息。</p>}
    </div>}
  </div>;
}

export function Messages({ selected }: { selected?: number }) {
  const { user } = useAccount();
  const { connected, subscribe } = useMessageConnection();
  const [conversations, setConversations] = useState<{ items: Conversation[]; hasMore: boolean }>();
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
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
        {error && <p className="form-status" role="alert">{error}</p>}
        {!conversations && !error ? <p className="muted" role="status">正在加载会话…</p> : conversations?.items.length ?
          <ul>{conversations.items.map(({ peer, latest }) => <li key={peer.uid}>
            <Link className={styles.row} href={`/messages?uid=${peer.uid}`} aria-current={selected === peer.uid ? 'page' : undefined} scroll={false}>
              <Person person={peer} summary={latest.body} date={latest.createdAt} />
            </Link>
          </li>)}</ul> : !error && <p className="muted">暂无会话。</p>}
        {(page > 1 || conversations?.hasMore) && <div className="form-actions">
          <button className="button button-subtle" type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</button>
          <button className="button button-subtle" type="button" disabled={!conversations?.hasMore} onClick={() => setPage(page + 1)}>下一页</button>
        </div>}
      </aside>
      {user && selected && user.uid !== selected ? <ChatThread key={`${user.uid}:${selected}`} uid={selected} self={user.uid} /> :
        <div className={styles.empty}><MessageCircle size={36} aria-hidden="true" /><h2>选择一个会话</h2><p>搜索昵称或 UID，在用户主页发起私信。</p><Link className="button button-subtle" href="/search">搜索用户</Link></div>}
    </div>
  </section>;
}

function merge(before: DirectMessage[], after: DirectMessage[]) {
  return [...new Map([...before, ...after].map((msg) => [msg.id, msg])).values()]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

function ChatThread({ uid, self }: { uid: number; self: number }) {
  const { connected, subscribe, send } = useMessageConnection();
  const [peer, setPeer] = useState<ChatUser>();
  const [thread, setThread] = useState<DirectMessage[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [reading, setReading] = useState(false);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<string>();
  const [error, setError] = useState('');
  const log = useRef<HTMLDivElement>(null);
  const scrollBottom = useRef(true);

  useEffect(() => { if (scrollBottom.current && log.current) log.current.scrollTop = log.current.scrollHeight; }, [thread]);
  useEffect(() => subscribe((event) => {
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
    if (pending || !draft.trim()) return;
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
        <time dateTime={msg.createdAt}>{formatter.format(new Date(msg.createdAt))}</time><p>{msg.body}</p>
      </div>)}
    </div>
    <form className={styles.composer} method="post" onSubmit={submit}>
      <label className="sr-only" htmlFor="message-draft">消息内容</label>
      <textarea id="message-draft" rows={2} maxLength={2000} value={draft} onChange={(event) => setDraft(event.target.value)} disabled={Boolean(pending)} placeholder="输入消息" />
      <button className="button button-primary" type="submit" disabled={!connected || !peer || !draft.trim() || Boolean(pending)}><Send size={16} aria-hidden="true" />{pending ? '发送中…' : '发送'}</button>
      {error && <p role="alert" className="form-status">{error}</p>}
    </form>
  </div>;
}
