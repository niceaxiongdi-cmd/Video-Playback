'use client';

import { useMemo, useSyncExternalStore } from 'react';
import { retiredSampleVideoIds } from '@platform/shared/built-in-video-ids.js';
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
  likes: string[];
  history: Record<string, HistoryEntry>;
  drafts: Draft[];
  comments: LocalComment[];
  watchLater: Video[];
  dismissedVideos: string[];
}

const empty: Library = { favorites: [], likes: [], history: {}, drafts: [], comments: [], watchLater: [], dismissedVideos: [] };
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
      history: Object.fromEntries(Object.entries(library.history).filter(([id]) => !retiredSamples.has(id))),
      watchLater: library.watchLater.filter(({ id }) => !retiredSamples.has(id)),
    };
  }, [current]);
}

export function getWatchProgress(id: string) {
  return parse(snapshot()).history[id];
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

function toggleVideo(field: 'favorites' | 'likes', id: string) {
  return update((library) => ({
    ...library,
    [field]: library[field].includes(id) ? library[field].filter((item) => item !== id) : [...library[field], id],
  }));
}

export function toggleFavorite(id: string) {
  return toggleVideo('favorites', id);
}

export function toggleLike(id: string) {
  return toggleVideo('likes', id);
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

export function savePosition(id: string, position: number, duration: number, completed: boolean) {
  return update((library) => ({
    ...library,
    history: { ...library.history, [id]: { position, duration, completed, viewedAt: Date.now() } },
  }));
}

export function removeHistory(id: string) {
  return update((library) => {
    const history = { ...library.history };
    delete history[id];
    return { ...library, history };
  });
}
