'use client';

import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import type { Video } from '@/lib/catalog';
import { useLibrary } from '@/lib/local-library';
import { VideoArtwork } from './video-artwork';

export function ResumeWatching({ videos }: { videos: Video[] }) {
  const { history } = useLibrary();
  const resume = videos.filter(({ id }) => history[id]?.position > 0 && !history[id].completed)
    .sort((a, b) => history[b.id].viewedAt - history[a.id].viewedAt).slice(0, 3);
  if (!resume.length) return null;

  return <section className="panel resume-panel" aria-labelledby="resume-heading">
    <div className="section-heading"><h2 id="resume-heading">继续观看</h2><Link className="text-link" href="/profile?tab=history">观看历史 <ChevronRight size={14} /></Link></div>
    <div className="resume-list">{resume.map((video) => <Link key={video.id} className="queue-row" href={`/watch/${video.id}`}>
      <div className="queue-thumbnail"><VideoArtwork video={video} /></div>
      <div><strong>{video.title}</strong>{history[video.id].duration && <progress aria-label="观看进度" max={history[video.id].duration} value={history[video.id].position} />}</div>
    </Link>)}</div>
  </section>;
}
