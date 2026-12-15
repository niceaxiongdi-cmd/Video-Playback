import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { performance } from 'node:perf_hooks';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
process.chdir(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
const arg = name => process.argv.find(a => a.startsWith('--' + name + '='))?.split('=').slice(1).join('=');
const count = Number(arg('requests') || 12), concurrency = Number(arg('concurrency') || 2);
if (!Number.isInteger(count) || count < 2 || count > 100 || !Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8) throw Error('Use 2..100 requests and 1..8 workers.');
const settings = { ...process.env, ...(existsSync('.env') ? parseEnv(readFileSync('.env', 'utf8')) : {}) };
const url = new URL(settings.RAG_SERVICE_URL || 'http://127.0.0.1:8105');
const cases = JSON.parse(readFileSync('apps/rag/evaluation.json', 'utf8'));
const headers = { Authorization: 'Bearer ' + (settings.RAG_API_TOKEN || ''), 'Content-Type': 'application/json' };
async function request(path, data) {
  const r = await fetch(new URL(path, url), { method: data ? 'POST' : 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(120000), ...(data ? { body: JSON.stringify(data) } : {}) });
  if (!r.ok) { await r.body?.cancel(); return { status: r.status }; }
  return { status: r.status, data: await r.json() };
}
try {
  if ((settings.RAG_API_TOKEN || '').length < 24) throw Error('RAG token is not configured.');
  const before = await request('/health/ready');
  if (before.status !== 200) throw Error('GPU readiness returned HTTP ' + before.status + '. Wait for other RAG jobs to finish before benchmarking.');
  if (before.data.needs_reindex) throw Error('Reindex and verify the GPU service before benchmarking.');
  // Public guide queries only. Alternating repeated and varied questions exposes cache and saturation behavior.
  const rows = [], start = performance.now(); let next = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    for (;;) {
      const index = next++; if (index >= count) return;
      const row = cases[index % 2 === 0 ? 0 : index % cases.length];
      const began = performance.now();
      try {
        const result = await request('/query', { question: row.question, previous: row.previous || [], top_k: 5 });
        rows.push({ index, case: row.id, status: result.status, ms: Math.round(performance.now() - began),
          cacheHit: result.data?.cache_hit === true, correct: result.data ? result.data.hits.some(h => row.titles.includes(h.title)) : false });
      } catch { rows.push({ index, case: row.id, status: 0, ms: Math.round(performance.now() - began), cacheHit: false, correct: false }); }
    }
  }));
  const elapsedMs = Math.round(performance.now() - start), ok = rows.filter(r => r.status === 200), times = ok.map(r => r.ms).sort((a,b) => a-b);
  const percentile = n => times[Math.max(0, Math.ceil(times.length * n) - 1)] ?? null;
  const report = { generatedAt: new Date().toISOString(), pipeline: before.data.pipeline || 'pre-langchain-deployment',
    device: before.data.device, gpu: before.data.gpu, collection: before.data.collection, chunks: before.data.chunks,
    requests: count, concurrency, elapsedMs, success: ok.length, busy: rows.filter(r => r.status === 429).length,
    otherFailures: rows.filter(r => r.status !== 200 && r.status !== 429).length,
    successRate: ok.length / count, hitAt5: ok.length ? ok.filter(r => r.correct).length / ok.length : null,
    cacheHits: ok.filter(r => r.cacheHit).length, successfulRequestsPerSecond: ok.length * 1000 / elapsedMs,
    p50Ms: percentile(.5), p95Ms: percentile(.95), p99Ms: percentile(.99), rows: rows.sort((a,b) => a.index-b.index) };
  mkdirSync('reports', { recursive: true });
  writeFileSync('reports/rag-performance.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ ...report, rows: undefined }));
  if (report.otherFailures || report.successRate < .95 || report.hitAt5 < .8) process.exitCode = 1;
} catch (error) { console.error(error instanceof Error ? error.message : 'Benchmark failed'); process.exitCode = 1; }
