import type { Video } from './catalog';

type Connection = EventTarget & { downlink?: number; saveData?: boolean };
type Quality = NonNullable<Video['qualities']>[number];

export function videoConnection() {
  return (navigator as Navigator & { connection?: Connection }).connection;
}

export function automaticQuality(
  qualities: readonly Quality[],
  connection?: Pick<Connection, 'downlink' | 'saveData'>,
  ceiling = Infinity,
) {
  const downlink = connection?.downlink;
  let target = 480;
  if (connection?.saveData) target = 360;
  else if (typeof downlink === 'number' && Number.isFinite(downlink)) {
    target = downlink >= 8 ? 1080 : downlink >= 4.5 ? 720 : downlink >= 2 ? 480 : 360;
  }
  const limit = Math.min(target, ceiling);
  let best = 0;
  let lowest = Infinity;
  for (const { height } of qualities) {
    lowest = Math.min(lowest, height);
    if (height <= limit) best = Math.max(best, height);
  }
  return best || (Number.isFinite(lowest) ? lowest : 0);
}
