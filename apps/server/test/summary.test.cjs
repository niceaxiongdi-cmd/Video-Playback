const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { summarizeTimeline, summaryParts } = require('../dist/ai/hierarchical-summary.js');
const { TranscriptService } = require('../dist/video-transcript.js');
const { VideoSummaryService, VideoSummaryController, wantsCommentSummary } = require('../dist/video-summary.js');
const { mediaFixture } = require('./helpers/media-fixture.cjs');

const environment = { ...process.env };
beforeEach(() => Object.assign(process.env, { AI_PROVIDER: 'openai', AI_API_KEY: 'virtual-only', AI_CHAT_MODEL: 'summary-test' }));
afterEach(() => { process.env = { ...environment }; });
const signal = () => AbortSignal.timeout(10000);
test('video summary classification preserves unrelated general questions', () => {
  assert.equal(wantsCommentSummary('帮我总结这个视频，列出章节和知识点'), true);
  assert.equal(wantsCommentSummary('总结一下'), true);
  assert.equal(wantsCommentSummary('帮我总结 Java 的知识点'), false);
  assert.equal(wantsCommentSummary('总结上一条回答'), false);
});
const cues = n => Array.from({ length: n }, (_, i) => ({ startMs: i * 301000,
  endMs: i * 301000 + 1000, text: '知识内容' + i }));
function model(calls = []) {
  return { structured: async ({ prompt }) => {
    const { sources } = JSON.parse(prompt);
    calls.push(sources);
    return { title: '章节 ' + sources[0].id, summary: sources.map(s => s.summary).join('\n').slice(0, 1400),
      keyPoints: [{ text: '保留首尾依据', sourceIds: [...new Set([sources[0].id, sources.at(-1).id])] }] };
  } };
}
function readyFixture() {
  const f = mediaFixture();
  f.objects.set('media/video/transcripts/source-a.json', Buffer.from(JSON.stringify(cues(3))));
  const transcript = new TranscriptService(f.infra, {}, f.jobs);
  return { ...f, transcript };
}

test('full timeline is partitioned without dropping the tail and references retain real time bounds', async () => {
  const calls = [], progress = [];
  const result = await summarizeTimeline(model(calls), '完整视频', cues(13), signal(), async (done, total) => progress.push([done, total]));
  assert.equal(result.coverage.cues, 13);
  assert.equal(result.coverage.segments, 13);
  assert.equal(result.coverage.endMs, 3613000);
  assert.equal(result.chapters.length, 4);
  assert.ok(calls.some(sources => sources.some(s => s.summary.includes('知识内容12'))));
  assert.ok(result.knowledgePoints.flatMap(p => p.references).some(r => r.endMs === 3613000));
  assert.deepEqual(progress.at(-1), [18, 18]);
  assert.ok(result.chapters.every((c, i, arr) => c.endMs > c.startMs && (!i || c.startMs >= arr[i - 1].endMs)));
});

test('length and time splitting cover every cue once, including more than 60 cues', () => {
  const input = Array.from({ length: 180 }, (_, i) => ({ startMs: i * 1000, endMs: i * 1000 + 900, text: '字幕'.repeat(80) }));
  const parts = summaryParts(input);
  assert.equal(parts.reduce((n, p) => n + p.cues, 0), 180);
  assert.equal(parts.at(-1).endMs, 179900);
  assert.ok(parts.length > 1);
  assert.ok(parts.every(p => p.text.length <= 5000));
});

test('invalid model citations are rejected instead of inventing source timestamps', async () => {
  await assert.rejects(summarizeTimeline({ structured: async () => ({ title: '标题', summary: '内容',
    keyPoints: [{ text: '未知来源', sourceIds: ['not-a-real-source'] }] }) }, '测试', cues(1), signal()), /引用校验失败/);
});

test('invalid, empty and over-budget subtitles fail before any generation', () => {
  for (const input of [[], [{ startMs: 20, endMs: 10, text: 'bad' }], cues(65), [{ startMs: 0, endMs: 1, text: 'x'.repeat(5001) }]])
    assert.throws(() => summaryParts(input));
});

test('model failures and cancellation propagate without producing a partial completed summary', async () => {
  let count = 0;
  await assert.rejects(summarizeTimeline({ structured: async () => { if (++count === 2) throw Error('model failed');
    return { title: '标题', summary: '内容', keyPoints: [{ text: '要点', sourceIds: ['p0'] }] }; } }, '测试', cues(2), signal()), /model failed/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(summarizeTimeline(model(), '测试', cues(1), controller.signal), { name: 'AbortError' });
});

test('summary artifacts reuse the same source and invalidate when transcript, source or model changes', async () => {
  const f = readyFixture(), calls = [];
  const service = new VideoSummaryService(f.infra, f.transcript, model(calls), f.jobs);
  assert.equal((await service.status('video')).status, 'idle');
  assert.equal((await service.start('video', { id: 'viewer' })).status, 'processing');
  await f.jobs.settled();
  const ready = await service.status('video');
  assert.equal(ready.status, 'ready');
  const completedCalls = calls.length;
  assert.equal((await service.start('video', { id: 'other-viewer' })).status, 'ready');
  assert.equal(calls.length, completedCalls);
  f.objects.set('media/video/transcripts/source-a.json', Buffer.from(JSON.stringify(cues(4))));
  assert.equal((await service.status('video')).status, 'idle');
  f.source.id = 'source-b';
  await assert.rejects(service.status('video'), { status: 409 });
  f.objects.set('media/video/transcripts/source-b.json', Buffer.from(JSON.stringify(cues(3))));
  assert.equal((await service.status('video')).status, 'idle');
  f.source.id = 'source-a';
  f.objects.set('media/video/transcripts/source-a.json', Buffer.from(JSON.stringify(cues(3))));
  process.env.AI_CHAT_MODEL = 'new-model';
  assert.equal((await service.status('video')).status, 'idle');
});

test('missing subtitles, deleted and non-published sources cannot be summarized', async () => {
  const f = mediaFixture(), transcript = new TranscriptService(f.infra, {}, f.jobs);
  const service = new VideoSummaryService(f.infra, transcript, model(), f.jobs);
  await assert.rejects(service.start('video', { id: 'viewer' }), { status: 409 });
  f.hide();
  await assert.rejects(service.status('video'), { status: 404 });
  assert.equal(f.values.size, 0);
});

test('failed jobs are sanitized and can be retried without retaining partial output', async () => {
  const f = readyFixture();
  let fail = true;
  const service = new VideoSummaryService(f.infra, f.transcript, { structured: async (...args) => {
    if (fail) throw Error('secret provider token');
    return model().structured(...args);
  } }, f.jobs);
  await service.start('video', { id: 'viewer' }); await f.jobs.settled();
  const failed = await service.status('video');
  assert.equal(failed.status, 'failed');
  assert.doesNotMatch(JSON.stringify(failed), /secret provider token/);
  fail = false;
  await service.start('video', { id: 'viewer' }); await f.jobs.settled();
  assert.equal((await service.status('video')).status, 'ready');
});

test('summary POST requires both an application request and authenticated account', async () => {
  let calls = 0;
  const api = new VideoSummaryController({ requireAccount: async () => { throw Object.assign(Error('unauthorized'), { status: 401 }); } },
    { start: async () => { calls++; } });
  await assert.rejects(api.start({ headers: {} }, 'video'), { status: 403 });
  await assert.rejects(api.start({ headers: { 'x-frame-request': '1' } }, 'video'), { status: 401 });
  assert.equal(calls, 0);
});

test('expired worker leases expose an interrupted state and a concurrent job cannot replace the owner', async () => {
  const f = mediaFixture();
  f.values.set('worker:state:source', JSON.stringify({ status: 'processing', stage: 'transcribing' }));
  assert.match((await f.jobs.status('worker', 'source')).message, /中断/);
  f.values.set('worker', 'other-source:lease');
  await assert.rejects(f.jobs.start('worker', 'source', async () => {}, '失败'), { status: 409 });
  assert.equal(f.values.get('worker'), 'other-source:lease');
});

test('a replaced source prevents the old summary from being published', async () => {
  const f = readyFixture();
  const ai = { structured: async (...args) => {
    const result = await model().structured(...args);
    f.source.id = 'source-b';
    f.objects.set('media/video/transcripts/source-b.json', Buffer.from(JSON.stringify(cues(3))));
    return result;
  } };
  const service = new VideoSummaryService(f.infra, f.transcript, ai, f.jobs);
  await service.start('video', { id: 'viewer' }); await f.jobs.settled();
  assert.ok([...f.objects.keys()].every(key => !key.includes('/summaries/')));
});

test('cached results and in-flight tasks do not spend another generation quota', async () => {
  const f = readyFixture();
  const service = new VideoSummaryService(f.infra, f.transcript, model(), f.jobs);
  await service.start('video', { id: 'viewer' }); await f.jobs.settled();
  const rateKey = [...f.values.keys()].find(k => k.includes(':rate:'));
  assert.equal(f.values.get(rateKey), '1');
  await service.start('video', { id: 'viewer' });
  assert.equal(f.values.get(rateKey), '1');
  f.objects.set('media/video/transcripts/source-a.json', Buffer.from(JSON.stringify(cues(4))));
  f.values.set(rateKey, '5');
  await assert.rejects(service.start('video', { id: 'viewer' }), { status: 429 });
});

test('HTTP summary and VTT endpoints validate identity, serialize completed results and hide withdrawn videos', async t => {
  const { NestFactory } = require('@nestjs/core');
  const { Module, UnauthorizedException } = require('@nestjs/common');
  const { AuthService } = require('../dist/auth.service.js');
  const { AiService } = require('../dist/ai/ai.service.js');
  const { WhisperService } = require('../dist/ai/whisper.service.js');
  const { MediaJobs } = require('../dist/ai/media-jobs.js');
  const { InfrastructureService } = require('../dist/infrastructure/infrastructure.service.js');
  const { TranscriptController } = require('../dist/video-transcript.js');
  const f = mediaFixture(), id = '11111111-1111-4111-8111-111111111111';
  f.objects.set('media/' + id + '/transcripts/source-a.json', Buffer.from(JSON.stringify(cues(3))));
  class TestModule {}
  Module({ controllers: [VideoSummaryController, TranscriptController], providers: [
    TranscriptService, VideoSummaryService, MediaJobs,
    { provide: InfrastructureService, useValue: f.infra },
    { provide: AuthService, useValue: { requireAccount: async req => {
      if (req.headers['x-test-auth'] !== 'owner') throw new UnauthorizedException();
      return { id: 'owner' };
    } } },
    { provide: WhisperService, useValue: {} },
    { provide: AiService, useValue: model() },
  ] })(TestModule);
  const app = await NestFactory.create(TestModule, { logger: false, abortOnError: false });
  t.after(() => app.close());
  app.setGlobalPrefix('api'); await app.listen(0, '127.0.0.1');
  const url = await app.getUrl();
  const endpoint = url + '/api/videos/' + id;
  assert.equal((await fetch(endpoint + '/summary', { method: 'POST', headers: { 'X-Frame-Request': '1' } })).status, 401);
  const started = await fetch(endpoint + '/summary', { method: 'POST', headers: { 'X-Frame-Request': '1', 'X-Test-Auth': 'owner' } });
  assert.equal(started.status, 202);
  await app.get(MediaJobs).settled();
  const result = await fetch(endpoint + '/summary');
  assert.equal(result.status, 200);
  assert.equal((await result.json()).summary.coverage.cues, 3);
  const vtt = await fetch(endpoint + '/transcript/captions.vtt');
  assert.equal(vtt.status, 200); assert.match(await vtt.text(), /^WEBVTT/);
  f.hide();
  assert.equal((await fetch(endpoint + '/summary')).status, 404);
});
