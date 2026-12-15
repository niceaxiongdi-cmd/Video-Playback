import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const args = process.argv.slice(2);
const action = args[0] ?? 'check';
const index = args.indexOf('--env-file');
const envFile = index >= 0 ? resolve(args[index + 1] || '') : resolve('.env');
if (!['deploy', 'check', 'reindex', 'eval', 'status', 'configure'].includes(action)) throw Error('Unknown RAG action');
const settings = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {};
function set(name, value) {
  let text = existsSync(envFile) ? readFileSync(envFile, 'utf8') : '';
  const pattern = new RegExp('^' + name + '=.*$', 'm');
  text = pattern.test(text) ? text.replace(pattern, name + '=' + value) : text.trimEnd() + '\n' + name + '=' + value + '\n';
  writeFileSync(envFile, text);
  settings[name] = value;
}
if (['deploy', 'configure'].includes(action)) {
  if (!settings.RAG_API_TOKEN) set('RAG_API_TOKEN', randomBytes(32).toString('hex'));
  if (!settings.RAG_MINIO_PASSWORD) set('RAG_MINIO_PASSWORD', randomBytes(24).toString('hex'));
}
const vars = { ...process.env, ...settings };
const app = args.includes('--app');
function docker(...commands) {
  const result = spawnSync('docker', commands, { cwd: root, env: vars, stdio: 'inherit', windowsHide: true });
  if (result.error || result.status !== 0) throw Error('Docker command failed. Check Docker Desktop access and its output above.');
}
const compose = ['compose', '--env-file', envFile,
  ...(app ? ['-f', 'compose.yaml'] : []), '-f', 'compose.rag.yaml',
  ...(app ? ['-f', 'compose.rag.app.yaml'] : []), '-p', 'yoho-video'];
const url = new URL(settings.RAG_SERVICE_URL || 'http://127.0.0.1:' + (settings.RAG_PORT || 8105));
const headers = { Authorization: 'Bearer ' + (settings.RAG_API_TOKEN ?? ''), 'Content-Type': 'application/json' };
async function request(path, data, timeout = 120000) {
  const result = await fetch(new URL(path, url), {
    method: data === undefined ? 'GET' : 'POST', headers,
    body: data === undefined ? undefined : JSON.stringify(data), signal: AbortSignal.timeout(timeout), redirect: 'error',
  });
  if (!result.ok) throw Error('RAG request failed with HTTP ' + result.status);
  return result.json();
}
async function ready() {
  const result = await request('/health/ready', undefined, 15000);
  if (result.device !== 'cuda:0' || result.chunks < 1 || result.needs_reindex)
    throw Error('CUDA index is not ready. Run rag:reindex when the document has changed.');
  return result;
}
async function evaluate() {
  const cases = JSON.parse(readFileSync('apps/rag/evaluation.json', 'utf8'));
  const health = await ready();
  let hits = 0, reciprocal = 0;
  const times = [], rows = [];
  for (const row of cases) {
    const result = await request('/query', { question: row.question, previous: row.previous || [], top_k: 5 });
    if (result.routes < 2 || result.candidate_count < 1) throw Error('Hybrid retrieval did not return candidates');
    const position = result.hits.findIndex(hit => row.titles.includes(hit.title));
    if (position >= 0) { hits++; reciprocal += 1 / (position + 1); }
    times.push(result.elapsed_ms);
    const evaluated = { case: row.id, passed: position >= 0, rank: position >= 0 ? position + 1 : null,
      elapsedMs: result.elapsed_ms, titles: result.hits.map(hit => hit.title) };
    rows.push(evaluated);
    console.log(JSON.stringify(evaluated));
  }
  const report = { generatedAt: new Date().toISOString(), gpu: health.gpu, pipeline: health.pipeline || 'pre-langchain-deployment', collection: health.collection, chunks: health.chunks,
    hit_at_5: hits / cases.length, mrr: reciprocal / cases.length,
      p95_ms: times.sort((a,b) => a-b)[Math.ceil(times.length * .95) - 1], cases: rows };
  mkdirSync('reports', { recursive: true });
  writeFileSync('reports/rag-evaluation.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ ...report, cases: undefined }));
  if (hits / cases.length < .8) throw Error('Retrieval evaluation is below 80%. Inspect misses before enabling RAG.');
}

try {
  if (action === 'configure') { console.log('RAG credentials configured without changing the chat provider.'); }
  if (action === 'check') docker(...compose, 'config', '--quiet');
  if (action === 'deploy') {
    docker('version', '--format', '{{.Server.Version}}');
    docker(...compose, 'config', '--quiet');
    docker(...compose, 'up', '-d', '--build', '--wait', '--wait-timeout', '3600', ...(app ? [] : ['rag']));
    await evaluate();
    if (!app) {
      set('RAG_ENABLED', '1');
      set('RAG_SERVICE_URL', url.origin);
      // Reload the local development process, which reads .env on restart.
      const { utimesSync } = await import('node:fs');
      utimesSync('apps/server/src/ai/rag.service.ts', new Date(), new Date());
    }
    console.log('GPU RAG is ready and retrieval evaluation passed.');
  }
  if (action === 'status') console.log(JSON.stringify(await ready()));
  if (action === 'reindex') {
    await request('/reindex', {}, 3600000);
    await evaluate();
    console.log('Knowledge reindex and evaluation passed.');
  }
  if (action === 'eval') await evaluate();
} catch (error) {
  console.error(error instanceof Error ? error.message : 'RAG operation failed');
  process.exitCode = 1;
}

