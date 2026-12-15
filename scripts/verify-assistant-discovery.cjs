const fs = require('node:fs');
const assert = require('node:assert/strict');
process.loadEnvFile('.env');
const { createDatabaseClient } = require('@platform/database');
const { ActivityService } = require('../apps/server/dist/ai/activity.service.js');
const { DialogueService } = require('../apps/server/dist/ai/dialogue.service.js');
const { DialogueStore } = require('../apps/server/dist/ai/dialogue-store.js');
const { YohoController } = require('../apps/server/dist/ai/yoho.controller.js');
const db = createDatabaseClient(process.env.DATABASE_URL);
async function main() {
  // Read-only published catalog. Session state is an isolated in-memory test store.
  const activity = new ActivityService({ database: db });
  const no = () => assert.fail('Recommendation incorrectly fell through to model or RAG');
  const ai = { generate: no };
  const graph = new DialogueService(new DialogueStore({ redis: require('./agent-fixture-redis.cjs')() }), activity, {}, ai, { retrieve: no });
  const controller = new YohoController({ requireAccount: async () => ({ id: 'public-discovery-check', role: 'user' }) }, ai, activity, {}, undefined, graph);
  const replies = [];
  for (const question of ['能给我推荐一下动画类的视频吗', '第二个是什么', '推荐一些科技视频']) {
    const reply = await controller.reply({ headers: { 'x-frame-request': '1' } }, { prompt: question, conversationId: 'public-discovery-verification' });
    assert.match(reply.text, /\/watch\//);
    assert.doesNotMatch(reply.text, /没有.*片库|无法核实|千与千寻/);
    replies.push({ question, answer: reply.text });
  }
  const responses = [];
  for (const path of ['/watch/spring-beyond', '/media/sora-spring.webm']) {
    const res = await fetch('http://127.0.0.1:3000' + path, { headers: { Range: 'bytes=0-0' }, signal: AbortSignal.timeout(30000) });
    responses.push({ path, status: res.status }); await res.body?.cancel();
    assert.ok(res.ok, 'Local demo link or video source is unavailable');
  }
  const report = { at: new Date().toISOString(), usesProductionModel: false, scope: 'Published metadata only, no private account reads or production writes', replies, responses };
  fs.writeFileSync('reports/assistant-discovery-live.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ turns: replies.length, responses }));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => db.$disconnect());
