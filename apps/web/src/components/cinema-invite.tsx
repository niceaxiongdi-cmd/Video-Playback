'use client';

import * as Dialog from '@radix-ui/react-dialog';
import { Users, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { CinemaFriend, CinemaInvitationResult } from '@platform/shared';
import { api } from '@/lib/api';
import { AccountAvatar } from './account-avatar';

type Friend = CinemaFriend & { retryAt: number };

export function CinemaInvite({ roomId, disabled }: { roomId: string; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [friends, setFriends] = useState<Friend[]>();
  const [pending, setPending] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [now, setNow] = useState(Date.now);
  const [hintUid, setHintUid] = useState<string>();
  const path = '/cinema/rooms/' + roomId;
  const coolingDown = friends?.some(({ retryAt }) => retryAt > now);
  const hint = friends?.find(({ uid, retryAt }) => uid === hintUid && retryAt > now);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setFriends(undefined);
    setError('');
    setHintUid(undefined);
    void api<CinemaFriend[]>(path + '/friends', { signal: controller.signal }).then((items) => {
      if (controller.signal.aborted) return;
      const receivedAt = Date.now();
      setNow(receivedAt);
      setFriends(items.map((item) => ({ ...item, retryAt: receivedAt + item.retryAfterMs })));
    }).catch((cause: Error) => {
      if (!controller.signal.aborted) setError(cause.message);
    });
    return () => controller.abort();
  }, [open, path, retry]);

  useEffect(() => {
    if (!open || !coolingDown) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [open, coolingDown]);

  async function invite(friend: Friend) {
    setError('');
    const clickedAt = Date.now();
    setNow(clickedAt);
    if (friend.retryAt > clickedAt) { setHintUid(friend.uid); return; }
    setHintUid(undefined);
    setPending((items) => [...items, friend.uid]);
    try {
      const result = await api<CinemaInvitationResult>(path + '/invitations', { method: 'POST', body: { uid: friend.uid } });
      const receivedAt = Date.now();
      setNow(receivedAt);
      setFriends((items) => items?.map((item) => item.uid === friend.uid ? { ...item, retryAt: receivedAt + result.retryAfterMs } : item));
      if (!result.sent) setHintUid(friend.uid);
    } catch (cause) { setError((cause as Error).message); }
    finally { setPending((items) => items.filter((uid) => uid !== friend.uid)); }
  }

  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><button className="button button-subtle" type="button" disabled={disabled}>
      <Users size={15} aria-hidden="true" /> 邀请好友
    </button></Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay" />
      <Dialog.Content className="dialog-panel cinema-friends">
        <div className="dialog-heading">
          <Dialog.Title>邀请好友</Dialog.Title>
          <Dialog.Close className="icon-button" aria-label="关闭"><X size={20} /></Dialog.Close>
        </div>
        <Dialog.Description>邀请会通过私信发送给互相关注的好友。</Dialog.Description>
        {error && <p role="alert" className="form-status">{error} {!friends && <button className="text-link" onClick={() => setRetry((i) => i + 1)}>重试</button>}</p>}
        {hint && <p role="status" className="form-status">还有 {Math.ceil((hint.retryAt - now) / 1000)} 秒可再次邀请 {hint.displayName}。</p>}
        {!friends && !error && <p role="status" className="form-status">正在加载好友…</p>}
        {friends?.length === 0 && <p className="form-status">你还没有互相关注的好友。</p>}
        {friends && friends.length > 0 && <ul className="cinema-friends-list">
          {friends.map((friend) => {
            const sending = pending.includes(friend.uid);
            const invited = friend.retryAt > now;
            return <li key={friend.uid}>
              <AccountAvatar className="cinema-friend-avatar" src={friend.avatarUrl} name={friend.displayName} />
              <span>{friend.displayName}</span>
              <button type="button" className="button button-subtle" disabled={sending} data-cooldown={invited}
                aria-label={invited ? '已邀请 ' + friend.displayName : '邀请 ' + friend.displayName}
                onClick={() => void invite(friend)}>{sending ? '发送中…' : invited ? '已邀请' : '邀请'}</button>
            </li>;
          })}
        </ul>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
