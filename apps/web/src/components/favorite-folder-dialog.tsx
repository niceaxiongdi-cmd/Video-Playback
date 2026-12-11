'use client';

import * as Dialog from '@radix-ui/react-dialog';
import { Bookmark, Folder, Plus, X } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { useFavoriteFolders } from '@/lib/use-favorite-folders';

export function FavoriteFolderDialog({ videoId, showCount }: { videoId: string; showCount: boolean }) {
  const { folders, error, retry, create, setMembership } = useFavoriteFolders();
  const [newFolder, setNewFolder] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const nameId = useId();
  const saved = Boolean(folders?.some(({ videoIds }) => videoIds.includes(videoId)));

  async function change(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setFeedback('');
    try { await task(); }
    catch (cause) { setFeedback((cause as Error).message); }
    finally { setBusy(false); }
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void change(async () => {
      await create(name);
      setName('');
      setNewFolder(false);
    });
  }

  return <Dialog.Root onOpenChange={(open) => {
    if (!open && !busy) { setFeedback(''); setName(''); setNewFolder(false); }
  }}>
    <Dialog.Trigger asChild>
      <button className="button button-subtle" type="button">
        <Bookmark size={16} fill={saved ? 'currentColor' : 'none'} aria-hidden="true" />
        {saved ? '已收藏' : '收藏'} {showCount && <span className="action-count">{Number(saved)}</span>}
      </button>
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay" />
      <Dialog.Content className="dialog-panel favorite-dialog">
        <div className="dialog-heading">
          <Dialog.Title>收藏到</Dialog.Title>
          <Dialog.Close asChild><button type="button" className="icon-button" aria-label="关闭"><X size={20} /></button></Dialog.Close>
        </div>
        <Dialog.Description className="muted">勾选要保存到的收藏夹。</Dialog.Description>
        {error && <p role="alert" className="form-status">{error} <button className="text-link" type="button" onClick={retry}>重试</button></p>}
        {!folders && !error && <p role="status">正在加载收藏夹…</p>}
        {folders && <ul className="favorite-folder-list">
          {folders.map(({ id, name: folderName, videoIds }) => <li key={id}>
            <label>
              <Folder size={17} aria-hidden="true" />
              <span>{folderName}</span>
              <input type="checkbox" checked={videoIds.includes(videoId)} disabled={busy}
                onChange={(event) => void change(() => setMembership(id, videoId, event.target.checked))} />
            </label>
          </li>)}
        </ul>}
        {feedback && <p role="alert" className="form-status">{feedback}</p>}
        {newFolder ? <form className="favorite-folder-create" onSubmit={add}>
          <label htmlFor={nameId}>收藏夹名称</label>
          <input id={nameId} value={name} maxLength={40} onChange={(event) => setName(event.target.value)} />
          <button className="button button-primary" type="submit" disabled={!name.trim() || busy}>创建</button>
        </form> : <button className="button button-subtle" type="button" disabled={!folders || busy} onClick={() => setNewFolder(true)}>
          <Plus size={16} aria-hidden="true" /> 新建收藏夹
        </button>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
