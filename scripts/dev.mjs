import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';

if (existsSync('.env')) process.loadEnvFile('.env');
process.loadEnvFile('.env.example');

const children = new Set();
const windows = process.platform === 'win32';
const shutdown = new AbortController();
let stopping = false;

function stopWindows(child) {
  const options = { stdio: 'ignore', windowsHide: true };
  const fallback = () => {
    if (!children.has(child)) return;
    // Stop only this process tree when taskkill cannot access it.
    const command = `
      $byParent = Get-Process | Where-Object Parent | Group-Object { $_.Parent.Id } -AsHashTable
      function Stop-Subtree([int] $processId) {
        foreach ($descendant in $byParent[$processId]) { Stop-Subtree $descendant.Id }
        Stop-Process -Id $processId -ErrorAction SilentlyContinue
      }
      Stop-Subtree ${child.pid}
    `;
    const stopTree = spawn('pwsh.exe', ['-NoProfile', '-NonInteractive', '-Command', command], options);
    stopTree.on('error', () => child.kill());
    stopTree.on('exit', (code) => {
      if (code !== 0 && children.has(child)) child.kill();
    });
  };

  const killTree = spawn('taskkill.exe', ['/pid', String(child.pid), '/T', '/F'], options);
  killTree.on('error', fallback);
  killTree.on('exit', (code) => {
    if (code !== 0) fallback();
  });
}

function stop(code) {
  if (stopping) return;
  stopping = true;
  shutdown.abort();
  process.exitCode = code;

  for (const child of children) {
    if (windows) {
      stopWindows(child);
    } else {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
    }
  }
}

function run(label, ...args) {
  const child = spawn(process.execPath, [process.env.npm_execpath, 'run', ...args], {
    detached: !windows,
    stdio: 'inherit',
    env: { ...process.env, npm_config_loglevel: 'silent', FRAME_DEV: '1' },
  });
  if (child.pid) children.add(child);

  child.on('error', (error) => {
    console.error(`[${label}] ${error.message}`);
    stop(1);
  });
  child.on('exit', (code, signal) => {
    children.delete(child);
    if (stopping) return;
    console.error(`[${label}] exited (${signal ?? code}).`);
    stop(code || 1);
  });
}

function openBrowser(url) {
  const command = windows ? 'powershell.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = windows
    ? ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process -FilePath $env:FRAME_BROWSER_URL -ErrorAction Stop']
    : [url];
  const launcher = spawn(command, args, {
    stdio: 'ignore', detached: true, windowsHide: true, env: { ...process.env, FRAME_BROWSER_URL: url },
  });
  const fallback = () => console.warn(`[web] Open ${url} in your browser.`);
  launcher.once('error', fallback);
  launcher.once('exit', (code) => { if (code) fallback(); });
  launcher.unref();
}

async function waitForReady(url, deadline) {
  while (!shutdown.signal.aborted && Date.now() < deadline) {
    try {
      const timeout = AbortSignal.timeout(Math.min(8_000, Math.max(1, deadline - Date.now())));
      const response = await fetch(url, { signal: AbortSignal.any([shutdown.signal, timeout]) });
      await response.body?.cancel();
      if (response.ok) return true;
    } catch {
      if (shutdown.signal.aborted) return false;
    }
    await delay(500, undefined, { signal: shutdown.signal }).catch(() => {});
  }
  return false;
}

async function openWhenReady(url) {
  const deadline = Date.now() + 120_000;
  if (await waitForReady(url, deadline)) {
    if (!stopping) openBrowser(url);
  } else if (!stopping) {
    console.warn(`[web] Still waiting for ${url}. Check the development server output.`);
  }
}

process.on('SIGINT', () => stop(130));
process.on('SIGTERM', () => stop(143));

const webOnly = process.argv[2] === 'web';
const args = process.argv.slice(webOnly ? 3 : 2);
const webArgs = args.filter((arg) => arg !== '--no-open');
const { values } = parseArgs({
  args: webArgs,
  options: { port: { type: 'string', short: 'p' }, hostname: { type: 'string', short: 'H' } },
  strict: false,
});
if (!webOnly) {
  const apiOrigin = process.env.API_ORIGIN ?? `http://127.0.0.1:${process.env.API_PORT ?? 4000}`;
  const authHealth = new URL('/api/health/auth', apiOrigin);
  if (windows && process.env.YOHO_LOCAL_VISION === '1') {
    const ready = await fetch('http://127.0.0.1:11438/health', { signal: AbortSignal.timeout(1500) }).catch(() => null);
    if (!ready) {
      const vision = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/start-yoho-vision.ps1', '-WaitForExit'],
        { windowsHide: true, stdio: 'inherit' });
      if (vision.pid) children.add(vision);
      vision.on('error', () => console.warn('[vision] Could not start local visual inference.'));
      vision.on('exit', () => children.delete(vision));
    }
  }
  run('api', 'dev:server');
  console.log('[api] Waiting for sign-in services before starting the website.');
  if (!await waitForReady(authHealth, Date.now() + 120_000) && !stopping) {
    console.error('[api] Sign-in is not ready. Check PostgreSQL, database migrations, Redis and the session configuration.');
    stop(1);
  }
}

if (!stopping) {
  run('web', 'dev', '-w', '@platform/web', '--', '--port', process.env.WEB_PORT, ...webArgs);
  const port = Number(values.port ?? process.env.WEB_PORT);
  if (!args.includes('--no-open') && Number.isInteger(port) && port > 0 && port <= 65_535) {
    let browserHost = values.hostname ?? 'localhost';
    if (browserHost === '0.0.0.0' || browserHost === '::') browserHost = 'localhost';
    if (browserHost.includes(':') && !browserHost.startsWith('[')) browserHost = `[${browserHost}]`;
    void openWhenReady(`http://${browserHost}:${port}/`);
  }
}
