const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { buffer } = require('node:stream/consumers');
const { visualFixture } = require('./helpers/visual-fixture.cjs');
const { extractVisualFrames, visualMetadata, visualFrame, framePositions } = require('../dist/ai/visual-frames.js');
const { VideoVisualService, VideoVisualController, wantsCommentVisual } = require('../dist/video-visual.js');
const { AiService } = require('../dist/ai/ai.service.js');
const { atTime } = require('../dist/ai/video-evidence.js');
const environment = { ...process.env };
beforeEach(() => Object.assign(process.env, { YOHO_LOCAL_VISION: '1', YOHO_LOCAL_VISION_MODEL: 'test-vision',
  YOHO_LOCAL_VISION_BASE_URL: 'http://vision.invalid/v1' }));
afterEach(() => { process.env = { ...environment }; });
function model() {
  const observed = [], asked = [];
  return { observed, asked, visionReadiness: async () => ({ status: 'ready' }),
    inspectFrame: async frame => { observed.push(frame); return { description: '可见的测试画面', ocr: [{ text: 'TEST 42', uncertain: false }], uncertain: false }; },
    answerVision: async (frames, question) => { asked.push({ frames, question }); return { answer: '依据采样画面回答', frameIds: [frames[0].id], uncertain: false }; },
  };
}
async function setup(t) {
  const f = await visualFixture();
  t.after(async () => { await f.jobs.onModuleDestroy(); await f.clean(); });
  const ai = model();
  return { ...f, ai, service: new VideoVisualService(f.infra, ai, f.jobs) };
}

test('scene and coverage positions are bounded, sorted and include the later video', () => {
  assert.equal(atTime('看 00:01.750 的画面'), 1750);
  const times = framePositions(100000, [1000, 20000, 50000, 90000, -1, 100001]);
  assert.ok(times.length <= 12);
  assert.ok(times.some(p => p.timeMs >= 90000));
  assert.ok(times.every((p, i) => p.timeMs >= 0 && p.timeMs < 100000 && (!i || p.timeMs >= times[i - 1].timeMs)));
});

test('real FFmpeg detects a scene change, removes exact duplicates and preserves decoded timestamps', async t => {
  const f = await setup(t), signal = AbortSignal.timeout(30000);
  const meta = await visualMetadata(f.path, signal);
  assert.equal(meta.durationMs, 4000);
  const exact = await visualFrame(f.path, 1750, meta, signal);
  assert.equal(exact.timeMs, 2000);
  assert.equal(exact.requestedMs, 1750);
  assert.equal(exact.image.readUInt16BE(), 0xffd8);
  const result = await extractVisualFrames(f.path, signal);
  assert.equal(result.sceneDetection, 'available');
  assert.equal(result.frames.length, 2);
  assert.ok(result.frames.some(f => f.timeMs < 2000));
  assert.ok(result.frames.some(f => f.timeMs >= 2000));
  await assert.rejects(visualFrame(f.path, 4000, meta, signal), /超出视频时长/);
});

test('analysis stores bounded OCR and frame metadata and reuses the current source', async t => {
  const f = await setup(t);
  await f.service.start('video', { id: 'viewer' }); await f.jobs.settled();
  const ready = await f.service.status('video');
  assert.equal(ready.status, 'ready');
  assert.equal(ready.analysis.frames.length, 2);
  assert.equal(ready.analysis.frames[0].ocr[0].text, 'TEST 42');
  const first = ready.analysis.frames[0];
  const image = await buffer(await f.service.image('video', first.id, ready.analysis.analysisId));
  assert.equal(image.readUInt16BE(), 0xffd8);
  const calls = f.ai.observed.length;
  assert.equal((await f.service.start('video', { id: 'viewer' })).status, 'ready');
  assert.equal(f.ai.observed.length, calls);
  assert.ok(f.ai.observed.every(frame => frame.image.length > 0));
});

test('source and model changes invalidate both the index and stale image URLs', async t => {
  const f = await setup(t);
  await f.service.start('video', { id: 'viewer' }); await f.jobs.settled();
  const ready = await f.service.status('video');
  f.source.id = 'new-source';
  assert.equal((await f.service.status('video')).status, 'idle');
  await assert.rejects(f.service.image('video', 'f000', ready.analysis.analysisId), { status: 404 });
  f.source.id = 'source-a'; process.env.YOHO_LOCAL_VISION_MODEL = 'different-model';
  assert.equal((await f.service.status('video')).status, 'idle');
});

test('exact-time vision questions work without an index and cite the decoded frame time', async t => {
  const f = await setup(t);
  const answer = await f.service.ask('video', '画面文字', { id: 'viewer' }, 1750);
  assert.equal(answer.references[0].timeMs, 2000);
  assert.equal(f.ai.asked[0].frames[0].timeMs, 2000);
  assert.ok(!f.values.has('soraplay:visual:worker'));
  const url = new URL(answer.references[0].imageUrl, 'http://local.invalid');
  const jpeg = await buffer(await f.service.image('video', answer.references[0].id, url.searchParams.get('v')));
  assert.equal(jpeg.readUInt16BE(), 0xffd8);
});

test('questions without timestamps use only supplied cached images and reject fabricated citations', async t => {
  const f = await setup(t);
  await assert.rejects(f.service.ask('video', '画面颜色', { id: 'viewer' }), { status: 409 });
  await f.service.start('video', { id: 'viewer' }); await f.jobs.settled();
  await f.service.ask('video', '画面颜色', { id: 'viewer' });
  assert.equal(f.ai.asked[0].frames.length, 2);
  f.ai.answerVision = async () => ({ answer: '捏造', frameIds: ['not-provided'], uncertain: false });
  await assert.rejects(f.service.ask('video', '画面颜色', { id: 'viewer' }), { status: 502 });
});

test('a question about frames and speech adds actual transcript cues without treating OCR as dialogue', async t => {
  const f = await setup(t);
  const service = new VideoVisualService(f.infra, f.ai, f.jobs, { status: async () => ({ status: 'ready',
    cues: [{ startMs: 1000, endMs: 2200, text: '真实语音原文' }] }) });
  const result = await service.ask('video', '画面和字幕', { id: 'viewer' }, 1750);
  assert.match(result.answer, /语音字幕（已有转写）/);
  assert.match(result.answer, /真实语音原文/);
  assert.equal(result.references[0].timeMs, 2000);
  const inaccessible = new VideoVisualService(f.infra, f.ai, f.jobs, { status: async () => { throw Error('storage offline'); } });
  const unreadable = await inaccessible.ask('video', '画面和字幕', { id: 'viewer' }, 1750);
  assert.match(unreadable.answer, /暂时无法读取语音字幕/);
  assert.doesNotMatch(unreadable.answer, /暂无可用语音字幕/);
});

test('failed recognition is sanitized and can be retried; unpublished sources are never served', async t => {
  const f = await setup(t), real = f.ai.inspectFrame;
  f.ai.inspectFrame = async () => { throw Error('secret model payload'); };
  await f.service.start('video', { id: 'viewer' }); await f.jobs.settled();
  const state = await f.service.status('video');
  assert.equal(state.status, 'failed');
  assert.doesNotMatch(JSON.stringify(state), /secret model payload/);
  f.ai.inspectFrame = real;
  await f.service.start('video', { id: 'viewer' }); await f.jobs.settled();
  assert.equal((await f.service.status('video')).status, 'ready');
  f.hide();
  await assert.rejects(f.service.status('video'), { status: 404 });
  await assert.rejects(f.service.ask('video', '画面颜色', { id: 'viewer' }, 1000), { status: 404 });
});

test('a worker initialization failure rejects a visual question instead of leaving it pending', async t => {
  const f = await setup(t), set = f.infra.redis.set;
  f.infra.redis.set = async (...args) => { if (args[0].includes(':state:')) throw Error('Redis offline'); return set(...args); };
  await assert.rejects(Promise.race([f.service.ask('video', '画面颜色', { id: 'viewer' }, 1000),
    new Promise((_, reject) => { const timer = setTimeout(() => reject(Error('hung')), 1000); timer.unref(); })]), { status: 502 });
});

test('out of range times, traversal IDs and invalid API inputs are rejected before inference', async t => {
  const f = await setup(t);
  await assert.rejects(f.service.ask('video', '画面', { id: 'viewer' }, -1), { status: 400 });
  await assert.rejects(f.service.image('video', '../../private', 'anything'), { status: 404 });
  const api = new VideoVisualController({ requireAccount: async () => { throw new (require('@nestjs/common').UnauthorizedException)(); } }, f.service);
  await assert.rejects(api.start({ headers: {} }, 'video'), { status: 403 });
  await assert.rejects(api.ask({ headers: { 'x-frame-request': '1' } }, 'video', { question: '画面' }), { status: 401 });
  assert.equal(f.ai.asked.length, 0);
});

test('the unified vision adapter sends images and JSON schema and validates local output', async t => {
  const original = global.fetch;
  t.after(() => { global.fetch = original; });
  global.fetch = async (_url, init) => {
    const data = JSON.parse(init.body);
    assert.equal(data.model, 'test-vision');
    assert.equal(data.response_format.type, 'json_schema');
    assert.equal(data.messages.at(-1).content.filter(p => p.type === 'image_url').length, 1);
    return Response.json({ choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify({ description: '蓝色背景',
      ocr: [{ text: 'TEST 42', uncertain: false }], uncertain: false }) }, finish_reason: 'stop' }] });
  };
  const result = await new AiService().inspectFrame({ id: 'f000', timeMs: 1000, image: Buffer.from([255, 216, 255, 217]) });
  assert.equal(result.ocr[0].text, 'TEST 42');
});

test('visual routing preserves general questions and a text-only subtitle request', () => {
  assert.equal(wantsCommentVisual('这段视频的屏幕上写了什么'), true);
  assert.equal(wantsCommentVisual('提取关键帧'), true);
  assert.equal(wantsCommentVisual('如何搭配衣服颜色'), false);
  assert.equal(wantsCommentVisual('总结 Java 的知识点'), false);
});

test('HTTP visual routes serve current JPEG frames, authenticate generation and return real time references', async t => {
  const { Module, UnauthorizedException } = require('@nestjs/common');
  const { NestFactory } = require('@nestjs/core');
  const { AuthService } = require('../dist/auth.service.js');
  const { MediaJobs } = require('../dist/ai/media-jobs.js');
  const { InfrastructureService } = require('../dist/infrastructure/infrastructure.service.js');
  const f = await setup(t);
  class TestModule {}
  Module({ controllers: [VideoVisualController], providers: [VideoVisualService,
    { provide: InfrastructureService, useValue: f.infra },
    { provide: AiService, useValue: f.ai },
    { provide: MediaJobs, useValue: f.jobs },
    { provide: AuthService, useValue: { requireAccount: async req => {
      if (req.headers['x-test-account'] !== 'viewer') throw new UnauthorizedException();
      return { id: 'viewer' };
    } } },
  ] })(TestModule);
  const app = await NestFactory.create(TestModule, { logger: false, abortOnError: false });
  t.after(() => app.close());
  app.setGlobalPrefix('api'); await app.listen(0, '127.0.0.1');
  const url = await app.getUrl(), id = '11111111-1111-4111-8111-111111111111';
  const endpoint = url + '/api/videos/' + id + '/visual';
  assert.equal((await fetch(endpoint, { method: 'POST', headers: { 'X-Frame-Request': '1' } })).status, 401);
  const headers = { 'X-Frame-Request': '1', 'X-Test-Account': 'viewer', 'Content-Type': 'application/json' };
  assert.equal((await fetch(endpoint, { method: 'POST', headers })).status, 202);
  await f.jobs.settled();
  const ready = await (await fetch(endpoint)).json();
  assert.equal(ready.status, 'ready');
  const imageUrl = url + ready.analysis.frames[0].imageUrl;
  const image = await fetch(imageUrl);
  assert.equal(image.status, 200);
  assert.match(image.headers.get('content-type'), /image\/jpeg/);
  assert.equal(image.headers.get('cache-control'), 'no-store');
  assert.equal(Buffer.from(await image.arrayBuffer()).readUInt16BE(), 0xffd8);
  const result = await fetch(endpoint + '/ask', { method: 'POST', headers, body: JSON.stringify({ question: '画面文字', atMs: 1750 }) });
  assert.equal(result.status, 200);
  assert.equal((await result.json()).references[0].timeMs, 2000);
  assert.equal((await fetch(endpoint + '/ask', { method: 'POST', headers, body: JSON.stringify({ question: '画面', atMs: -1 }) })).status, 400);
  f.hide();
  assert.equal((await fetch(imageUrl)).status, 404);
});
