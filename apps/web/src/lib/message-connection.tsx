'use client';

import type { Account, MessageEvent } from '@platform/shared';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useAccount } from './account';
import { api } from './api';

type Listener = (event: MessageEvent) => void;
const MessageContext = createContext({
  connected: false, subscribe: (_listener: Listener) => () => {},
  send: (_uid: string, _body: string, _requestId: string): boolean => false,
  refreshReviewNotices: () => {},
  refreshDirectMessages: () => {},
});

export function MessageConnection({ children }: { children: ReactNode }) {
  const { user, setUser } = useAccount();
  const [connected, setConnected] = useState(false);
  const listeners = useRef(new Set<Listener>());
  const socket = useRef<WebSocket>(null);

  useEffect(() => {
    if (!user?.id) return;
    let stopped = false;
    let delay = 800;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const url = new URL('/api/messages/socket', window.location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';

    function connect() {
      if (stopped) return;
      const connection = new WebSocket(url);
      socket.current = connection;
      connection.onopen = () => { if (!stopped) { delay = 800; setConnected(true); } };
      connection.onmessage = ({ data }) => {
        if (stopped || typeof data !== 'string') return;
        let event: MessageEvent;
        try { event = JSON.parse(data) as MessageEvent; } catch { return; }
        if (event?.type === 'message' || event?.type === 'error' || event?.type === 'review-notices' || event?.type === 'direct-messages-read') {
          listeners.current.forEach((listener) => listener(event));
        }
      };
      connection.onclose = () => {
        if (stopped) return;
        setConnected(false);
        retry = setTimeout(async () => {
          const account = await api<{ user: Account | null }>('/auth/me', { signal: controller.signal }).catch(() => undefined);
          if (stopped) return;
          if (account?.user === null) { setUser(null); return; }
          connect();
        }, delay);
        delay = Math.min(delay * 2, 15_000);
      };
    }

    connect();
    return () => { stopped = true; controller.abort(); clearTimeout(retry); socket.current?.close(); socket.current = null; setConnected(false); };
  }, [user?.id, setUser]);

  const subscribe = useCallback((listener: Listener) => {
    listeners.current.add(listener);
    return () => { listeners.current.delete(listener); };
  }, []);

  const refreshReviewNotices = useCallback(() => {
    listeners.current.forEach((listener) => listener({ type: 'review-notices', videoChanged: false }));
  }, []);

  const refreshDirectMessages = useCallback(() => {
    listeners.current.forEach((listener) => listener({ type: 'direct-messages-read' }));
  }, []);

  function send(uid: string, body: string, requestId: string) {
    const connection = socket.current;
    if (connection?.readyState !== WebSocket.OPEN) return false;
    connection.send(JSON.stringify({ type: 'send', uid, body, requestId }));
    return true;
  }

  return <MessageContext.Provider value={{ connected, subscribe, send, refreshReviewNotices, refreshDirectMessages }}>{children}</MessageContext.Provider>;
}

export function useMessageConnection() { return useContext(MessageContext); }

export function useReviewUpdates(viewer?: string, onlyVideoChanges = false) {
  const { connected, subscribe } = useMessageConnection();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!viewer) return;
    const refresh = () => setRevision((value) => value + 1);
    const unsubscribe = subscribe((event) => {
      if (event.type === 'review-notices' && (!onlyVideoChanges || event.videoChanged)) refresh();
    });
    window.addEventListener('focus', refresh);
    const poll = connected ? undefined : window.setInterval(refresh, 30_000);
    return () => {
      unsubscribe();
      window.removeEventListener('focus', refresh);
      window.clearInterval(poll);
    };
  }, [connected, subscribe, viewer, onlyVideoChanges]);
  return { connected, revision };
}
