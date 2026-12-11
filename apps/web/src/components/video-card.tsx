'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import { formatViews, type Video } from '@/lib/catalog';
import { VideoArtwork } from './video-artwork';

export function VideoCard({ video, progress }: { video: Video; progress?: { position: number; duration?: number; completed?: boolean } }) {
  const [preview, setPreview] = useState(false);
  const [playing, setPlaying] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const clip = video.clip?.startsWith('/api/videos/') ? video.clip + '?quality=preview' : video.qualities?.[0]?.src ?? video.clip;

  useEffect(() => () => clearTimeout(timer.current), []);

  function stopPreview() {
    clearTimeout(timer.current);
    setPreview(false);
    setPlaying(false);
  }

  return (
    <article className="video-card">
      <Link href={`/watch/${video.id}`} className="video-card-link">
        <div className="thumbnail" onPointerEnter={(event) => {
          if (clip && event.pointerType === 'mouse') timer.current = setTimeout(() => setPreview(true), 180);
        }} onPointerLeave={stopPreview} onPointerCancel={stopPreview}>
          <VideoArtwork video={video} />
          {preview && clip && <video className="thumbnail-preview" data-playing={playing} src={clip}
            autoPlay muted playsInline loop aria-hidden="true" onPlaying={() => setPlaying(true)} onError={stopPreview} />}
          {video.duration && <span className="duration">{video.duration}</span>}
          {!playing && <span className="thumbnail-play" aria-hidden="true"><Play size={20} fill="currentColor" /></span>}
          {progress?.duration && progress.duration > 0 ? <progress className="thumbnail-progress" aria-label="观看进度"
            max={progress.duration} value={progress.completed ? progress.duration : progress.position} /> : null}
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
