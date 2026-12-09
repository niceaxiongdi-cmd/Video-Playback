import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { ChevronRight, Play } from 'lucide-react';
import { Player } from '@/components/player';
import { VideoArtwork } from '@/components/video-artwork';
import { WatchEngagement } from '@/components/watch-engagement';
import { formatViews, mascotArtwork, relatedVideos, videos } from '@/lib/catalog';
import { getCatalogVideo } from '@/lib/server-catalog';

type WatchPageProps = { params: Promise<{ id: string }> };

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: WatchPageProps): Promise<Metadata> {
  const video = await getCatalogVideo((await params).id);
  return { title: video?.title ?? '播放视频' };
}

export default async function WatchPage({ params }: WatchPageProps) {
  const video = await getCatalogVideo((await params).id);
  if (video === null) notFound();
  if (!video) return <p className="empty-state" role="alert">视频服务暂时不可用，请稍后重试。</p>;
  const playlist = [video, ...relatedVideos(video).filter((item) => item.clip).slice(0, 5)];

  return <section className="watch-page panel">
    <div className="watch-layout">
      <div className="watch-main">
        <Player key={video.id} video={video} />
        <header className="watch-heading">
          <h1>{video.title}{video.episode && <span>{video.episode}</span>}</h1>
          {video.views !== undefined && <div className="watch-meta"><span><Play size={13} /> {formatViews(video.views)} 次观看</span></div>}
          <details className="watch-details">
            <summary>视频详情 <ChevronRight size={14} aria-hidden="true" /></summary>
            <p className="video-description">{video.description || '暂无简介。'}</p>
            <Link className="text-link" href={`/video/${video.id}`}>查看作品页</Link>
          </details>
        </header>
        <WatchEngagement key={video.id} videoId={video.id} persisted={!videos.some((sample) => sample.id === video.id)}>
          <div className="watch-author">
            <img className="comment-avatar" src={mascotArtwork} alt="" width={44} height={44} />
            <div><strong>{video.creator}</strong><p>{video.category}</p></div>
          </div>
        </WatchEngagement>
      </div>
      <aside className="play-queue" aria-labelledby="queue-title">
        <h2 id="queue-title">播放列表 <small>（{playlist.length}）</small></h2>
        <ul>{playlist.map((item) => <li key={item.id}>
          <Link className="queue-row" href={`/watch/${item.id}`} aria-current={item.id === video.id ? 'page' : undefined}>
            <div className="queue-thumbnail"><VideoArtwork video={item} />{item.duration && <span className="duration">{item.duration}</span>}</div>
            <div><strong>{item.title}</strong><span>{item.id === video.id ? '正在观看' : item.episode ?? item.category}</span></div>
          </Link>
        </li>)}</ul>
      </aside>
    </div>
  </section>;
}
