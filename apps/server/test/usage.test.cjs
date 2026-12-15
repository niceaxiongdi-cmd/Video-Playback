const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { AiUsageService } = require('../dist/ai/usage.service.js');
const { AiUsageController } = require('../dist/ai/usage.controller.js');
const { AiService } = require('../dist/ai/ai.service.js');
const { referenced } = require('../dist/ai/citations.js');
const env = { ...process.env }, originalFetch = global.fetch;
afterEach(() => { process.env = { ...env }; global.fetch = originalFetch; });
class MemoryRedis {
  hashes = new Map(); slots = new Map();
  on() {} disconnect() {}
  async eval(script, count, key, now, expiry, limit, token) {
    const set = this.slots.get(key) || new Map(); this.slots.set(key, set);
    for (const [id, expires] of set) if (expires <= now) set.delete(id);
    if (set.size >= limit) return 0;
    set.set(token, expiry); return 1;
  }
  async zrem(key, token) { return this.slots.get(key)?.delete(token) ? 1 : 0; }
  async zadd(key, xx, ch, expiry, token) { if (!this.slots.get(key)?.has(token)) return 0; this.slots.get(key).set(token, expiry); return 1; }
  pipeline() {
    const ops = [], self = this;
    return { hincrby(key, field, n) { ops.push([key, field, n]); }, expire() {}, async exec() {
      for (const [key, field, n] of ops) { const hash = self.hashes.get(key) || {}; hash[field] = Number(hash[field] || 0) + n; self.hashes.set(key, hash); }
      return ops.map(() => [null, 1]);
    } };
  }
  async hgetall(key) { return this.hashes.get(key) || {}; }
}
function service(redis = new MemoryRedis()) {
  delete process.env.REDIS_URL;
  const usage = new AiUsageService(); usage.redis = redis; return usage;
}
test('aggregate usage separates accounts, never stores content, and reports unknown prices', async () => {
  const usage = service();
  process.env.AI_PRICING_JSON = JSON.stringify({ 'test/model': { inputPerMillion: 2, outputPerMillion: 4 } });
  await usage.record({ actorId: 'alice', provider: 'test', model: 'model', operation: 'chat', tokens: { inputTokens: 100, outputTokens: 50 }, durationMs: 1200, status: 'success' });
  await usage.record({ actorId: 'bob', provider: 'local', model: 'vision', operation: 'vision', durationMs: 3000, status: 'failed' });
  const own = await usage.read('alice'), other = await usage.read('bob'), all = await usage.read();
  assert.equal(own.calls, 1); assert.equal(own.estimatedCost, .0004); assert.equal(own.p95BucketMs, 3000);
  assert.equal(own.models[0].estimatedCost, .0004); assert.equal(own.unpricedCalls, 0);
  assert.equal(other.inputTokens, 0); assert.equal(other.estimatedCost, null); assert.equal(other.models[0].estimatedCost, null);
  assert.equal(all.calls, 2); assert.equal(all.unpricedCalls, 1);
  assert.doesNotMatch(JSON.stringify([...usage.redis.hashes]), /alice|bob|prompt|question|answer|password/);
  await assert.rejects(usage.read('alice', 32), { status: 400 });
});
test('distributed slots are shared across service instances, abortable, and released', async () => {
  process.env.AI_MODEL_CONCURRENCY = '1';
  const redis = new MemoryRedis(), a = service(redis), b = service(redis);
  const first = await a.permit('text');
  const abort = new AbortController();
  const waiting = b.permit('text', abort.signal);
  abort.abort(); await assert.rejects(waiting, { name: 'AbortError' });
  assert.equal(redis.slots.get('yoho:ai:slots:text').size, 1);
  await first.release(); const second = await b.permit('text'); await second.release();
  assert.equal(redis.slots.get('yoho:ai:slots:text').size, 0);
  redis.eval = async () => { throw Error('private connection secret'); };
  await assert.rejects(a.permit('vision'), e => e.status === 503 && !String(e).includes('secret'));
});
test('ordinary users see only their own counters; global metrics require admin role', async () => {
  let actor;
  const controller = new AiUsageController({ requireAccount: async () => ({ id: 'me', role: 'user' }) }, { read: async id => { actor = id; return {}; } });
  await controller.own({ query: { actorId: 'other' } }, '7'); assert.equal(actor, 'me');
  await assert.rejects(controller.global({}, '7'), { status: 403 });
});

test('account request gate uses shared identity scope and releases the owned lease', async () => {
  const usage = service(); const calls = []; let locked = false, count = 0;
  usage.redis.eval = async (script, n, key, rate, token) => {
    calls.push([n, key]);
    if (n === 2) { if (locked) return 0; if (count >= 10) return -1; locked = true; count++; return 1; }
    if (script.includes("redis.call('del'")) { locked = false; return 1; }
    return 1;
  };
  const first = await usage.accountPermit('me');
  await assert.rejects(usage.accountPermit('me'), { status: 429 });
  await first.release();
  for (let i = 1; i < 10; i++) { const next = await usage.accountPermit('me'); await next.release(); }
  await assert.rejects(usage.accountPermit('me'), { status: 429 });
  assert.doesNotMatch(JSON.stringify(calls), /\bme\b/);
  assert.equal(calls[0][1], calls[1][1]);
});
test('model adapter records SDK token usage and releases its permit on provider failure', async () => {
  Object.assign(process.env, { AI_PROVIDER: 'openai-compatible', AI_BASE_URL: 'http://model.test/v1', AI_API_KEY: 'fake', AI_CHAT_MODEL: 'test', AI_TIMEOUT_MS: '1000' });
  let released = 0; const rows = [];
  const ai = new AiService({ permit: async () => ({ signal: new AbortController().signal, release: async () => { released++; } }), record: async row => rows.push(row) });
  global.fetch = async () => Response.json({ choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } });
  assert.equal(await ai.generate({ prompt: 'private prompt', actorId: 'me' }), 'ok');
  assert.equal(rows[0].tokens.inputTokens, 10); assert.equal(rows[0].tokens.outputTokens, 2); assert.equal(rows[0].status, 'success');
  global.fetch = async () => { throw Error('secret'); };
  await assert.rejects(ai.generate({ prompt: 'private prompt' }), { status: 502 });
  assert.equal(rows[1].status, 'failed'); assert.equal(released, 2);
  assert.doesNotMatch(JSON.stringify(rows), /private prompt|secret/);
});
test('citations retain ordinary numbered text, flag actual references, and reject fabricated numbers', () => {
  assert.deepEqual(referenced('数组 [1]'), { text: '数组 [1]' });
  const c = { id: 'a'.repeat(64), number: 1, section: '账号', title: '资料', excerpt: '公开说明', source: 'apps/server/yoho-knowledge.md', url: '/api/ai/knowledge?title=资料' };
  const value = referenced('进入资料页。[1] 不存在的来源。[9]', [c]);
  assert.doesNotMatch(value.text, /\[9\]/); assert.equal(value.citations[0].cited, true);
  assert.equal(referenced('一般常识', [c]).citations[0].cited, false);
});
