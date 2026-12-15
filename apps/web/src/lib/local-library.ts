'use client';

import { useMemo, useSyncExternalStore } from 'react';
import { retiredSampleVideoIds } from '@platform/shared/built-in-video-ids.js';
import type { FavoriteFolder } from '@platform/shared';
import type { Video } from './catalog';

const key = 'frame-library-v1';
const updateEvent = 'frame-library-update';
const retiredSamples = new Set(retiredSampleVideoIds);

export type DraftStatus = 'draft' | 'review' | 'approved' | 'rejected';
export const draftLabels: Record<DraftStatus, string> = {
  draft: '草稿', review: '待审核', approved: '已通过', rejected: '需修改',
};

export interface Draft {
  id: string;
  title: string;
  description: string;
  category: string;
  fileName: string;
  tags: string[];
  updatedAt: number;
  status: DraftStatus;
}

interface HistoryEntry {
  ownerId?: string | null;
  position: number;
  viewedAt: number;
  duration?: number;
  completed?: boolean;
}

export interface LocalComment {
  id: string;
  videoId: string;
  author: string;
  text: string;
  createdAt: number;
}

interface Library {
  favorites: string[];
  favoriteFolders: FavoriteFolder[];
  likes: string[];
  history: Record<string, HistoryEntry>;
  drafts: Draft[];
  comments: LocalComment[];
  watchLater: Video[];
  dismissedVideos: string[];
}

const empty: Library = { favorites: [], favoriteFolders: [], likes: [], history: {}, drafts: [], comments: [], watchLater: [], dismissedVideos: [] };
const emptySnapshot = JSON.stringify(empty);

function snapshot() {
  try {
    return localStorage.getItem(key) ?? emptySnapshot;
  } catch {
    return emptySnapshot;
  }
}

function parse(value: string): Library {
  try {
    const stored = JSON.parse(value) as Partial<Library> | null;
    if (!stored || typeof stored !== 'object') return empty;
    return {
      ...empty,
      ...stored,
      drafts: (stored.drafts ?? []).map((draft, index) => ({
        ...draft,
        id: draft.id ?? `legacy-${index}`,
        updatedAt: draft.updatedAt ?? 0,
        status: draft.status ?? 'draft',
        tags: draft.tags ?? [],
      })),
    };
  } catch {
    return empty;
  }
}

function subscribe(listener: () => void) {
  window.addEventListener('storage', listener);
  window.addEventListener(updateEvent, listener);
  return () => {
    window.removeEventListener('storage', listener);
    window.removeEventListener(updateEvent, listener);
  };
}

export function useLibrary() {
  const current = useSyncExternalStore(subscribe, snapshot, () => emptySnapshot);
  return useMemo(() => {
    const library = parse(current);
    return {
      ...library,
      favorites: library.favorites.filter((id) => !retiredSamples.has(id)),
      favoriteFolders: library.favoriteFolders.map((folder) => ({
        ...folder, videoIds: folder.videoIds.filter((id) => !retiredSamples.has(id)),
      })),
      history: Object.fromEntries(Object.entries(library.history).filter(([id]) => !retiredSamples.has(id))),
      watchLater: library.watchLater.filter(({ id }) => !retiredSamples.has(id)),
    };
  }, [current]);
}

export function getWatchProgress(id: string, ownerId?: string) {
  const entry = parse(snapshot()).history[id];
  return !entry?.ownerId || entry.ownerId === ownerId ? entry : undefined;
}

function update(change: (library: Library) => Library) {
  try {
    localStorage.setItem(key, JSON.stringify(change(parse(snapshot()))));
    window.dispatchEvent(new Event(updateEvent));
    return true;
  } catch {
    return false;
  }
}

export function createLocalFavoriteFolder(folder: FavoriteFolder) {
  return update((library) => ({ ...library, favoriteFolders: [...library.favoriteFolders, folder] }));
}

export function setLocalFavorite(folderId: string, videoId: string, saved: boolean) {
  const membership = (ids: string[]) => saved ? [videoId, ...ids.filter((id) => id !== videoId)] : ids.filter((id) => id !== videoId);
  return update((library) => folderId === 'default'
    ? { ...library, favorites: membership(library.favorites) }
    : { ...library, favoriteFolders: library.favoriteFolders.map((folder) => folder.id === folderId
      ? { ...folder, videoIds: membership(folder.videoIds) } : folder) });
}

const favoriteImportKey = 'frame-favorites-import-v1';

export function claimLegacyFavorites(accountId: string) {
  try {
    const claim = JSON.parse(localStorage.getItem(favoriteImportKey) ?? 'null') as { accountId?: string; complete?: boolean } | null;
    if (claim && (claim.complete || claim.accountId !== accountId)) return [];
    const ids = parse(snapshot()).favorites.filter((id) => typeof id === 'string' && !retiredSamples.has(id));
    if (ids.length) localStorage.setItem(favoriteImportKey, JSON.stringify({ accountId, complete: false }));
    return ids;
  } catch {
    return [];
  }
}

export function finishLegacyFavoritesImport(accountId: string) {
  try {
    localStorage.setItem(favoriteImportKey, JSON.stringify({ accountId, complete: true }));
  } catch { /* Repeating the import is safe if storage is unavailable. */ }
}

export function toggleLike(id: string) {
  return update((library) => ({
    ...library, likes: library.likes.includes(id) ? library.likes.filter((item) => item !== id) : [...library.likes, id],
  }));
}

export function setWatchLater(video: Video, saved: boolean) {
  return update((library) => {
    const remaining = library.watchLater.filter((item) => item.id !== video.id);
    return { ...library, watchLater: saved ? [video, ...remaining] : remaining };
  });
}

export function setVideoDismissed(id: string, dismissed: boolean) {
  return update((library) => {
    const remaining = library.dismissedVideos.filter((item) => item !== id);
    return { ...library, dismissedVideos: dismissed ? [...remaining, id] : remaining };
  });
}

export function savePosition(id: string, position: number, duration: number, completed: boolean, ownerId?: string) {
  return update((library) => ({
    ...library,
    history: { ...library.history, [id]: { position, duration, completed, ownerId: ownerId ?? null, viewedAt: Date.now() } },
  }));
}

export function markHistoryOwner(entries: [string, number][], ownerId: string) {
  return update(library => {
    const history = { ...library.history };
    for (const [id, viewedAt] of entries) {
      const entry = history[id];
      if (entry && entry.ownerId === undefined && entry.viewedAt === viewedAt)
        history[id] = { ...entry, ownerId };
    }
    return { ...library, history };
  });
}

export function removeHistory(id: string) {
  return update((library) => {
    const history = { ...library.history };
    delete history[id];
    return { ...library, history };
  });
}
