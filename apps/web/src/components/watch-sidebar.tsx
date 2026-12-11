import type { VideoEpisode } from '@platform/shared';
import Link from 'next/link';
import { creatorHref, formatVideoDate, type Video, type WatchRecommendations } from '@/lib/catalog';
import { EpisodeList } from './episode-list';
import { VideoArtwork } from './video-artwork';
import styles from './watch-sidebar.module.css';

const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeZone: 'Asia/Shanghai' });

function RecommendationList({ items }: { items: Video[] }) {
  return <ul className={styles.recommendations}>
    {items.map((item) => <li className={styles.recommendation} key={item.id}>
      <div className={styles.cover}>
        <VideoArtwork video={item} />
        {item.duration && <span className="duration">{item.duration}</span>}
      </div>
      <div className={styles.details}>
        <Link className={styles.videoLink} href={`/watch/${item.id}`} prefetch={false}>{item.title}</Link>
        <p className={styles.description} title={item.description || undefined}>{item.description || '暂无简介'}</p>
        {item.publishedAt ? <time dateTime={item.publishedAt}>{formatVideoDate(item.publishedAt, dateFormat)}</time> : <span>发布日期未标注</span>}
        <Link className={styles.creatorLink} href={creatorHref(item)} prefetch={false}>{item.creator}</Link>
      </div>
    </li>)}
  </ul>;
}

export function WatchSidebar({ currentId, episodes, recommendations }: {
  currentId: string; episodes: VideoEpisode[]; recommendations: WatchRecommendations;
}) {
  const { related, others } = recommendations;
  return <aside className={styles.sidebar} aria-label="选集与相关推荐">
    {episodes.length > 1 && <EpisodeList episodes={episodes} currentId={currentId} />}
    {related.length > 0 && <section aria-labelledby="watch-related-title">
      <h2 id="watch-related-title">相关推荐</h2>
      <RecommendationList items={related} />
    </section>}
    {others.length > 0 && <section aria-labelledby="watch-more-title">
      <h2 id="watch-more-title">{related.length ? '更多推荐' : '推荐视频'}</h2>
      <RecommendationList items={others} />
    </section>}
  </aside>;
}
