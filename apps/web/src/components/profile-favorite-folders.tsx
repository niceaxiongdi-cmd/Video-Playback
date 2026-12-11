'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { FavoriteFolder, VideoRecord } from '@platform/shared';
import { api } from '@/lib/api';
import { catalogVideo, type Video } from '@/lib/catalog';
import { VideoGrid } from './video-card';

const uploadedId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

export function ProfileFavoriteFolders({ folders, catalog, error, retry }: {
  folders?: FavoriteFolder[]; catalog: Video[]; error?: string; retry: () => void;
}) {
  const [selectedId, setSelectedId] = useState<string>();
  const [resolved, setResolved] = useState<{ key: string; videos: Video[] }>();
  const selected = folders?.find((folder) => folder.id === selectedId) ?? folders?.[0];
  const byId = new Map(catalog.map((video) => [video.id, video]));
  const missing = selected?.videoIds.filter((id) => uploadedId.test(id) && !byId.has(id)).join(',') ?? '';
  const extra = resolved?.key === missing ? resolved.videos : undefined;
  for (const video of extra ?? []) byId.set(video.id, video);
  const items = selected?.videoIds.flatMap((id) => byId.get(id) ?? []) ?? [];

  useEffect(() => {
    if (!missing) return;
    const controller = new AbortController();
    void Promise.allSettled(missing.split(',').map((id) => api<VideoRecord>(`/videos/${id}`, { signal: controller.signal })))
      .then((results) => {
        if (!controller.signal.aborted) setResolved({ key: missing, videos: results.flatMap((result) =>
          result.status === 'fulfilled' ? [catalogVideo(result.value)] : []) });
      });
    return () => controller.abort();
  }, [missing]);

  if (error) return <p role="alert">{error} <button className="text-link" type="button" onClick={retry}>重试</button></p>;
  if (!folders) return <p role="status">正在加载收藏夹…</p>;

  return <>
    <div className="favorite-folder-tabs" role="group" aria-label="切换收藏夹">
      {folders.map(({ id, name }) => <button className="button button-subtle" key={id} type="button"
        aria-pressed={id === selected?.id} onClick={() => setSelectedId(id)}>{name}</button>)}
    </div>
    {items.length ? <VideoGrid videos={items} /> : missing && !extra ? <p role="status">正在加载收藏视频…</p>
      : <div className="empty-state"><p>这个收藏夹暂无可观看的视频。</p><Link className="button button-subtle" href="/">发现视频</Link></div>}
  </>;
}
