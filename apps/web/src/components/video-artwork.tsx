import { Film } from 'lucide-react';
import type { Video } from '@/lib/catalog';
import { CoverImage } from './cover-image';

export function VideoArtwork({ video, eager = false }: { video: Video; eager?: boolean }) {
  if (video.cover) return <CoverImage key={video.cover} src={video.cover} eager={eager} />;
  return <span className="video-artwork artwork-empty" aria-hidden="true"><Film size={26} /></span>;
}
