import type { CSSProperties } from 'react';
import { Film } from 'lucide-react';
import type { Video } from '@/lib/catalog';

export function VideoArtwork({ video, eager = false }: { video: Video; eager?: boolean }) {
  if (video.tile !== undefined) {
    const column = video.tile % 3;
    const row = Math.floor(video.tile / 3);
    const position = {
      '--tile-left': `${-column * 100}%`, '--tile-top': `${-row * 100}%`,
      '--tile-center-x': `${-(column + .5) * (100 / 3)}%`, '--tile-center-y': `${-(row + .5) * 50}%`,
    } as CSSProperties;
    return <span className="video-artwork art-sheet" style={position} aria-hidden="true">
      <img src="/media/sora-tiles.webp" alt="" loading={eager ? 'eager' : 'lazy'} decoding="async" />
    </span>;
  }
  if (video.cover) return <span className="video-artwork"><img src={video.cover} alt="" loading={eager ? 'eager' : 'lazy'} decoding="async" /></span>;
  return <span className="video-artwork artwork-empty" aria-hidden="true"><Film size={26} /></span>;
}
