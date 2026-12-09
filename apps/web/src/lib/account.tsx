'use client';

import type { Account } from '@platform/shared';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, ApiError } from './api';
import { sessionExpiredEvent } from './auth-navigation';

const AccountContext = createContext<{
  user: Account | null;
  loading: boolean;
  error: string;
  setUser: (user: Account | null) => void;
  retry: () => void;
  logout: () => Promise<void>;
}>({ user: null, loading: true, error: '', setUser: () => {}, retry: () => {}, logout: async () => {} });

export function AccountProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Account | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const sequence = useRef(0);

  useEffect(() => {
    const version = ++sequence.current;
    const controller = new AbortController();
    api<{ user: Account | null }>('/auth/me', { signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted && sequence.current === version) setUser(data.user);
    }).catch((cause: Error) => {
      if (!controller.signal.aborted && sequence.current === version) {
        if (cause instanceof ApiError && cause.status === 401) setUser(null);
        else setError(cause.message);
      }
    }).finally(() => {
      if (!controller.signal.aborted && sequence.current === version) setLoading(false);
    });
    return () => controller.abort();
  }, [attempt]);

  const changeUser = useCallback((next: Account | null) => {
    ++sequence.current;
    setError('');
    setLoading(false);
    setUser(next);
  }, []);

  useEffect(() => {
    const expire = () => changeUser(null);
    window.addEventListener(sessionExpiredEvent, expire);
    return () => window.removeEventListener(sessionExpiredEvent, expire);
  }, [changeUser]);

  return <AccountContext.Provider value={{ user, loading, error, setUser: changeUser, retry() {
    setError('');
    setLoading(true);
    setAttempt((previous) => previous + 1);
  }, async logout() {
    await api('/auth/logout', { method: 'POST' });
    ++sequence.current;
    setUser(null);
    setLoading(true);
    window.location.replace('/login');
  } }}>{children}</AccountContext.Provider>;
}

export function useAccount() { return useContext(AccountContext); }
