import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
process.chdir(root);
const require = createRequire(import.meta.url);
const profile = '.env.public.local';
if (!existsSync(profile)) {
  try {
    writeFileSync(profile, `SESSION_JWT_SECRET=${randomBytes(32).toString('hex')}\n`, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
}
process.loadEnvFile(profile);
if (existsSync('.env')) process.loadEnvFile('.env');
process.loadEnvFile('.env.example');

const apiPort = 4100;
const webPort = 3100;
const apiOrigin = `http://127.0.0.1:${apiPort}`;
const webOrigin = `http://127.0.0.1:${webPort}`;
const buildDir = 'dist/public-host';
const environment = {
  ...process.env,
  NODE_ENV: 'production',
  FRAME_DEV: '0',
  API_HOST: '127.0.0.1',
  API_PORT: String(apiPort),
  API_ORIGIN: apiOrigin,
  SORAPLAY_WEB_DIST_DIR: buildDir,
  AUTH_CODE_DELIVERY: 'provider',
  AUTH_EMAIL_CODE_DELIVERY: 'provider',
  SESSION_COOKIE_SECURE: 'true',
};
const children = new Set();
const abort = new AbortController();

function launch(module, args, cwd = root) {
  const child = spawn(process.execPath, [require.resolve(module), ...args], { cwd, env: environment, stdio: 'inherit' });
  children.add(child);
  return new Promise((resolve, reject) => {
    child.once('exit', (code, signal) => {
      children.delete(child);
      if (!abort.signal.aborted && code !== 0) reject(new Error(`${module} exited with ${signal ?? code}`));
      else resolve();
    });
    child.once('error', (error) => {
      children.delete(child);
      reject(error);
    });
  });
}

function stop() {
  abort.abort();
  for (const child of children) child.kill();
}

async function waitForAuth() {
  const deadline = Date.now() + 30_000;
  while (!abort.signal.aborted && Date.now() < deadline) {
    try {
      const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(2_000)]);
      const result = await fetch(`${apiOrigin}/api/health/auth`, { signal });
      await result.body?.cancel();
      if (result.ok) return;
    } catch {
      if (abort.signal.aborted) return;
    }
    await delay(500, undefined, { signal: abort.signal });
  }
  if (!abort.signal.aborted) throw new Error('Public API sign-in services are unavailable.');
}

process.once('SIGINT', stop);
process.once('SIGTERM', stop);

try {
  if (process.argv.includes('--build') || !existsSync(`apps/web/${buildDir}/BUILD_ID`)) {
    await launch('prisma/build/index.js', ['generate'], 'packages/database');
    if (!abort.signal.aborted) await launch('typescript/bin/tsc', ['-p', 'packages/database/tsconfig.json']);
    if (!abort.signal.aborted) await launch('typescript/bin/tsc', ['-p', 'apps/server/tsconfig.json']);
    if (!abort.signal.aborted) await launch('next/dist/bin/next', ['build'], 'apps/web');
  }
  if (!abort.signal.aborted) {
    const api = launch(fileURLToPath(new URL('../apps/server/dist/main.js', import.meta.url)), []);
    const web = waitForAuth().then(() => {
      if (abort.signal.aborted) return;
      console.log(`[public] HTTPS connector origin is ${webOrigin}`);
      return launch('next/dist/bin/next', ['start', '--hostname', '127.0.0.1', '--port', String(webPort)], 'apps/web');
    });
    await Promise.race([api, web]);
  }
} catch (error) {
  if (!abort.signal.aborted) {
    console.error(error.message);
    process.exitCode = 1;
  }
} finally {
  stop();
}
