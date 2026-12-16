const fs = require('node:fs');
const assert = require('node:assert/strict');
process.loadEnvFile('.env');
const { AiService } = require('../apps/server/dist/ai/ai.service.js');
const { videoEvidence, commentaryPrompt } = require('../apps/server/dist/ai/video-evidence.js');
const { yohoPrompt } = require('../apps/server/dist/ai/yoho-text.js');
async function main() {
  const ai = new AiService();
  const evidence = await videoEvidence({}, {}, ai, 'open-spring', '讲解并评价一下这个视频');
  assert.ok(evidence.video.scene.length > 0 && evidence.video.samples.length >= 2, 'Actual Spring frames could not be read');
  assert.equal(evidence.direct, undefined);
  console.log('Actual Spring frame analysis ready', evidence.video.samples);
  const answer = await ai.generate({ prompt: JSON.stringify({ question: '依据视频内容讲解并评价一下，给出观察依据和时间。', video: evidence.video }),
    system: yohoPrompt('comment', '本轮只分析视频证据。') + commentaryPrompt, operation: 'video-commentary-check', maxOutputTokens: 1600 });
  assert.ok(evidence.video.samples.some(time => answer.includes(time)), 'Answer did not cite any provided frame time');
  const report = { at: new Date().toISOString(), source: 'Configured open-spring / Spring (Blender Foundation)',
    productionBusinessWrites: false, evidence: evidence.video, answer };
  fs.writeFileSync('reports/video-commentary-live.json', JSON.stringify(report, null, 2));
  fs.writeFileSync('reports/video-commentary-live.md', '# 实际视频讲解和评价验证\n\n依据项目配置的 Spring 视频源，下载分析用低码率版本，实际抽帧并调用本地视觉模型，再由当前配置的文本模型生成评价。没有写入生产评论。只分析采样画面，不能作为完整视频视听验收。\n\n' +
    '采样时间为 ' + evidence.video.samples.join('、') + '。\n\n## 实际画面观察\n\n' + evidence.video.scene + '\n\n## 模型讲解与评价\n\n' + answer + '\n');
  console.log('Video commentary passed, report saved');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
