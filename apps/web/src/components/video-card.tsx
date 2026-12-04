import Link from 'next/link';
import { Play } from 'lucide-react';
import { formatViews, type Video } from '@/lib/catalog';
import { VideoArtwork } from './video-artwork';

export function VideoCard({ video, play = false }: { video: Video; play?: boolean }) {
  return (
    <article className="video-card">
      <Link href={`/${play ? 'watch' : 'video'}/${video.id}`} className="video-card-link">
        <div className="thumbnail">
          <VideoArtwork video={video} />
          {video.duration && <span className="duration">{video.duration}</span>}
          <span className="thumbnail-play" aria-hidden="true"><Play size={20} fill="currentColor" /></span>
        </div>
        <h3>{video.title}</h3>
        <p>{video.views !== undefined ? <><Play size={12} /> {formatViews(video.views)} 次观看</> : <>{video.category} <span aria-hidden="true">·</span> {video.creator}</>}</p>
      </Link>
    </article>
  );
}

export function VideoGrid({ videos }: { videos: Video[] }) {
  return <div className="video-grid">{videos.map((video) => <VideoCard key={video.id} video={video} />)}</div>;
}
