import type { PageResult, VideoRecord } from '@platform/shared';
import { cache } from 'react';
import { catalogVideo, videos } from './catalog';

function request(path: string) {
  const origin = process.env.API_ORIGIN ?? `http://127.0.0.1:${process.env.API_PORT ?? 4000}`;
  return fetch(`${origin}/api/videos${path}`, { cache: 'no-store', signal: AbortSignal.timeout(3000) });
}

export async function getPublicVideos(query = '') {
  try {
    const params = new URLSearchParams({ q: query });
    const response = await request(`?${params}`);
    if (!response.ok) return [];
    return ((await response.json()) as VideoRecord[]).map(catalogVideo);
  } catch {
    return [];
  }
}

export async function getPublicSearch(query: string, page: number, pageSize: number) {
  try {
    const params = new URLSearchParams({ q: query, page: String(page), limit: String(pageSize) });
    const response = await request(`/search?${params}`);
    if (!response.ok) return { videos: [], total: 0 };
    const result = await response.json() as PageResult<VideoRecord>;
    return { videos: result.items.map(catalogVideo), total: result.total };
  } catch {
    return { videos: [], total: 0 };
  }
}

export const getPublicVideo = cache(async (id: string) => {
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) return null;
  try {
    const response = await request(`/${encodeURIComponent(id)}`);
    if (response.status === 404) return null;
    if (response.ok) return catalogVideo(await response.json() as VideoRecord);
  } catch { /* The page displays an unavailable state. */ }
  return undefined;
});

export async function getCatalogVideo(id: string) {
  return videos.find((video) => video.id === id) ?? await getPublicVideo(id);
}
