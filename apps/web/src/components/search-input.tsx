'use client';

import type { PageResult, PublicUser, VideoRecord } from '@platform/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useState, type KeyboardEvent } from 'react';
import { api } from '@/lib/api';
import { searchVideos } from '@/lib/catalog';
import { accountStatusText } from '@/lib/account-status';
import styles from './search-input.module.css';

type Option = { href: string; title: string; detail: string; group: '用户' | '视频' };
const groups = ['用户', '视频'] as const;

export function SearchInput({ initialValue = '', label }: { initialValue?: string; label: string }) {
  const router = useRouter();
  const listId = useId();
  const [value, setValue] = useState(initialValue);
  const [open, setOpen] = useState(false);
  const [composing, setComposing] = useState(false);
  const [active, setActive] = useState(-1);
  const [result, setResult] = useState<{ query: string; options: Option[] }>();
  const query = value.trim();
  const options = result?.query === query ? result.options : [];
  const expanded = open && !composing && options.length > 0;

  useEffect(() => {
    if (!open || !query || composing) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const params = new URLSearchParams({ q: query, limit: '5' });
      const [people, videos] = await Promise.allSettled([
        api<PageResult<PublicUser>>(`/users/search?${params}`, { signal: controller.signal }),
        api<PageResult<VideoRecord>>(`/videos/search?${params}`, { signal: controller.signal }),
      ]);
      if (controller.signal.aborted) return;
      const users = people.status === 'fulfilled' ? people.value.items : [];
      const published = videos.status === 'fulfilled' ? videos.value.items : [];
      const films = [...published, ...searchVideos(query).slice(0, 5 - published.length)];
      setResult({ query, options: [
        ...users.map((user): Option => ({ href: `/users/${user.uid}`, title: user.displayName,
          detail: [`UID ${user.uid}`, accountStatusText[user.status]].filter(Boolean).join(' · '), group: '用户' })),
        ...films.map((film): Option => ({ href: `/video/${film.id}`, title: film.title, detail: film.creator, group: '视频' })),
      ] });
    }, 220);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [open, query, composing]);

  useEffect(() => {
    if (expanded && active >= 0) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [active, expanded, listId]);

  function dismiss() { setOpen(false); setActive(-1); }

  function keyboard(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && open) { event.preventDefault(); dismiss(); return; }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      setOpen(true);
      if (!options.length) return;
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((index) => index < 0 ? (step === 1 ? 0 : options.length - 1) : (index + step + options.length) % options.length);
    }
    if (event.key === 'Enter') {
      const selection = expanded && options[active];
      if (selection) { event.preventDefault(); router.push(selection.href); }
      dismiss();
    }
  }

  return <div className={styles.root} onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) dismiss();
  }}>
    <input type="search" role="combobox" name="q" aria-label={label} placeholder="搜索视频、昵称或 UID" maxLength={160}
      value={value} autoComplete="off" aria-autocomplete="list" aria-expanded={expanded} aria-controls={expanded ? listId : undefined}
      aria-activedescendant={expanded && active >= 0 ? `${listId}-${active}` : undefined}
      onFocus={() => setOpen(true)} onKeyDown={keyboard}
      onChange={(event) => { setValue(event.target.value); setActive(-1); setOpen(true); }}
      onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)} />
    {expanded && <div className={styles.options} id={listId} role="listbox" aria-label="搜索联想">
      {groups.map((group) => {
        const items = options.filter((option) => option.group === group);
        if (!items.length) return null;
        return <div role="group" aria-label={group} key={group}>
          <p aria-hidden="true">{group}</p>
          {items.map((item) => {
            const index = options.indexOf(item);
            return <Link key={item.href} id={`${listId}-${index}`} href={item.href} role="option" tabIndex={-1}
              aria-selected={index === active} prefetch={false} onMouseDown={(event) => event.preventDefault()} onClick={dismiss}>
              <strong>{item.title}</strong><small>{item.detail}</small>
            </Link>;
          })}
        </div>;
      })}
    </div>}
  </div>;
}
