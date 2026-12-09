'use client';

import type { Account } from '@platform/shared';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, ApiError } from './api';

const AccountContext = createContext<{
  user: Account | null;
  loading: boolean;
  error: string;
  setUser: (user: Account | null) => void;
}>({ user: null, loading: true, error: '', setUser: () => {} });

export function AccountProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Account | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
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
  }, []);

  return <AccountContext.Provider value={{ user, loading, error, setUser(next) {
    ++sequence.current;
    setError('');
    setLoading(false);
    setUser(next);
  } }}>{children}</AccountContext.Provider>;
}

export function useAccount() { return useContext(AccountContext); }
