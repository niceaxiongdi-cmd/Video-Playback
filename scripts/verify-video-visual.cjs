const fs = require('node:fs/promises');
const { existsSync } = require('node:fs');
const { performance } = require('node:perf_hooks');
const { buffer } = require('node:stream/consumers');
const { AiService, visionIdentity } = require('../apps/server/dist/ai/ai.service.js');
const { VideoVisualService } = require('../apps/server/dist/video-visual.js');
const { visualFixture } = require('../apps/server/test/helpers/visual-fixture.cjs');

async function main() {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const ai = new AiService();
  const health = await ai.visionReadiness();
  if (process.argv.includes('--check')) {
    console.log(JSON.stringify(health));
    if (health.status !== 'ready') process.exitCode = 1;
    return;
  }
  if (health.status !== 'ready') throw Error('Local vision model is not ready');
  const chinese = process.platform === 'win32';
  const f = await visualFixture({ chinese });
  const service = new VideoVisualService(f.infra, ai, f.jobs);
  try {
    const began = performance.now();
    await service.start('video', { id: 'media-check' });
    await f.jobs.settled();
    const state = await service.status('video');
    if (state.status !== 'ready') throw Error('Actual frame analysis failed: ' + JSON.stringify(state));
    const ocr = state.analysis.frames.flatMap(f => f.ocr.map(line => line.text)).join(' ').replace(/\s/g, '');
    if (!ocr.includes('42') || !ocr.includes('84') || (chinese && !ocr.includes('视频测试'))) throw Error('Actual OCR missed the controlled test labels');
    const analysisMs = Math.round(performance.now() - began);
    console.log('Real keyframe extraction and OCR passed', state.analysis.frames.length, 'frames');
    const queried = performance.now();
    const answer = await service.ask('video', '画面背景是什么颜色，画面上能读到哪些文字？', { id: 'media-check' }, 1750);
    if (!answer.answer.includes('蓝') || answer.references[0]?.timeMs !== 2000) throw Error('Actual visual answer or timestamp did not match the test video');
    await fs.mkdir('reports', { recursive: true });
    for (const frame of state.analysis.frames) await fs.writeFile('reports/video-visual-' + frame.id + '.jpg',
      await buffer(await service.image('video', frame.id, state.analysis.analysisId)));
    const report = { at: new Date().toISOString(), model: visionIdentity().model,
      source: 'FFmpeg generated red/blue test video with known visible labels', chineseOcrTested: chinese,
      conversationsSimulated: false, productionBusinessWrites: false, analysisMs, answerMs: Math.round(performance.now() - queried),
      analysis: state.analysis, visualQuestion: { requestedMs: 1750, ...answer } };
    await fs.writeFile('reports/video-visual-check.json', JSON.stringify(report, null, 2));
    await fs.writeFile('reports/video-visual-check.md', '# 第八阶段媒体验证\n\n' +
      '使用 FFmpeg 生成带已知文字的红蓝测试视频，实际执行抽帧、本地视觉模型 OCR 和单次画面问答。没有模拟多轮对话，没有修改生产业务数据。\n\n' +
      '- 关键帧与 OCR 耗时 ' + analysisMs + ' ms，保存 ' + state.analysis.frames.length + ' 张去重后的帧。\n' +
      '- 中文 OCR 验证：' + (chinese ? '通过' : '当前平台未验证') + '。\n' +
      '- 请求 1750 ms，实际解码帧和引用时间均为 2000 ms。\n\n## 画面文字\n\n' +
      state.analysis.frames.map(f => '- ' + f.timeMs + ' ms：' + f.ocr.map(line => line.text).join(' ')).join('\n') +
      '\n\n## 视觉回答\n\n' + answer.answer + '\n\n依据帧时间：' + answer.references.map(r => r.timeMs + ' ms').join('、') + '\n');
    console.log(JSON.stringify({ frames: state.analysis.frames.length, analysisMs, answerMs: report.answerMs, chineseOcrTested: chinese, actualTimeMs: answer.references[0].timeMs }));
  } finally { await f.jobs.onModuleDestroy(); await f.clean(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
