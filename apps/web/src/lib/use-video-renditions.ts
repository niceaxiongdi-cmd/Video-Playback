'use client';

import type { VideoRenditions } from '@platform/shared';
import { useEffect, useState } from 'react';

export function useVideoRenditions(id: string, enabled: boolean) {
  const [result, setResult] = useState<VideoRenditions>();
  const [delayed, setDelayed] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    async function load() {
      try {
        const response = await fetch('/api/videos/' + id + '/qualities', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('Video qualities unavailable');
        const data = await response.json() as VideoRenditions;
        if (controller.signal.aborted) return;
        failures = 0;
        setResult(data);
        setDelayed(false);
        if (data.processing) timer = setTimeout(() => void load(), 5000);
      } catch {
        if (controller.signal.aborted) return;
        setDelayed(true);
        if (++failures <= 3) timer = setTimeout(() => void load(), 6000);
      }
    }
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [enabled, id]);
  return { result, delayed };
}
