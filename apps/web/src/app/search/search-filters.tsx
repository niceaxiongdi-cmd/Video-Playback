'use client';

import { useRouter } from 'next/navigation';
import { useOptimistic, useState, useTransition } from 'react';
import styles from './search.module.css';

interface FilterGroup {
  name: string;
  label: string;
  options: readonly { id: string; label: string }[];
  value?: string;
  defaultValue?: string;
}

export function SearchFilters({ groups, href }: { groups: FilterGroup[]; href: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(() => groups.some(({ value }) => value !== undefined));
  const [selected, setSelected] = useOptimistic<Record<string, string>>(Object.fromEntries(
    groups.map(({ name, value, defaultValue = '' }) => [name, value ?? defaultValue]),
  ));
  const [, startTransition] = useTransition();
  const filtered = groups.some(({ name, defaultValue = '' }) => selected[name] !== defaultValue);

  function select(name: string, value: string) {
    const next = { ...selected, [name]: value };
    const url = new URL(href, window.location.origin);
    for (const { name, defaultValue = '' } of groups) {
      if (next[name] !== defaultValue) url.searchParams.set(name, next[name]);
    }
    startTransition(() => {
      setSelected(next);
      router.replace(url.pathname + url.search, { scroll: false });
    });
  }

  return <details className={styles.filter} open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary data-filtered={filtered}>筛选</summary>
    {groups.length ? <div className={styles.filterPanel} role="region" aria-label="筛选搜索结果">
      {groups.map(({ name, label, options }) => {
        const labelId = `search-filter-${name}`;
        return <div key={name} className={styles.filterRow} role="group" aria-labelledby={labelId}>
          <span id={labelId}>{label}</span>
          <div className={styles.choices}>
            {options.map(({ id, label: option }) => <label key={id}>
              <input type="radio" name={name} value={id} checked={id === selected[name]} onChange={() => select(name, id)} />
              <span>{option}</span>
            </label>)}
          </div>
        </div>;
      })}
    </div> : <p className={styles.filterPanel}>此分类暂无可用筛选条件。</p>}
  </details>;
}
