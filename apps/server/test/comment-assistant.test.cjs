const { test } = require('node:test');
const assert = require('node:assert/strict');
const { CommentAssistantService, questionFromComment } = require('../dist/comment-assistant.service.js');
const { CommentService } = require('../dist/comment.service.js');

test('mention handling supports mobile punctuation, duplicate mentions and ordinary comments', () => {
  assert.equal(questionFromComment('挺好看'), null);
  assert.equal(questionFromComment('yoho助手是什么？'), null);
  assert.equal(questionFromComment('@yoho助手 + 这是什么？'), '这是什么？');
  assert.equal(questionFromComment('＠YOHO助手：片名？'), '片名？');
  assert.equal(questionFromComment('@yoho助手 @yoho助手 讲讲背景'), '讲讲背景');
  assert.throws(() => questionFromComment('@yoho助手 ？'), { status: 400 });
});

test('a failed provider leaves the original comment and never posts an echo', async () => {
  const changes = [];
  const database = { comment: {
    findFirst: async () => ({ authorId: 'user', threadKey: 'spring-beyond', videoId: null }),
    updateMany: async ({ data }) => changes.push(data),
  } };
  const service = new CommentAssistantService({ database, redis: { eval: async () => 1 } },
    { generate: async () => { throw Error('test'); } }, {});
  await service.respond('question', '主题？');
  assert.deepEqual(changes, [{ assistantStatus: 'failed' }]);
});

test('Postgres: assistant answers the correct root and nested question once, then rolls back', {
  skip: !process.env.DATABASE_URL,
}, async () => {
  const { createDatabaseClient } = require('@platform/database');
  const db = createDatabaseClient(process.env.DATABASE_URL);
  const rollback = new Error('rollback-test');
  const old = process.env.AI_API_KEY;
  process.env.AI_API_KEY = 'test-only';
  try {
    await db.$transaction(async tx => {
      const user = await tx.user.findFirstOrThrow({ select: { id: true, displayName: true } });
      const database = { comment: tx.comment, video: tx.video, $transaction: fn => fn(tx) };
      const infra = { database, redis: { eval: async () => 1 } };
      const prompts = []; const histories = [];
      const assistant = new CommentAssistantService(infra, {
        generate: async ({ prompt, history }) => { histories.push(history); prompts.push(JSON.parse(prompt)); return '**yoho助手**的回答'; },
      }, { status: async () => ({ cues: [{ startMs: 2000, endMs: 4000, text: '字幕内容' }] }) });
      let task;
      const service = new CommentService(infra, { respond: (...args) => task = assistant.respond(...args) });
      const film = await tx.video.findFirst({ where: { status: 'PUBLISHED', deletedAt: null } });
      const thread = film?.id ?? 'spring-beyond';
      const ordinary = await service.create(thread, user, { body: '普通评论' });
      assert.equal(task, undefined);
      const root = await service.create(thread, user, { body: '@yoho助手 主题是什么？' });
      await task;
      assert.equal(prompts[0].question, '主题是什么？');
      if (film) assert.match(prompts[0].video.captions, /字幕内容/);
      assert.equal((await service.assistantStatus(thread, root.id, user.id)).status, 'answered');
      await assistant.respond(root.id, '重复任务');
      const page = await service.list(thread, { parentId: root.id }, user.id);
      assert.equal(page.total, 1);
      assert.equal(page.items[0].author.isAssistant, true);
      assert.equal(page.items[0].body, 'yoho助手的回答');
      assert.equal(page.items[0].assistantForId, root.id);
      const nested = await service.create(thread, user, { body: '＠yoho助手：地点是什么？', parentId: ordinary.id });
      await task;
      const replies = await service.list(thread, { parentId: ordinary.id }, user.id);
      const reply = replies.items.find(item => item.assistantForId === nested.id);
      assert.equal(reply.parentId, ordinary.id);
      assert.equal(reply.body, 'yoho助手的回答');
      assert.equal(reply.replyToName, user.displayName);
      assert.equal(nested.replyToName, null);
      const followUp = await service.create(thread, user, { body: '谢谢', parentId: reply.id });
      await task;
      assert.equal(followUp.assistantStatus, 'pending');
      assert.equal(prompts[2].question, '谢谢');
      assert.deepEqual(histories[2], [{ question: '地点是什么？', answer: reply.body }]);
      const again = await service.create(thread, user, { body: '同意', parentId: followUp.id });
      assert.equal(followUp.replyToName, 'yoho助手');
      assert.equal(followUp.replyToId, reply.id);
      assert.equal(again.replyToName, user.displayName);
      assert.equal(again.body, '同意');
      const updated = await service.list(thread, { parentId: ordinary.id }, user.id);
      assert.equal(updated.total, 5);
      assert.equal(again.assistantStatus, null);
      const next = updated.items.find(item => item.assistantForId === followUp.id);
      assert.equal(next.replyToId, followUp.id);
      await service.create(thread, user, { body: '@yoho助手 详细说说', parentId: next.id });
      await task;
      assert.equal(prompts[3].question, '详细说说');
      assert.deepEqual(histories[3], [...histories[2], { question: '谢谢', answer: next.body }]);
      await service.create(thread, user, { body: '举个例子', parentId: page.items[0].id });
      await task;
      assert.deepEqual(histories[4], [{ question: '主题是什么？', answer: page.items[0].body }]);
      assert.ok(updated.items.every(item => item.parentId === ordinary.id));
      await assert.rejects(service.create('open-spring', user, { body: '跨视频', parentId: reply.id }), { status: 404 });
      for (const reaction of ['like', 'dislike', null]) {
        const result = await service.react(thread, user, followUp.id, reaction);
        assert.equal(result.reaction, reaction);
        assert.equal(result.likeCount, Number(reaction === 'like'));
        assert.equal(result.dislikeCount, Number(reaction === 'dislike'));
      }
      assert.equal(prompts.length, 5);
      const sibling = await service.create(thread, user, { body: '另一条讨论', parentId: ordinary.id });
      const ids = [nested.id, reply.id, followUp.id, again.id, next.id, sibling.id];
      for (const [i, id] of ids.entries()) {
        await tx.comment.update({ where: { id }, data: { createdAt: new Date(1700000000000 + i * 1000) } });
      }
      const list = options => service.list(thread, { parentId: ordinary.id, ...options }, user.id);
      await service.react(thread, user, next.id, 'like');
      await service.react(thread, user, nested.id, 'dislike');
      const first = await list({ limit: '2' });
      assert.deepEqual(first.items.map(c => c.id), [next.id, nested.id]);
      assert.equal(first.items[1].hasConversation, true);
      assert.deepEqual((await list({ limit: '2', page: '2' })).items.map(c => c.id), [reply.id, followUp.id]);
      const chain = await list({ conversation: again.id, limit: '2' });
      assert.equal(chain.total, 7);
      assert.deepEqual(chain.items.slice(0, 5).map(c => c.id), ids.slice(0, 5));
      assert.ok(!chain.items.some(c => c.id === sibling.id));
      assert.deepEqual((await list({ conversation: nested.id })).items, chain.items);
      await assert.rejects(list({ conversation: page.items[0].id }), { status: 404 });
      await service.react(thread, user, ordinary.id, 'like');
      await tx.comment.update({ where: { id: root.id }, data: { createdAt: new Date(Date.now() + 86400000) } });
      assert.equal((await service.list(thread, { sort: 'time' }, user.id)).items[0].id, root.id);
      const ranked = await service.list(thread, { sort: 'likes', limit: '50' }, user.id);
      assert.ok(ranked.items.some(c => c.id === ordinary.id));
      assert.ok(ranked.items.every((c, i) => !i || c.likeCount <= ranked.items[i - 1].likeCount));
      await service.react(thread, user, root.id, 'like');
      const tied = await service.list(thread, { sort: 'likes', limit: '50' }, user.id);
      const tiedIds = tied.items.map(item => item.id);
      assert.ok(tiedIds.indexOf(ordinary.id) >= 0 && tiedIds.indexOf(root.id) > tiedIds.indexOf(ordinary.id));
      throw rollback;
    }, { timeout: 10000 }).then(() => assert.fail('test must roll back'), error => {
      if (error !== rollback) throw error;
    });
  } finally {
    if (old === undefined) delete process.env.AI_API_KEY;
    else process.env.AI_API_KEY = old;
    await db.$disconnect();
  }
});
