import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { MediaError } from './timeline.js';

const run = promisify(execFile);
const binary = () => process.env.FFMPEG_PATH || 'ffmpeg';
const safe = ['-nostdin', '-protocol_whitelist', 'file,pipe', '-threads', '2'];
export type VideoMeta = { durationMs: number; startMs: number };

export async function visualMetadata(path: string, signal: AbortSignal): Promise<VideoMeta> {
  try {
    const { stderr } = await run(binary(), [...safe, '-hide_banner', '-i', path, '-map', '0:v:0', '-t', '0', '-f', 'null', '-'],
      { signal, windowsHide: true, timeout: 10000, maxBuffer: 256000 });
    const stamp = stderr.match(/Duration: (\d+):(\d+):([\d.]+)/);
    const durationMs = stamp ? Math.round((+stamp[1] * 3600 + +stamp[2] * 60 + +stamp[3]) * 1000) : 0;
    if (!durationMs || durationMs > 14400000) throw Error();
    return { durationMs, startMs: Math.round(Number(stderr.match(/start:\s*([\d.-]+)/)?.[1] ?? 0) * 1000) };
  } catch {
    signal.throwIfAborted();
    throw new MediaError('无法读取视频画面，请确认原片包含视频轨，且时长不超过 4 小时。');
  }
}

export async function visualFrame(path: string, requestedMs: number, meta: VideoMeta, signal: AbortSignal) {
  if (!Number.isSafeInteger(requestedMs) || requestedMs < 0 || requestedMs >= meta.durationMs)
    throw new MediaError('指定时间超出视频时长。');
  const { stdout, stderr } = await run(binary(), [...safe, '-v', 'info', '-copyts', '-ss', String(requestedMs / 1000), '-i', path,
    '-map', '0:v:0', '-vf', 'showinfo,scale=960:640:force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuvj420p', '-frames:v', '1',
    '-fps_mode', 'vfr', '-c:v', 'mjpeg', '-q:v', '3', '-f', 'image2pipe', 'pipe:1'],
  { signal, windowsHide: true, timeout: 20000, encoding: 'buffer', maxBuffer: 2 * 1024 * 1024 }).catch(() => {
    signal.throwIfAborted();
    throw new MediaError('未能取得指定时间的有效视频帧。');
  });
  const stamp = stderr.toString('utf8').match(/\bpts_time:([\d.e+-]+)/);
  const timeMs = stamp ? Math.round(Number(stamp[1]) * 1000) - meta.startMs : NaN;
  if (stdout.length < 4 || stdout.readUInt16BE() !== 0xffd8 || !Number.isSafeInteger(timeMs) ||
      timeMs < 0 || timeMs >= meta.durationMs || timeMs + 50 < requestedMs) throw new MediaError('未能取得指定时间的有效视频帧。');
  return { requestedMs, timeMs, image: stdout };
}

export function framePositions(durationMs: number, scenes: number[]) {
  const coverage = [.02, .2, .4, .6, .8, .96].map(f => ({ timeMs: Math.floor(durationMs * f), reason: 'coverage' as const }));
  const valid = scenes.filter(t => Number.isSafeInteger(t) && t >= 0 && t < durationMs).sort((a, b) => a - b);
  const selected = valid.length > 6 ? Array.from({ length: 6 }, (_, i) => valid[Math.round(i * (valid.length - 1) / 5)]) : valid;
  const all = [...coverage];
  const result: { timeMs: number; reason: 'coverage' | 'scene' }[] = [...all];
  for (const timeMs of selected) if (!result.some(p => Math.abs(p.timeMs - timeMs) < 150)) result.push({ timeMs, reason: 'scene' });
  return result.sort((a, b) => a.timeMs - b.timeMs).slice(0, 12);
}

export async function extractVisualFrames(path: string, signal: AbortSignal) {
  const meta = await visualMetadata(path, signal);
  let scenes: number[] = [];
  let sceneDetection: 'available' | 'unavailable' = 'available';
  try {
    const { stderr } = await run(binary(), [...safe, '-v', 'info', '-copyts', '-i', path, '-map', '0:v:0',
      '-vf', 'fps=2,scale=160:90,select=gt(scene\\,0.30),showinfo', '-frames:v', '48', '-fps_mode', 'vfr', '-f', 'null', '-'],
    { signal, windowsHide: true, timeout: 60000, maxBuffer: 1024 * 1024 });
    scenes = [...stderr.matchAll(/\bpts_time:([\d.e+-]+)/g)].map(m => Math.round(Number(m[1]) * 1000) - meta.startMs);
  } catch { signal.throwIfAborted(); sceneDetection = 'unavailable'; }
  const frames = [];
  const hashes = new Set<string>();
  for (const point of framePositions(meta.durationMs, scenes)) {
    signal.throwIfAborted();
    const frame = await visualFrame(path, point.timeMs, meta, signal).catch(error => {
      // The last requested timestamp can lie after the final decodable frame.
      if (point.timeMs > meta.durationMs * .94 && error instanceof MediaError) return undefined;
      throw error;
    });
    if (!frame) continue;
    const hash = createHash('sha256').update(frame.image).digest('hex');
    if (hashes.has(hash)) continue;
    hashes.add(hash);
    frames.push({ ...frame, reason: point.reason });
  }
  if (!frames.length) throw new MediaError('没有提取到有效视频帧。');
  return { ...meta, sceneDetection, frames };
}
