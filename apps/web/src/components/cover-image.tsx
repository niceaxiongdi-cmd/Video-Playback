'use client';

import { Film } from 'lucide-react';
import { useState } from 'react';

export function CoverImage({ src, eager }: { src: string; eager: boolean }) {
  const [failed, setFailed] = useState(false);
  return failed
    ? <span className="video-artwork artwork-empty" aria-hidden="true"><Film size={26} /></span>
    : <span className="video-artwork"><img src={src} alt="" loading={eager ? 'eager' : 'lazy'} decoding="async" onError={() => setFailed(true)} /></span>;
}
