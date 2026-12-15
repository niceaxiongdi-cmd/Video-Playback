const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { discoverVideos, discoveryQuery } = require('../dist/ai/video-discovery.js');
const { ActivityService } = require('../dist/ai/activity.service.js');
const { DialogueService } = require('../dist/ai/dialogue.service.js');
const { DialogueStore } = require('../dist/ai/dialogue-store.js');
const { YohoController } = require('../dist/ai/yoho.controller.js');
const redis = require('../../../scripts/agent-fixture-redis.cjs');
const rows = Array.from({ length: 12 }, (_, i) => ({ id: `10000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
  title: '原创动画' + i, description: '', category: 'animation' }));
function setup() {
  let reads = 0;
  const match = where => {
    assert.equal(where.status, 'PUBLISHED'); assert.equal(where.deletedAt, null);
    assert.deepEqual(where.files, { some: { kind: 'SOURCE' } });
    return rows.filter(v => (!where.id || v.id === where.id) && (!where.category || v.category === where.category.slug) &&
      (!where.OR || v.title.includes(where.OR[0].title.contains)));
  };
  const db = { video: { findMany: async ({ where, select, skip, take }) => {
    reads++; assert.deepEqual(Object.keys(select).sort(), ['description', 'id', 'title']); return match(where).slice(skip, skip + take);
  }, count: async ({ where }) => match(where).length } };
  const activity = new ActivityService({ database: db });
  const no = () => assert.fail('catalog discovery must not call a text model or knowledge retrieval');
  const ai = { generate: no }, transcript = { status: async () => ({ status: 'ready', cues: [{ startMs: 0, endMs: 1000, text: '真实字幕' }] }) };
  db.video.findFirst = async ({ where }) => ({ ...rows.find(v => v.id === where.id), durationMs: 1000, files: [] });
  const graph = new DialogueService(new DialogueStore({ redis: redis() }), activity, transcript, ai, { retrieve: no });
  const controller = new YohoController({ requireAccount: async () => ({ id: 'test-viewer', role: 'user' }) }, ai, activity, transcript, undefined, graph);
  const conversationId = randomUUID();
  return { db, ask: prompt => controller.reply({ headers: { 'x-frame-request': '1' } }, { prompt, conversationId }), reads: () => reads };
}
test('natural animation recommendation is parsed without treating the wording as a literal title', () => {
  for (const q of ['能给我推荐一下动画类的视频吗', '有什么好看的动漫视频', '推荐几部动画', '给我找部动画片'])
    assert.deepEqual(discoveryQuery(q), { keyword: '', category: 'animation', page: 1, refs: [] });
  assert.equal(discoveryQuery('怎么推荐视频'), undefined);
  assert.equal(discoveryQuery('我的收藏有哪些'), undefined);
  assert.equal(discoveryQuery('帮我找一下《机器人》的视频').keyword, '机器人');
});
test('recommendations use published source metadata, paginate, preserve ordinals and route selected subtitles', async () => {
  const s = setup();
  const first = (await s.ask('能给我推荐一下动画类的视频吗')).text;
  assert.match(first, /原创动画0/); assert.match(first, /\/watch\/10000000/);
  assert.doesNotMatch(first, /千与千寻|查不到|没有.*片库/);
  assert.match((await s.ask('下一页')).text, /原创动画10/);
  const second = (await s.ask('这页第二个是什么')).text;
  assert.match(second, /原创动画11/); assert.doesNotMatch(second, /原创动画10/);
  assert.match((await s.ask('第二个视频的字幕是什么')).text, /真实字幕/);
  assert.ok(s.reads() >= 3);
});
test('empty category search reports no result and public catalog actions remain read-only', async () => {
  const s = setup();
  assert.match((await s.ask('推荐《不存在的名字》的动画视频')).text, /未找到/);
  assert.match((await s.ask('帮我推荐动画视频')).text, /原创动画/);
  assert.match((await s.ask('删除第二个')).text, /读取权限/);
  const result = await discoverVideos(s.db, { keyword: '', category: 'animation', page: 2, refs: [] });
  assert.ok(result.refs.includes('spring-beyond'));
  assert.ok(result.refs.includes('open-spring'));
});

test('built-in catalog references never enter UUID database queries', async () => {
  const no = async () => assert.fail('built-in IDs must not be sent to UUID columns');
  const result = await discoverVideos({ video: { findMany: no, count: no } },
    { keyword: '', category: 'animation', page: 1, refs: [] }, 'open-spring');
  assert.match(result.text, /春（Spring）/); assert.match(result.text, /\/watch\/open-spring/);
});

test('public comment recommendations read the same catalog without model generation', async () => {
  const { CommentAssistantService } = require('../dist/comment-assistant.service.js');
  const s = setup(); let stored;
  s.db.comment = { findFirst: async () => ({ authorId: 'test-viewer', threadKey: 'spring-beyond', videoId: null, parentId: null, replyToId: null }) };
  s.db.$transaction = fn => fn({ comment: { updateMany: async () => ({ count: 1 }), create: async ({ data }) => { stored = data; } } });
  const assistant = new CommentAssistantService({ database: s.db, redis: { eval: async () => 1 } },
    { generate: () => assert.fail('public catalog must not use a model') }, {});
  await assistant.respond('test-comment', '推荐一些动画视频');
  assert.match(stored.body, /原创动画0/); assert.match(stored.body, /\/watch\//);
});
