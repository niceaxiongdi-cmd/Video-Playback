import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Play } from 'lucide-react';
import { VideoActions } from '@/components/video-actions';
import { VideoArtwork } from '@/components/video-artwork';
import { VideoGrid } from '@/components/video-card';
import { formatViews, relatedVideos } from '@/lib/catalog';
import { getCatalogVideo } from '@/lib/server-catalog';

type DetailProps = { params: Promise<{ id: string }> };

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: DetailProps): Promise<Metadata> {
  const video = await getCatalogVideo((await params).id);
  return { title: video?.title ?? '视频详情', description: video?.description };
}

export default async function VideoDetailPage({ params }: DetailProps) {
  const video = await getCatalogVideo((await params).id);
  if (video === null) notFound();
  if (!video) return <p className="empty-state" role="alert">视频服务暂时不可用，请稍后重试。</p>;

  return <div className="detail-page">
    <section className="panel detail-overview" aria-labelledby="detail-title">
      <div className="detail-poster"><VideoArtwork video={video} eager /><span>{video.title}</span></div>
      <div className="detail-intro">
        <h1 id="detail-title">{video.title}</h1>
        <p className="detail-meta">{video.category} <span>·</span> {video.creator}{video.views !== undefined && ` · ${formatViews(video.views)} 次观看`}</p>
        {video.description && <p className="video-description">{video.description}</p>}
        {video.tags?.length ? <ul className="detail-tags">{video.tags.map((tag) => <li className="tag" key={tag}>{tag}</li>)}</ul> : null}
        <div className="detail-actions">
          {video.clip && <Link href={`/watch/${video.id}`} className="button button-primary"><Play size={16} fill="currentColor" /> 立即播放</Link>}
          <VideoActions key={video.id} id={video.id} follow={Boolean(video.episode)} />
        </div>
      </div>
    </section>
    <section className="panel detail-episodes" aria-labelledby="episodes-title">
      <div className="section-heading"><h2 id="episodes-title">选集 <small>（{video.clip ? '1' : '0'}话）</small></h2></div>
      {video.clip ? <div className="episode-grid"><Link className="episode-link" href={`/watch/${video.id}`}><Play size={14} />{video.episode ?? '正片'}</Link></div> : <p className="muted">暂无可播放分集。</p>}
    </section>
    <section className="panel" aria-labelledby="related-title">
      <div className="section-heading"><h2 id="related-title">相关推荐</h2></div>
      <VideoGrid videos={relatedVideos(video).slice(0, 3)} />
    </section>
  </div>;
}
