'use client';

import { createContext, useRef, type ReactNode, type RefObject } from 'react';
import type { CinemaPlayback } from '@platform/shared';

export const WatchPlaybackContext = createContext<RefObject<CinemaPlayback | null> | null>(null);

export function WatchPlayback({ children }: { children: ReactNode }) {
  const position = useRef<CinemaPlayback | null>(null);
  return <WatchPlaybackContext.Provider value={position}>{children}</WatchPlaybackContext.Provider>;
}
