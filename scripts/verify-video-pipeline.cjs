// Media verification only. No simulated conversation or production business writes.
const fs = require('node:fs/promises');
const { existsSync } = require('node:fs');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { performance } = require('node:perf_hooks');
const { WhisperService } = require('../apps/server/dist/ai/whisper.service.js');
const { TranscriptService } = require('../apps/server/dist/video-transcript.js');
const { VideoSummaryService } = require('../apps/server/dist/video-summary.js');
const { AiService } = require('../apps/server/dist/ai/ai.service.js');
const { webVtt } = require('../apps/server/dist/ai/timeline.js');
const { mediaFixture } = require('../apps/server/test/helpers/media-fixture.cjs');

async function main() {
  if (existsSync('.env')) process.loadEnvFile('.env');
  process.env.WHISPER_PROVIDER = 'local';
  const whisper = new WhisperService();
  if (process.argv.includes('--check')) {
    const report = await whisper.readiness();
    console.log(JSON.stringify(report));
    if (report.status !== 'ready') process.exitCode = 1;
    return;
  }
  const url = 'https://raw.githubusercontent.com/ggml-org/whisper.cpp/v1.9.6/samples/jfk.wav';
  const expected = '59dfb9a4acb36fe2a2affc14bacbee2920ff435cb13cc314a08c13f66ba7860e';
  await fs.mkdir('.whisper', { recursive: true });
  const sample = '.whisper/jfk.wav';
  if (!existsSync(sample)) {
    const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw Error('Speech sample download failed');
    await fs.writeFile(sample, Buffer.from(await response.arrayBuffer()));
  }
  if (createHash('sha256').update(await fs.readFile(sample)).digest('hex') !== expected) throw Error('Speech sample checksum failed');
  const dir = await fs.mkdtemp(join(tmpdir(), 'yoho-media-check-'));
  const f = mediaFixture();
  if (process.argv.includes('--verbose')) {
    const start = f.jobs.start.bind(f.jobs);
    f.jobs.start = (key, scope, work, ...rest) => start(key, scope, async task => {
      try { await work(task); }
      catch (error) { console.error(error.stack); throw error; }
    }, ...rest);
  }
  try {
    const clip = join(dir, 'speech.mkv');
    execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i',
      'color=size=64x64:rate=1', '-i', sample, '-shortest', '-c:v', 'mpeg4', '-c:a', 'pcm_s16le', clip], { windowsHide: true, timeout: 30000 });
    f.objects.set('original/original.wav', await fs.readFile(clip));
    const transcript = new TranscriptService(f.infra, whisper, f.jobs);
    const began = performance.now();
    await transcript.start('video', { id: 'owner' });
    await f.jobs.settled();
    const ready = await transcript.status('video');
    if (ready.status !== 'ready' || !ready.cues?.some(c => /country/i.test(c.text)))
      throw Error('Actual local speech transcription failed: ' + JSON.stringify(ready));
    const transcriptionMs = Math.round(performance.now() - began);
    console.log('Local FFmpeg and Whisper passed:', ready.cues.length, 'timed segments');
    const model = new AiService();
    let calls = 0;
    const ai = { structured: (...args) => { calls++; return model.structured(...args); } };
    const summaries = new VideoSummaryService(f.infra, transcript, ai, f.jobs);
    const startSummary = performance.now();
    await summaries.start('video', { id: 'owner' }); await f.jobs.settled();
    const summary = await summaries.status('video');
    if (summary.status !== 'ready') throw Error('Actual structured summary failed');
    await fs.mkdir('reports', { recursive: true });
    const report = { at: new Date().toISOString(), source: url, sourceSha256: expected,
      transcriptionProvider: 'whisper.cpp local CPU', transcriptionMs, cues: ready.cues,
      summaryMs: Math.round(performance.now() - startSummary), modelCalls: calls,
      productionBusinessWrites: false, conversationsSimulated: false, summary: summary.summary };
    await fs.writeFile('reports/video-pipeline-check.json', JSON.stringify(report, null, 2));
    await fs.writeFile('reports/video-pipeline-captions.vtt', webVtt(ready.cues));
    await fs.writeFile('reports/video-pipeline-check.md', '# 视频解析与总结验证\n\n' +
      '使用官方公开语音样本，FFmpeg 合成测试视频，再实际运行本地 Whisper 和当前结构化输出模型。没有模拟用户对话，没有修改生产业务数据。\n\n' +
      '- 本地转写耗时 ' + transcriptionMs + ' ms，生成 ' + ready.cues.length + ' 条带时间戳字幕。\n' +
      '- 总结调用模型 ' + calls + ' 次，使用完整可用字幕。\n\n## 总体摘要\n\n' + summary.summary.overview +
      '\n\n## 章节\n\n' + summary.summary.chapters.map(c => '- ' + c.title + '：' + c.summary).join('\n') +
      '\n\n## 知识点\n\n' + summary.summary.knowledgePoints.map(p => '- ' + p.text).join('\n') + '\n');
    console.log(JSON.stringify({ transcriptionMs, summaryMs: report.summaryMs, modelCalls: calls,
      chapters: summary.summary.chapters.length, knowledgePoints: summary.summary.knowledgePoints.length }));
  } finally { await f.jobs.onModuleDestroy(); await fs.rm(dir, { recursive: true, force: true }); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
