const { execFileSync } = require('node:child_process');
const { copyFile, mkdtemp, readFile, rm, mkdir } = require('node:fs/promises');
const { join, resolve } = require('node:path');
const { mediaFixture } = require('./media-fixture.cjs');

async function visualFixture({ chinese = false } = {}) {
  const root = resolve('.whisper/work');
  await mkdir(root, { recursive: true });
  const dir = await mkdtemp(join(root, 'visual-test-'));
  try {
    await copyFile(process.platform === 'win32' ? (chinese ? 'C:/Windows/Fonts/msyh.ttc' : 'C:/Windows/Fonts/arial.ttf') : '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', join(dir, 'font.ttf'));
    const path = join(dir, 'test.mkv');
    execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=800x450:r=2:d=2',
      '-f', 'lavfi', '-i', 'color=c=blue:s=800x450:r=2:d=2', '-filter_complex',
      "[0:v]drawtext=fontfile=font.ttf:text='" + (chinese ? '视频测试 42' : 'VIDEO TEST 42') + "':fontcolor=white:fontsize=64:x=(w-tw)/2:y=(h-th)/2[a];" +
      "[1:v]drawtext=fontfile=font.ttf:text='SECOND SCREEN 84':fontcolor=white:fontsize=54:x=(w-tw)/2:y=(h-th)/2[b];[a][b]concat=n=2:v=1:a=0[v]",
      '-map', '[v]', '-c:v', 'ffv1', path], { windowsHide: true, cwd: dir, timeout: 30000 });
    const f = mediaFixture();
    f.objects.set('original/original.wav', await readFile(path));
    return { ...f, dir, path, clean: () => rm(dir, { recursive: true, force: true }) };
  } catch (error) { await rm(dir, { recursive: true, force: true }); throw error; }
}
module.exports = { visualFixture };
