'use client';

import { useState, type ReactNode } from 'react';
import { Comments } from './comments';
import { VideoActions } from './video-actions';

export function WatchEngagement({ videoId, persisted, canWatchTogether, children }: { videoId: string; persisted: boolean; canWatchTogether: boolean; children: ReactNode }) {
  const [count, setCount] = useState<number | null>(null);

  return <>
    <div className="watch-action-row"><VideoActions id={videoId} commentCount={count} persisted={persisted} canWatchTogether={canWatchTogether} /></div>
    {children}
    <Comments videoId={videoId} persisted={persisted} count={count} onCount={setCount} />
  </>;
}
