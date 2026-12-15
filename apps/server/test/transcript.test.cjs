const assert = require('node:assert/strict');
const { test } = require('node:test');
const { execFileSync } = require('node:child_process');
const { mkdtemp, rm, readFile, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { Readable } = require('node:stream');
const { extractAudio, timeline, webVtt } = require('../dist/ai/timeline.js');
const { WhisperService } = require('../dist/ai/whisper.service.js');
const { TranscriptService } = require('../dist/video-transcript.js');

async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'soraplay-transcript-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('FFmpeg splits a real video at 600 seconds, Whisper SDK reads WAV and aligns cues', async t => {
  const dir = await workspace(t);
  execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', [
    '-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=size=32x32:rate=1',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=16000', '-t', '602',
    '-c:v', 'mpeg4', '-c:a', 'pcm_s16le', '-f', 'matroska', join(dir, 'source'),
  ], { windowsHide: true });
  const signal = AbortSignal.timeout(60000);
  const files = await extractAudio(dir, signal);
  assert.equal(files.length, 2);
  const wav = await readFile(files[0]);
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.length - wav.indexOf('data') - 8, 600 * 32000);
  const original = process.env;
  process.env = { ...original, WHISPER_PROVIDER: 'openai', WHISPER_API_KEY: 'fake' };
  t.after(() => { process.env = original; });
  let calls = 0;
  t.mock.method(global, 'fetch', async (url, { body }) => {
    assert.equal(String(url), 'https://api.openai.com/v1/audio/transcriptions');
    assert.equal(body.get('model'), 'whisper-1');
    assert.equal(body.get('response_format'), 'verbose_json');
    assert.equal(body.get('file').type, 'audio/wav');
    const text = '句子 ' + ++calls;
    return Response.json({ text, segments: [{
      id: 0, seek: 0, start: 0.25, end: 1.5, text, tokens: [], temperature: 0,
      avg_logprob: 0, compression_ratio: 1, no_speech_prob: 0,
    }] });
  });
  const recognize = await new WhisperService().configure();
  const cues = await timeline(files, recognize, signal);
  assert.deepEqual(cues, [
    { startMs: 250, endMs: 1500, text: '句子 1' },
    { startMs: 600250, endMs: 601500, text: '句子 2' },
  ]);
  assert.match(webVtt(cues), /00:10:00\.250 --> 00:10:01\.500/);
});

test('silent video reports a missing audio track', async t => {
  const dir = await workspace(t);
  execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', [
    '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=size=32x32', '-t', '1',
    '-an', '-c:v', 'mpeg4', '-f', 'matroska', join(dir, 'source'),
  ], { windowsHide: true });
  await assert.rejects(extractAudio(dir, AbortSignal.timeout(10000)), /音轨/);
});

test('invalid and overlapping cues are normalized and markup stays literal', async t => {
  const file = join(await workspace(t), 'sample.wav');
  await writeFile(file, 'test');
  const cues = await timeline([file], async () => [
    { startSecond: 1, endSecond: 3, text: 'A\n\n<B>&' },
    { startSecond: -1, endSecond: 2, text: '第一句' },
    { startSecond: 3, endSecond: 3, text: 'skip' },
  ], AbortSignal.timeout(1000));
  assert.equal(cues.length, 2);
  assert.equal(cues[1].startMs, 2000);
  assert.match(webVtt(cues), /A &lt;B&gt;&amp;/);
});

test('only uploader and admins can request jobs; ready transcripts reuse the current source', async () => {
  const cues = [{ startMs: 0, endMs: 1000, text: '已生成' }];
  const service = new TranscriptService({
    database: { video: { findFirst: async () => ({ uploaderId: 'owner', files: [{ id: 'source' }] }) } },
    storage: { statObject: async () => ({}), getObject: async (_, key) => {
      assert.equal(key, 'video/transcripts/source.json');
      return Readable.from([Buffer.from(JSON.stringify(cues))]);
    } },
  }, {});
  await assert.rejects(service.start('video', { id: 'other' }), { status: 403 });
  assert.deepEqual(await service.start('video', { id: 'owner' }), { status: 'ready' });
  assert.deepEqual(await service.start('video', { id: 'admin', role: 'admin' }), { status: 'ready' });
  assert.deepEqual(await service.status('video'), { status: 'ready', cues });
});

test('background job stores timeline by source and releases the lock', async t => {
  const dir = await workspace(t);
  const path = join(dir, 'clip.mkv');
  execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', [
    '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=duration=1', '-c:a', 'pcm_s16le', path,
  ], { windowsHide: true });
  const clip = await readFile(path);
  const objects = new Map();
  const leases = new Map();
  const released = Promise.withResolvers();
  const service = new TranscriptService({
    database: { video: { findFirst: async () => ({
      uploaderId: 'owner', files: [{ id: 'source', objectKey: 'video.mkv', bucket: 'original' }],
    }) } },
    mediaBucket: 'media',
    storage: {
      async statObject(_, key) {
        if (!objects.has(key)) throw Object.assign(new Error(), { code: 'NotFound' });
      },
      async getObject(bucket, key) {
        return Readable.from([bucket === 'original' ? clip : objects.get(key)]);
      },
      async putObject(_, key, payload) { objects.set(key, payload); },
    },
    redis: {
      mget: async () => [null, null],
      get: async key => leases.get(key) ?? null,
      set: async (key, value) => { leases.set(key, value); return 'OK'; },
      del: async key => leases.delete(key),
      eval: async () => { released.resolve(); return 1; },
    },
  }, { configure: async () => async () => [{ startSecond: 0, endSecond: 1, text: '你好' }] });
  assert.equal((await service.status('video')).status, 'idle');
  assert.equal((await service.start('video', { id: 'owner' })).status, 'processing');
  await released.promise;
  assert.ok(objects.has('video/transcripts/source.json'));
  assert.deepEqual((await service.status('video')).cues, [{ startMs: 0, endMs: 1000, text: '你好' }]);
});
