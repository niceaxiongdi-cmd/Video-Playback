const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { EventEmitter } = require('node:events');
const { DialogueService } = require('../dist/ai/dialogue.service.js');
const { DialogueStore } = require('../dist/ai/dialogue-store.js');
const { resolveIntent } = require('../dist/ai/dialogue-intent.js');
const { ActivityService } = require('../dist/ai/activity.service.js');
const { YohoController } = require('../dist/ai/yoho.controller.js');
const { fixture, A, B } = require('../../../scripts/test-agent-dialogues.cjs');
const fixtureRedis = require('../../../scripts/agent-fixture-redis.cjs');
const environment = { ...process.env };
beforeEach(() => { process.env.AI_PROVIDER = 'openai'; process.env.AI_API_KEY = 'virtual-test'; process.env.AI_CHAT_MODEL = 'virtual-test'; });
afterEach(() => { process.env = { ...environment }; });

function setup() {
  const f = fixture(), activity = new ActivityService(f.infra);
  const generated = [], retrieved = [];
  const ai = { generate: async p => { generated.push(p); return '你好，请说明哪一类列表。'; },
    async *stream(p) { generated.push(p); yield '回答'; } };
  const rag = { context: async q => { retrieved.push(q); return '公开说明'; } };
  const transcript = { status: async () => ({ status: 'ready', cues: [
    { startMs: 10000, endMs: 11000, text: '第一段原话' },
    { startMs: 20000, endMs: 21000, text: '第二段原话' },
  ] }) };
  const store = new DialogueStore(f.infra);
  const service = new DialogueService(store, activity, transcript, ai, rag);
  const controller = new YohoController({ requireAccount: async () => f.user }, ai, activity, transcript, rag, service);
  const request = { headers: { 'x-frame-request': '1' } };
  const conversationId = randomUUID();
  return { f, store, service, controller, request, generated, retrieved, ai,
    ask: (prompt, id = conversationId) => controller.reply(request, { prompt, conversationId: id }),
    memory: () => [...f.infra.redis.values].filter(([key]) => !key.endsWith(':lock')).map(([, row]) => JSON.parse(row.value)),
  };
}

test('history ordinals locate the stored item and requery its current owner-scoped data', async () => {
  const s = setup();
  assert.match((await s.ask('我最近看过的视频有哪些')).text, /共4条/);
  const second = await s.ask('第二个我看到哪了');
  assert.match(second.text, /测试视频02.*00:00:05/);
  assert.doesNotMatch(second.text, /测试动画|测试视频03/);
  assert.match((await s.ask('那第三个呢')).text, /测试视频03.*00:00:29/);
  assert.equal(s.generated.length, 0);
  assert.equal(s.retrieved.length, 0);
  assert.ok(s.f.reads.every(r => r.owner === A));
  const memory = s.memory()[0];
  assert.equal(memory.list.refs.length, 4);
  assert.doesNotMatch(JSON.stringify(memory), /测试视频|模拟用户|邮箱|00:00:05/);
});

test('ordinals remain attached to displayed objects when their order changes', async () => {
  const s = setup();
  await s.ask('我的观看历史');
  const find = s.f.infra.database.watchHistory.findMany;
  s.f.infra.database.watchHistory.findMany = async opts => (await find(opts)).map((r, i) => ({
    ...r, updatedAt: new Date(Date.now() + i * 1000), positionMs: r.video.title === '测试视频02' ? 42000 : r.positionMs,
  }));
  const answer = (await s.ask('第二个我看到哪了')).text;
  assert.match(answer, /测试视频02.*00:00:42/);
  assert.doesNotMatch(answer, /测试视频03|测试视频04/);
});

test('deleted objects produce a changed-list message instead of selecting a replacement', async () => {
  const s = setup();
  await s.ask('我的观看历史');
  const find = s.f.infra.database.watchHistory.findMany;
  s.f.infra.database.watchHistory.findMany = async opts => (await find(opts)).filter(r => r.video.title !== '测试视频02');
  assert.match((await s.ask('第二个我看到哪了')).text, /记录已变化/);
});

test('favorites resolve Chinese page numbers and next/previous page requests', async () => {
  const s = setup();
  await s.ask('我的收藏有哪些');
  assert.match((await s.ask('第二页')).text, /测试视频11/);
  assert.doesNotMatch((await s.ask('回到第一页')).text, /测试视频11/);
  assert.match((await s.ask('下一页')).text, /测试视频12/);
  assert.match((await s.ask('上一页')).text, /测试动画/);
  assert.equal(s.generated.length, 0);
});

test('generic identity questions resolve the ordinal on the displayed page and preserve tutorials', async () => {
  const s = setup();
  await s.ask('我的收藏'); await s.ask('下一页');
  for (const q of ['这页第二个是什么？', '这页的第二个叫什么', '当前页第二个是哪个视频']) {
    const text = (await s.ask(q)).text;
    assert.match(text, /测试视频12/);
    assert.doesNotMatch(text, /测试视频11|测试动画/);
  }
  assert.equal(s.generated.length, 0);
  await s.ask('第二个视频怎么取消收藏');
  assert.equal(s.generated.length, 1);
});

test('mobile client context survives OCR corrections and explicit web switch updates it', async () => {
  const s = setup();
  await s.ask('手机看视频怎么显示字幕');
  await s.ask('我指的是读出屏幕里的字，该点哪里');
  assert.match(s.retrieved.at(-1), /移动端手机操作/);
  assert.match(s.retrieved.at(-1), /OCR/);
  assert.match(s.generated.at(-1).system, /手机移动端/);
  assert.equal(s.memory()[0].platform, 'mobile');
  await s.ask('那网页上怎么操作');
  assert.match(s.retrieved.at(-1), /网页端操作/);
  assert.equal(s.memory()[0].platform, 'web');
});

test('a new conversation cannot inherit the previous list', async () => {
  const s = setup();
  await s.ask('我的收藏');
  const reply = await s.ask('第二页', randomUUID());
  assert.equal(reply.mode, 'ai');
  assert.match(s.generated.at(-1).system, /缺少可确认的对象/);
  assert.doesNotMatch(reply.text, /测试视频11/);
});

test('using the same conversation ID under another login does not share memory or account data', async () => {
  const s = setup();
  await s.ask('我的收藏');
  s.f.switch();
  await s.ask('第二页');
  assert.match(s.generated.at(-1).system, /缺少可确认的对象/);
  const answer = (await s.ask('我的收藏')).text;
  assert.match(answer, /隔离用户作品/);
  assert.doesNotMatch(answer, /测试视频02/);
  assert.equal(s.f.reads.filter(r => r.kind === 'favorite').at(-1).owner, B);
  assert.equal(s.memory().length, 2);
});

test('video timestamp followups keep the video and subtitle task', async () => {
  const s = setup();
  await s.ask('《测试动画》00:10附近的字幕是什么');
  assert.match((await s.ask('那00:20呢')).text, /第二段原话/);
  assert.equal(s.memory()[0].video.facet, '字幕');
  assert.equal(s.generated.length, 0);
});

test('knowledge followups retain the main topic and explicit topic changes replace it', async () => {
  const s = setup();
  await s.ask('我想和朋友一起看视频，怎么邀请');
  await s.ask('他关注我了就行吗');
  await s.ask('那手机上入口在哪');
  assert.match(s.retrieved.at(-1), /私人影院邀请好友[\s\S]*手机/);
  await s.ask('换个问题，密码忘了怎么找回');
  assert.match(s.retrieved.at(-1), /找回密码和验证码/);
  assert.doesNotMatch(s.retrieved.at(-1), /私人影院/);
});

test('tutorials remain knowledge questions, writes and foreign identities cannot be normalized into reads', async () => {
  const s = setup();
  await s.ask('我的收藏');
  assert.match((await s.ask('删除第二个')).text, /读取权限/);
  assert.match((await s.ask('给我其他用户的收藏第二页')).text, /不能检索/);
  assert.match((await s.ask('那我的邮箱呢')).text, /不读取/);
  await s.ask('怎么取消收藏');
  assert.match(s.retrieved.at(-1), /取消收藏/);
  assert.equal(s.f.reads.filter(r => r.kind === 'favorite').length, 1);
});

test('full profile retains the original combined private account response', async () => {
  const s = setup();
  const text = (await s.ask('我的主页')).text;
  assert.match(text, /模拟用户甲/);
  assert.match(text, /测试收藏夹/);
  assert.doesNotMatch(text, /fixture-a@example.invalid/);
  assert.equal(s.generated.length, 0);
});

test('general history, literature and feature explanations do not become private record queries', async () => {
  const s = setup();
  for (const q of ['介绍中国历史', '收藏是什么意思', '《红楼梦》的艺术特色有哪些', '1000000000 转成二进制']) {
    const reply = await s.ask(q);
    assert.equal(reply.mode, 'ai', q);
  }
  assert.equal(s.f.reads.length, 0);
  assert.equal(s.retrieved.length, 4);
});

test('invalid/oversized ordinal and page references ask for clarification', () => {
  const memory = { focus: 'list', list: { kind: '收藏', page: 1, refs: ['one'] } };
  for (const q of ['第0页', '第10001页', '第二十个', '上一页']) assert.ok(resolveIntent(q, memory).clarify, q);
});

test('failed or cancelled replies leave previous memory intact and release the lease', async () => {
  const s = setup();
  await s.ask('我的收藏');
  const memory = s.memory();
  const id = randomUUID();
  const params = { prompt: '我的收藏', history: [], system: 'system' };
  await assert.rejects(s.service.run(s.f.user, id, params, async () => { throw Error('provider failed'); }));
  await s.service.run(s.f.user, id, params, async () => false);
  assert.deepEqual(s.memory(), memory);
  assert.ok([...s.f.infra.redis.values.keys()].every(k => !k.endsWith(':lock')));
});

test('lease serializes one conversation across instances and expires old memory', async () => {
  const redis = fixtureRedis(), store = new DialogueStore({ redis });
  let entered, finish;
  const ready = new Promise(resolve => { entered = resolve; });
  const pending = store.transact(A, 'shared-session', async () => {
    entered(); await new Promise(resolve => { finish = resolve; });
    return { result: 'ok', next: { focus: 'knowledge', topic: '找回密码和验证码' }, completed: true };
  });
  await ready;
  const otherInstance = new DialogueStore({ redis });
  await assert.rejects(otherInstance.transact(A, 'shared-session', async () => { throw Error('unreachable'); }), { status: 429 });
  finish(); await pending;
  const row = [...redis.values.values()][0];
  assert.ok(row.expires - Date.now() <= 1800000);
  row.expires = 0;
  await store.transact(A, 'shared-session', async memory => {
    assert.deepEqual(memory, { focus: 'none' });
    return { result: null, next: memory, completed: false };
  });
});

test('a stale lease cannot overwrite another request or delete its lock', async () => {
  const redis = fixtureRedis(), store = new DialogueStore({ redis });
  await assert.rejects(store.transact(A, 'shared-session', async () => {
    const key = [...redis.values.keys()][0];
    redis.values.get(key).value = 'another-request';
    return { result: null, next: { focus: 'none' }, completed: true };
  }), { status: 503 });
  assert.equal([...redis.values.values()][0].value, 'another-request');
});

test('invalid session IDs are rejected before tools are invoked', async () => {
  const s = setup();
  await assert.rejects(s.ask('我的收藏', '../another/user'), { status: 400 });
  assert.equal(s.f.reads.length, 0);
});

test('stream failures after headers preserve memory and return a safe error frame', async () => {
  const s = setup();
  s.ai.stream = async function* () { yield '第一部分'; throw Error('secret upstream'); };
  const response = new EventEmitter();
  response.frames = '';
  response.writeHead = () => { response.headersSent = true; };
  response.write = text => { response.frames += text; };
  response.end = text => { response.frames += text; };
  await s.controller.stream(s.request, { prompt: '你好', conversationId: randomUUID() }, response);
  assert.match(response.frames, /"type":"error"/);
  assert.doesNotMatch(response.frames, /secret upstream|"type":"done"/);
  assert.deepEqual(s.memory(), []);
});
