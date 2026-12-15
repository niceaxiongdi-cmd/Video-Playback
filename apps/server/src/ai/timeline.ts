import { execFile } from 'node:child_process';
import { readdir, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { WhisperService } from './whisper.service.js';

export type Cue = { startMs: number; endMs: number; text: string };
type Recognize = Awaited<ReturnType<WhisperService['configure']>>;
const run = promisify(execFile);
const seconds = 600;
const maxParts = 24;

export class MediaError extends Error {}

export async function extractAudio(directory: string, signal: AbortSignal) {
  try {
    await run(process.env.FFMPEG_PATH || 'ffmpeg', [
      '-nostdin', '-v', 'error', '-xerror', '-protocol_whitelist', 'file,pipe',
      '-threads', '2', '-i', join(directory, 'source'), '-map', '0:a:0', '-vn',
      '-af', 'aresample=16000:async=1:first_pts=0,asetnsamples=n=1600:p=0',
      '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-t', String(maxParts * seconds + 1),
      '-f', 'segment', '-segment_time', String(seconds), '-reset_timestamps', '1',
      join(directory, 'audio-%04d.wav'),
    ], { signal, windowsHide: true, timeout: 600000, maxBuffer: 65536 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new MediaError('未找到 FFmpeg。');
    throw new MediaError('无法提取音频，请检查视频是否包含可解码的音轨。');
  }
  const files = (await readdir(directory)).filter(file => /^audio-\d{4}\.wav$/.test(file)).sort();
  if (files.length > maxParts) throw new MediaError('音频超过 4 小时，暂不支持。');
  if (!files.length) throw new MediaError('视频没有音轨。');
  return files.map(file => join(directory, file));
}

export async function timeline(files: string[], recognize: Recognize, signal: AbortSignal,
  progress?: (completed: number, total: number) => Promise<void>) {
  const cues: Cue[] = [];
  for (const [index, file] of files.entries()) {
    signal.throwIfAborted();
    const offset = index * seconds * 1000;
    const size = (await stat(file)).size;
    if (size > 20000000) throw new MediaError('音频分片过大。');
    const segments = await recognize(file, signal);
    for (const segment of [...segments].sort((a, b) => a.startSecond - b.startSecond)) {
      const text = segment.text.trim().replace(/\s+/g, ' ');
      const startMs = Math.max(cues.at(-1)?.endMs ?? 0, offset, offset + Math.round(segment.startSecond * 1000));
      const endMs = offset + Math.min(seconds * 1000, Math.round(segment.endSecond * 1000));
      if (text && Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
        cues.push({ startMs, endMs, text });
      }
    }
    await unlink(file);
    await progress?.(index + 1, files.length);
  }
  if (!cues.length) throw new MediaError('没有识别到带时间戳的语音。');
  return cues;
}

export function clock(ms: number) {
  return timestamp(ms).split('.')[0];
}

function timestamp(ms: number) {
  const hours = String(Math.floor(ms / 3600000)).padStart(2, '0');
  return hours + new Date(ms).toISOString().slice(13, 23);
}

export function webVtt(cues: Cue[]) {
  return 'WEBVTT\n\n' + cues.map(({ startMs, endMs, text }) =>
    timestamp(startMs) + ' --> ' + timestamp(endMs) + '\n' +
    text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') + '\n\n'
  ).join('');
}
