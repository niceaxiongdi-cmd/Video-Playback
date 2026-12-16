const { test } = require('node:test');
const assert = require('node:assert/strict');
const { videoEvidence, wantsVideoCommentary, wantsCommentCommentary } = require('../dist/ai/video-evidence.js');
const { resolveIntent } = require('../dist/ai/dialogue-intent.js');
const { CommentAssistantService } = require('../dist/comment-assistant.service.js');

test('explanation and critique resolve catalog ordinals and video follow-ups', () => {
  const catalog = { focus: 'catalog', catalog: { keyword: '', page: 1, refs: ['open-spring', 'spring-beyond'] } };
  for (const q of ['讲解第二个视频', '评价第二个', '第二个视频拍得怎么样']) {
    const intent = resolveIntent(q, catalog);
    assert.equal(intent.next.focus, 'video'); assert.match(intent.prompt, /\/watch\/spring-beyond/);
  }
  const prior = { focus: 'video', video: { id: 'open-spring', facet: '讲解' } };
  assert.match(resolveIntent('评价一下', prior).prompt, /\/watch\/open-spring/);
  assert.equal(resolveIntent('《春（Spring）》评价一下', { focus: 'none' }).next.focus, 'video');
  assert.equal(wantsVideoCommentary('你的回答评价一下'), false);
  assert.equal(wantsCommentCommentary('评价一下新手机'), false);
  assert.equal(wantsCommentCommentary('评价一下'), true);
  assert.equal(wantsCommentCommentary('讲解并评价一下'), true);
  assert.ok(resolveIntent('评价一下', catalog).clarify);
  assert.match(resolveIntent('讲解一下', { ...catalog, catalog: { ...catalog.catalog, selectedRef: 'open-spring' } }).prompt, /\/watch\/open-spring/);
  assert.match(resolveIntent('有哪些缺点，具体说说', { focus: 'video', video: { id: 'open-spring', facet: '评价' } }).prompt, /\/watch\/open-spring 评价/);
});

test('a missing media source produces a factual no-evidence response instead of a metadata critique', async () => {
  const infra = { database: { video: { findFirst: async () => ({ title: '测试', description: '不能当作证据', durationMs: 10000, files: [] }) } } };
  const result = await videoEvidence(infra, { status: async () => ({ status: 'idle' }) }, {},
    '10000000-0000-4000-8000-000000000001', '评价一下');
  assert.match(result.direct, /未读取到/); assert.equal(result.video.commentary, true);
});

test('comment critique uses actual subtitle evidence and bypasses platform guide retrieval', async () => {
  const id = '10000000-0000-4000-8000-000000000001'; let stored, sent;
  const no = () => assert.fail('critique must not search platform help');
  const db = { video: { findFirst: async () => ({ title: '测试', description: '无证据的宣传', durationMs: 10000, files: [] }) },
    comment: { findFirst: async () => ({ authorId: 'owner', threadKey: id, videoId: id, parentId: null, replyToId: null }) },
    $transaction: fn => fn({ comment: { updateMany: async () => ({ count: 1 }), create: async ({ data }) => { stored = data; } } }) };
  const ai = { generate: async p => { sent = p; return '讲解：字幕说明了实验步骤。评价：依据字幕，解释顺序清晰。[00:00:01]'; } };
  const service = new CommentAssistantService({ database: db, redis: { eval: async () => 1 } }, ai,
    { status: async () => ({ status: 'ready', cues: [{ startMs: 1000, endMs: 2000, text: '先检查，再启动实验。' }] }) }, { retrieve: no, context: no });
  await service.respond('comment', '评价一下');
  assert.match(sent.prompt, /先检查/); assert.match(sent.system, /没有声音证据时不评价配乐/);
  assert.match(stored.body, /字幕/); assert.doesNotMatch(stored.body, /来源：/);
});
