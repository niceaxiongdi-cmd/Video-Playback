'use client';

import { useState, type ReactNode } from 'react';
import { useLibrary } from '@/lib/local-library';
import { Comments } from './comments';
import { VideoActions } from './video-actions';

export function WatchEngagement({ videoId, persisted, children }: { videoId: string; persisted: boolean; children: ReactNode }) {
  const [onlineCount, setOnlineCount] = useState<number | null>(null);
  const { comments } = useLibrary();
  const count = persisted ? onlineCount : comments.filter((comment) => comment.videoId === videoId).length;

  return <>
    <div className="watch-action-row"><VideoActions id={videoId} commentCount={count} persisted={persisted} /></div>
    {children}
    <Comments videoId={videoId} persisted={persisted} count={count} onCount={setOnlineCount} />
  </>;
}
