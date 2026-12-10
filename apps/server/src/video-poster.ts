import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
// Apply the darkness threshold frame by frame so a black intro cannot become the cover.
const firstVisibleFrame = [
  "scale='min(640,iw)':'min(640,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
  'format=yuv420p',
  'blackframe=amount=0:threshold=32',
  'metadata=mode=select:key=lavfi.blackframe.pblack:value=98:function=less',
].join(',');

export async function extractPoster(path: string): Promise<Buffer> {
  const { stdout } = await run(process.env.FFMPEG_PATH || 'ffmpeg', [
    '-nostdin', '-v', 'error', '-protocol_whitelist', 'file,pipe', '-threads', '2', '-i', path,
    '-map', '0:V:0', '-vf', firstVisibleFrame, '-filter_threads', '1',
    '-frames:v', '1', '-threads', '1', '-c:v', 'mjpeg', '-pix_fmt', 'yuvj420p', '-q:v', '3', '-f', 'image2pipe', 'pipe:1',
  ], { encoding: 'buffer', maxBuffer: 2 * 1024 * 1024, timeout: 30_000, windowsHide: true });
  return stdout;
}
