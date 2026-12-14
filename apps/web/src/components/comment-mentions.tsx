'use client';

import type { ChatUser } from '@platform/shared';
import { Bot, Search, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { AccountAvatar } from './account-avatar';
import css from './comment-mentions.module.css';

type Page = { items: ChatUser[]; hasMore: boolean };
type PickName = (name: string) => void;

function People({ query, select }: { query: string; select: PickName }) {
  const [items, setItems] = useState<ChatUser[]>([]);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(true);
  const [retry, setRetry] = useState(0);
  const title = query ? '已关注' : '好友';

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ page: String(page), q: query });
        const result = await api<Page>('/users/mentions?' + params, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setItems(prev => Array.from(new Map([...prev, ...result.items].map(u => [u.uid, u])).values()));
        setMore(result.hasMore);
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    }, query && page === 1 ? 220 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [page, query, retry]);

  function next() {
    if (!busy && !error && more) {
      setBusy(true);
      setPage(page + 1);
    }
  }

  return <section className={css.column} aria-label={title}>
    <div className={css.heading}>{title}</div>
    {!query && <button type="button" className={css.row} onClick={() => select('yoho助手')}>
      <span className={css.bot}><Bot size={18} /></span><span>yoho助手<small>AI 智能助手</small></span>
    </button>}
    <div className={css.list} onScroll={e => {
      const el = e.currentTarget;
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 55) next();
    }}>
      {items.map(person => <button type="button" key={person.uid} className={css.row}
        onClick={() => select(/yoho助手/i.test(person.displayName) ? person.uid : person.displayName)}>
        <AccountAvatar className={css.avatar} name={person.displayName} src={person.avatarUrl} />
        <span>{person.displayName}<small>UID {person.uid}</small></span>
      </button>)}
      {busy ? <div role="status" className={css.note}>加载中…</div> : error ?
        <button type="button" className={css.note} onClick={() => { setBusy(true); setError(false); setRetry(retry + 1); }}>加载失败，点击重试</button> :
        !items.length ? <div className={css.note}>{query ? '没有匹配的关注用户' : '暂无互关好友'}</div> :
        more && <button type="button" className={css.note} onClick={next}>加载更多</button>}
    </div>
  </section>;
}

export function CommentMentions({ typed, select, close, below }: {
  typed: string; select: PickName; close: () => void; below: boolean;
}) {
  const [search, setSearch] = useState('');
  useEffect(() => setSearch(''), [typed]);
  const query = (search || typed).trim();
  return <div role="dialog" aria-label="选择提及对象" className={css.panel} data-below={below}
    data-searching={!!query} onKeyDown={e => { if (e.key === 'Escape') close(); }}>
    <div className={css.search}>
      <Search size={15} />
      <input aria-label="搜索已关注用户" placeholder="搜索关注昵称或 UID" value={search} maxLength={80}
        onChange={e => setSearch(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }} />
      <button type="button" aria-label="关闭提及列表" onClick={close}><X size={16} /></button>
    </div>
    <div className={css.columns}>
      <People query="" select={select} />
      {query && <People key={query} query={query} select={select} />}
    </div>
  </div>;
}
