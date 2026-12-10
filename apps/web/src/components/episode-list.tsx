'use client';

import type { VideoEpisode } from '@platform/shared';
import { Grid2X2, List } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import styles from './watch-sidebar.module.css';

type Layout = 'grid' | 'list';
const preference = 'soraplay:episode-layout';

export function EpisodeList({ episodes, currentId }: { episodes: VideoEpisode[]; currentId: string }) {
  const [layout, setLayout] = useState<Layout>('grid');
  useEffect(() => {
    try {
      if (localStorage.getItem(preference) === 'list') setLayout('list');
    } catch { /* The layout remains selectable without storage. */ }
  }, []);

  function choose(next: Layout) {
    setLayout(next);
    try { localStorage.setItem(preference, next); } catch { /* The current choice still works. */ }
  }

  return <section aria-labelledby="watch-episodes-title">
    <div className={styles.episodeHeader}>
      <h2 id="watch-episodes-title">选集 <small>{episodes.length} 集</small></h2>
      <div className={styles.layoutOptions} role="group" aria-label="选集排列方式">
        <button type="button" aria-pressed={layout === 'grid'} onClick={() => choose('grid')}><Grid2X2 size={15} aria-hidden="true" />方块</button>
        <button type="button" aria-pressed={layout === 'list'} onClick={() => choose('list')}><List size={15} aria-hidden="true" />列表</button>
      </div>
    </div>
    <ol className={styles.episodes} data-layout={layout}>
      {episodes.map(({ id, title, episodeNumber }) => <li key={id}>
        <Link className={styles.episode} href={`/watch/${id}`} prefetch={false} aria-current={id === currentId ? 'page' : undefined}
          aria-label={`第 ${episodeNumber} 集 ${title}`} title={title}>
          <span>{layout === 'grid' ? episodeNumber : `第 ${episodeNumber} 集`}</span>
          {layout === 'list' && <span className={styles.episodeTitle}>{title}</span>}
        </Link>
      </li>)}
    </ol>
  </section>;
}
