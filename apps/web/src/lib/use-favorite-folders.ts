'use client';

import { useEffect, useMemo, useState } from 'react';
import type { FavoriteFolder } from '@platform/shared';
import { defaultFavoriteFolderName } from '@platform/shared/favorite-folders.js';
import { useAccount } from './account';
import { api } from './api';
import { claimLegacyFavorites, createLocalFavoriteFolder, finishLegacyFavoritesImport, setLocalFavorite, useLibrary } from './local-library';

const resource = '/favorite-folders';

export function useFavoriteFolders() {
  const { user, loading, error: accountError, retry: retryAccount } = useAccount();
  const { favorites, favoriteFolders } = useLibrary();
  const [remote, setRemote] = useState<{ owner: string; folders?: FavoriteFolder[]; error?: string }>();
  const [reload, setReload] = useState(0);
  const owner = user?.id;
  const scoped = remote?.owner === owner ? remote : undefined;
  const local = useMemo(() => [{ id: 'default', name: defaultFavoriteFolderName, videoIds: favorites }, ...favoriteFolders], [favorites, favoriteFolders]);
  const folders = owner ? scoped?.folders : local;
  const error = scoped?.error || accountError;

  useEffect(() => {
    if (loading || !owner) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load(accountId: string) {
      try {
        const ids = claimLegacyFavorites(accountId);
        for (let offset = 0; offset < ids.length && !signal.aborted; offset += 100) {
          await api(resource + '/import-default', { method: 'PUT', body: { videoIds: ids.slice(offset, offset + 100) }, signal });
        }
        if (signal.aborted) return;
        if (ids.length) finishLegacyFavoritesImport(accountId);
        const items = await api<FavoriteFolder[]>(resource, { signal });
        if (!signal.aborted) setRemote({ owner: accountId, folders: items });
      } catch (cause) {
        if (!signal.aborted) setRemote({ owner: accountId, error: (cause as Error).message });
      }
    }
    void load(owner);
    return () => controller.abort();
  }, [owner, loading, reload]);

  async function create(input: string) {
    const name = input.normalize('NFC').trim();
    if (!name || name.length > 40 || /[\x00-\x1f\x7f]/.test(name)) throw new Error('请输入 1 到 40 个字符的收藏夹名称。');
    if (folders?.some((folder) => folder.name === name)) throw new Error('已存在同名收藏夹。');
    if (!owner) {
      if (!createLocalFavoriteFolder({ id: 'local:' + name, name, videoIds: [] })) {
        throw new Error('浏览器无法保存收藏夹。');
      }
      return;
    }
    const folder = await api<FavoriteFolder>(resource, { method: 'POST', body: { name } });
    setRemote((current) => current?.owner === owner && current.folders
      ? { owner, folders: [...current.folders, folder] } : current);
  }

  async function setMembership(folderId: string, videoId: string, saved: boolean) {
    if (!owner) {
      if (!setLocalFavorite(folderId, videoId, saved)) throw new Error('浏览器无法保存收藏。');
      return;
    }
    await api(`${resource}/${folderId}/videos`, { method: 'PUT', body: { videoId, saved } });
    setRemote((current) => current?.owner === owner && current.folders ? {
      owner,
      folders: current.folders.map((folder) => {
        if (folder.id !== folderId) return folder;
        const rest = folder.videoIds.filter((id) => id !== videoId);
        return { ...folder, videoIds: saved ? [videoId, ...rest] : rest };
      }),
    } : current);
  }

  return {
    folders: loading || accountError ? undefined : folders,
    error,
    create,
    setMembership,
    retry: () => {
      if (accountError) retryAccount();
      else { setRemote(undefined); setReload((count) => count + 1); }
    },
  };
}
