'use client';

import { Clock } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { setWatchLater, useLibrary } from '@/lib/local-library';

export function WatchLaterList() {
  const { watchLater } = useLibrary();
  const [error, setError] = useState('');

  return <>
    {watchLater.length ? <ul className="draft-list" aria-label="稍后观看列表">
      {watchLater.map((video) => <li key={video.id} className="panel">
        <Clock size={20} aria-hidden="true" />
        <div className="draft-summary">
          <Link className="text-link" href={`/${video.clip ? 'watch' : 'video'}/${video.id}`}>{video.title}</Link>
          <p>{video.creator}</p>
        </div>
        <button type="button" className="button button-subtle" aria-label={`移出稍后观看 ${video.title}`}
          onClick={() => setError(setWatchLater(video, false) ? '' : '无法更新稍后观看列表。')}>移出</button>
      </li>)}
    </ul> : <p className="empty-state">还没有添加稍后观看的视频。</p>}
    {error && <p className="form-status" role="alert">{error}</p>}
  </>;
}
