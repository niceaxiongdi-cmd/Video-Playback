import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { ChevronRight, Play } from 'lucide-react';
import { Player } from '@/components/player';
import { FilmSource } from '@/components/film-source';
import { WatchEngagement } from '@/components/watch-engagement';
import { WatchSidebar } from '@/components/watch-sidebar';
import { VideoAnalysis } from '@/components/video-analysis';
import { VideoVisual } from '@/components/video-visual';
import { creatorHref, formatViews, mascotArtwork, videos } from '@/lib/catalog';
import { getCatalogVideo, getPublicEpisodes, getWatchRecommendations } from '@/lib/server-catalog';
import { WatchPlayback } from '@/lib/watch-playback';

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
  const [episodes, recommendations] = await Promise.all([
    video.seriesName ? getPublicEpisodes(video.id) : [],
    getWatchRecommendations(video),
  ]);
  const episodeLabel = video.episodeNumber ? `第 ${video.episodeNumber} 集` : video.episode;

  return <section className="watch-page panel">
    <div className="watch-layout">
      <div className="watch-main">
        <WatchPlayback>
          <WatchEngagement key={video.id} videoId={video.id} canWatchTogether={Boolean(video.clip)} persisted={!videos.some((sample) => sample.id === video.id)}
            author={<div className="watch-author">
              <img className="comment-avatar" src={mascotArtwork} alt="" width={44} height={44} />
              <div><Link className="text-link" href={creatorHref(video)}><strong>{video.creator}</strong></Link><p>{video.category}</p></div>
            </div>}
          >
            <Player key={video.id} video={video} />
            {video.creatorUid && <VideoAnalysis key={'summary-' + video.id} id={video.id} />}
            {video.creatorUid && <VideoVisual key={'visual-' + video.id} id={video.id} />}
            <header className="watch-heading">
              <h1>{video.title}{episodeLabel && <span>{episodeLabel}</span>}</h1>
              {video.views !== undefined && <div className="watch-meta"><span><Play size={13} /> {formatViews(video.views)} 次观看</span></div>}
              <details className="watch-details">
                <summary>视频详情 <ChevronRight size={14} aria-hidden="true" /></summary>
                <p className="video-description">{video.description || '暂无简介。'}</p>
              </details>
              {video.openSource && <FilmSource source={video.openSource} />}
            </header>
          </WatchEngagement>
        </WatchPlayback>
      </div>
      <WatchSidebar currentId={video.id} episodes={episodes} recommendations={recommendations} />
    </div>
  </section>;
}
