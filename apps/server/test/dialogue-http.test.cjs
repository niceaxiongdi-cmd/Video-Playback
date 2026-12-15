const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const { NestFactory } = require('@nestjs/core');
const { Module } = require('@nestjs/common');
const Redis = require('ioredis');
const { DialogueService } = require('../dist/ai/dialogue.service.js');
const { DialogueStore } = require('../dist/ai/dialogue-store.js');
const { ActivityService } = require('../dist/ai/activity.service.js');
const { YohoController } = require('../dist/ai/yoho.controller.js');
const { AuthService } = require('../dist/auth.service.js');
const { AiService } = require('../dist/ai/ai.service.js');
const { RagService } = require('../dist/ai/rag.service.js');
const { InfrastructureService } = require('../dist/infrastructure/infrastructure.service.js');
const { TranscriptService } = require('../dist/video-transcript.js');
const { fixture, A, B } = require('../../../scripts/test-agent-dialogues.cjs');

test('two Nest instances share actor-scoped Redis context across chat and stream HTTP routes',
  { skip: !process.env.REDIS_URL }, async t => {
    const redis = new Redis(process.env.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 0, connectTimeout: 2000, retryStrategy: null });
    t.after(async () => {
      try { await redis.del(...keys); }
      finally { redis.disconnect(); }
    });
    await redis.connect();
    const f = fixture();
    const conv = randomUUID(), fresh = randomUUID();
    const keys = [A, B].flatMap(actor => [conv, fresh].flatMap(id => {
      const key = 'yoho:dialogue:{' + createHash('sha256').update(actor + '\0' + id).digest('hex') + '}';
      return [key, key + ':lock'];
    }));
    // Only delete this test's random, exact keys. No production business writes.
    const old = { ...process.env };
    Object.assign(process.env, { AI_PROVIDER: 'openai', AI_API_KEY: 'virtual', AI_CHAT_MODEL: 'virtual' });
    t.after(() => { process.env = old; });
    const generated = [];
    class HttpModule {}
    Module({ controllers: [YohoController], providers: [
      ActivityService, DialogueStore, DialogueService,
      { provide: InfrastructureService, useValue: { ...f.infra, redis } },
      { provide: AuthService, useValue: { requireAccount: async () => f.user } },
      { provide: AiService, useValue: {
        generate: async params => { generated.push(params); return '请说明哪一类列表。'; },
        async *stream() { yield '公开回答'; },
      } },
      { provide: RagService, useValue: { context: async () => '公开说明' } },
      { provide: TranscriptService, useValue: { status: async () => null } },
    ] })(HttpModule);
    async function start() {
      const app = await NestFactory.create(HttpModule, { logger: false, abortOnError: false });
      t.after(() => app.close());
      app.setGlobalPrefix('api');
      await app.listen(0, '127.0.0.1');
      return app.getUrl();
    }
    const first = await start(), second = await start();
    async function ask(url, prompt, stream = false, conversationId = conv) {
      const res = await fetch(url + (stream ? '/api/ai/stream' : '/api/messages/yoho'), {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Frame-Request': '1' },
        body: JSON.stringify({ prompt, conversationId }), signal: AbortSignal.timeout(5000),
      });
      assert.equal(res.status, 200);
      if (!stream) return (await res.json()).text;
      const frames = (await res.text()).trim().split('\n').map(JSON.parse);
      assert.equal(frames.at(-1).type, 'done');
      assert.equal(frames.at(-1).mode, 'account');
      return frames.filter(f => f.type === 'delta').map(f => f.text).join('');
    }
    assert.match(await ask(first, '我的收藏'), /共12条/);
    assert.match(await ask(second, '第二页', true), /测试视频11/);
    assert.match(await ask(first, '回到第一页'), /测试动画/);
    f.switch();
    assert.match(await ask(second, '第二页'), /哪一类/);
    assert.match(generated.at(-1).system, /缺少可确认的对象/);
    assert.match(await ask(first, '我的收藏'), /隔离用户作品/);
    assert.match(await ask(second, '第二页', false, fresh), /哪一类/);
    for (const key of keys.filter(k => !k.endsWith(':lock'))) {
      const value = await redis.get(key);
      if (!value) continue;
      assert.ok(await redis.ttl(key) <= 1800);
      assert.doesNotMatch(value, /测试收藏夹|测试视频|模拟用户|fixture-a/);
    }
  });
