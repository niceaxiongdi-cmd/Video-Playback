import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../.whisper/', import.meta.url));

async function download(url, path, algorithm, expected) {
  const response = await fetch(url, { signal: AbortSignal.timeout(900000) });
  if (!response.ok || !response.body) throw new Error('Download failed: ' + response.status);
  const hash = createHash(algorithm);
  await pipeline(response.body, async function* (chunks) {
    for await (const chunk of chunks) {
      hash.update(chunk);
      yield chunk;
    }
  }, createWriteStream(path));
  if (hash.digest('hex') !== expected) throw new Error('Download integrity check failed.');
}

async function install(stage) {
  const response = await fetch('https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=20', {
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error('GitHub release lookup failed: ' + response.status);
  const releases = await response.json();
  const asset = releases.filter(r => !r.prerelease && !r.draft).flatMap(r => r.assets)
    .find(a => /^whisper-bin-(win-)?x64\.zip$/i.test(a.name) && /^sha256:[a-f0-9]{64}$/.test(a.digest));
  if (!asset) throw new Error('No Windows x64 release with a checksum. Configure WHISPER_CLI_PATH and WHISPER_MODEL_PATH manually.');
  const archive = join(stage, 'whisper.zip');
  console.log('Downloading whisper.cpp for Windows x64...');
  await download(asset.browser_download_url, archive, 'sha256', asset.digest.slice(7));
  execFileSync('tar.exe', ['-xf', archive, '-C', stage], { windowsHide: true });
  const file = (await readdir(stage, { recursive: true })).find(f => /(^|[\\/])whisper-cli\.exe$/i.test(f));
  if (!file) throw new Error('Missing whisper-cli.exe');
  const source = dirname(join(stage, file));
  const model = join(stage, 'ggml-base.bin');
  console.log('Downloading multilingual Whisper base...');
  await download('https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin',
    model, 'sha1', '465707469ff3a37a2b9b8d8f89f2f99de7299dac');
  const bin = join(root, 'bin');
  await mkdir(bin, { recursive: true });
  for (const item of await readdir(source)) {
    if (/\.dll$|^whisper-cli\.exe$/i.test(item)) await copyFile(join(source, item), join(bin, item));
  }
  await copyFile(model, join(root, 'ggml-base.bin'));
  console.log('Local Whisper installed.');
}

if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('This installer requires Windows x64.');
await mkdir(root, { recursive: true });
const stage = await mkdtemp(join(root, 'setup-'));
try {
  await install(stage);
} catch (error) {
  console.error('Whisper setup failed:', error.cause?.code ?? error.message);
  process.exitCode = 1;
} finally {
  await rm(stage, { recursive: true, force: true });
}
