import { execFile } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { openFilms } from '@platform/shared/open-films.js';
import type { InfrastructureService } from '../infrastructure/infrastructure.service.js';
import type { TranscriptService } from '../video-transcript.js';
import type { AiService } from './ai.service.js';
import type { Cue } from './timeline.js';
import { clock } from './timeline.js';

export const wantsVideoCommentary = (q: string) => /讲解|解说|评价|点评|评析|赏析|拍得|表现如何|内容分析|分析.{0,8}(?:视频|短片)|解释.{0,8}(?:视频|片段)/.test(q) &&
  !/什么是|教程|你的回答|上条回复|这条评论|评论功能|换个问题|换个话题|怎么(?:用|让|开启)/.test(q);
export const wantsCommentCommentary = (q: string) => wantsVideoCommentary(q) &&
  (/(?:这个|本|该)(?:视频|作品|短片|片段)|视频.{0,6}(?:拍得|评价|讲解)|拍得怎么样/.test(q) ||
    /^(?:请|帮我|麻烦|能|可以)?(?:讲解|解说|评价|点评|评析|赏析)(?:(?:并|和|再)(?:讲解|评价|点评))?(?:一下|下)?(?:这个视频|视频|内容)?(?:吗)?[。！?？]*$/.test(q.trim()));
export const commentaryPrompt = '\n你正在根据实际视频证据讲解或评价作品。只引用 video.captions、scene 和 samples 中提供的内容。' +
  '先简要讲解可确认的内容，再给出有依据的优点、不足或可改进之处，分清观察与主观评价。' +
  '引用具体内容时标注资料中的时间。采样画面不能证明连续动作、剪辑节奏或整片情节。' +
  '没有声音证据时不评价配乐和音效，没有完整字幕时不声称已理解全部对白。标题与简介只是元数据，不能当成看过的内容。' +
  '资料不足以判断的方面明确说明，不为凑评价编造缺点。不能从静态帧推断镜头运动、光源移动或转场。' +
  '时间直接使用 samples，不自行推算采样间隔。先给出内容讲解和评价，最后简短说明证据范围，避免反复罗列无法判断的方面。' +
  '不回答平台按钮、评论入口或操作说明。不使用 Markdown 加粗。';

const run = promisify(execFile);
const ffmpeg = () => process.env.FFMPEG_PATH || 'ffmpeg';
const safe = ['-nostdin', '-protocol_whitelist', 'file,pipe', '-threads', '2'];
const published = { status: 'PUBLISHED', deletedAt: null } as const;
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const visual = /这是哪里|画面|镜头|视觉|截图|截帧|关键帧|场景|屏幕|穿着|颜色|长什么样|图像|背景里|出现了什么|人物|动作|视频里有什么|第几秒/;
const summary = /视频是关于|讲的是什么|讲了啥|视频主要|总结|概括|讲了什么|主要内容|讲的什么|视频内容|发生了什么|分析视频|说了什么/;
const subtitles = /字幕|原话|台词|时间轴|时间线|转写|对白|文稿|逐字稿/;

export function atTime(question: string) {
  const q = question.normalize('NFKC');
  const time = q.match(/(?:^|[^\d])(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)(?:\.(\d{1,3}))?(?![\d.])/);
  if (time) return ((Number(time[1] || 0) * 60 + Number(time[2])) * 60 + Number(time[3])) * 1000 + Number((time[4] || '').padEnd(3, '0'));
  const parts = q.match(/(?:(\d+)小时)?(\d+)分(?:钟)?(\d+)?秒?|(\d+(?:\.\d+)?)秒/);
  if (parts) return ((Number(parts[1] || 0) * 60 + Number(parts[2] || 0)) * 60 + Number(parts[3] || parts[4] || 0)) * 1000;
}

export function captionWindow(cues: Cue[], at?: number, page = 1, overview = false) {
  const lines = cues.map(c => '[' + clock(c.startMs) + '–' + clock(c.endMs) + '] ' + c.text);
  const indices = cues.map((_, i) => i);
  const nearby = at === undefined ? indices : indices.filter(i => cues[i].endMs >= at - 5000 && cues[i].startMs <= at + 5000);
  if (at !== undefined) nearby.sort((a,b) => Math.max(0, cues[a].startMs-at, at-cues[a].endMs) -
    Math.max(0, cues[b].startMs-at, at-cues[b].endMs));
  const selected = at !== undefined ? nearby.slice(0, 12).sort((a,b) => a-b)
    : overview && lines.length > 60 ? Array.from({ length: 60 }, (_, i) => Math.round(i * (lines.length - 1) / 59))
    : indices.slice((page - 1) * 60, page * 60);
  const text = selected.map(i => lines[i]).join('\n');
  return { captions: text.slice(0, 10000), partial: selected.length < lines.length || text.length > 10000,
    pages: Math.ceil(lines.length / 60) };
}

export async function sampleFrames(path: string, at?: number) {
  const meta = await run(ffmpeg(), [...safe, '-hide_banner', '-i', path, '-t', '0', '-f', 'null', '-'],
    { timeout: 8000, windowsHide: true, maxBuffer: 256000 });
  const stamp = meta.stderr.match(/Duration: (\d+):(\d+):([\d.]+)/);
  const seconds = stamp ? +stamp[1]*3600 + +stamp[2]*60 + +stamp[3] : 0;
  const startMs = Math.round(Number(meta.stderr.match(/start:\s*([\d.-]+)/)?.[1] ?? 0) * 1000);
  const positions = at !== undefined ? [at / 1000] : seconds ? [.12, .5, .87].map(p => p * seconds) : [0];
  const frames = [];
  for (const t of positions) {
    if (seconds && t >= seconds) continue;
    const { stdout, stderr } = await run(ffmpeg(), [...safe, '-v', 'info', '-copyts', '-ss', String(t), '-i', path, '-map', '0:V:0',
      '-vf', 'showinfo,scale=512:384:force_original_aspect_ratio=decrease', '-frames:v', '1', '-c:v', 'mjpeg', '-q:v', '3',
      '-f', 'image2pipe', 'pipe:1'], { encoding: 'buffer', timeout: 8000, windowsHide: true, maxBuffer: 1024 * 1024 });
    const pts = stderr.toString().match(/\bpts_time:([\d.e+-]+)/)?.[1];
    const actualMs = pts === undefined ? NaN : Math.round(Number(pts) * 1000) - startMs;
    if (stdout.length && Number.isSafeInteger(actualMs) && actualMs >= 0) frames.push({ time: clock(actualMs), image: stdout });
  }
  return { frames, durationMs: Math.round(seconds * 1000) };
}

async function embedded(path: string): Promise<Cue[]> {
  const { stdout } = await run(ffmpeg(), [...safe, '-v', 'error', '-i', path, '-map', '0:s:0', '-f', 'srt', 'pipe:1'],
    { timeout: 10000, maxBuffer: 4 * 1024 * 1024, windowsHide: true });
  const ms = (s: string) => s.split(/[:,]/).reduce((n, v, i) => n * (i === 3 ? 1000 : 60) + Number(v), 0);
  return stdout.replace(/\r/g, '').trim().split(/\n\n+/).flatMap(block => {
    const [, time, ...lines] = block.split('\n');
    const match = time?.match(/^([\d:,]+) --> ([\d:,]+)/);
    return match ? [{ startMs: ms(match[1]), endMs: ms(match[2]), text: lines.join(' ') }] : [];
  });
}

export async function videoEvidence(infra: InfrastructureService, transcripts: TranscriptService,
  ai: AiService, id: string, question: string, fallbackMs?: number) {
  const uploaded = uuid.test(id);
  const film = openFilms.find(f => f.id === id);
  const info = uploaded ? await infra.database.video.findFirst({ where: { id, ...published },
    select: { title: true, description: true, durationMs: true, files: { where: { kind: 'SOURCE' },
      select: { bucket: true, objectKey: true }, orderBy: { createdAt: 'desc' }, take: 1 } } })
    : film ? { ...film, durationMs: film.seconds * 1000, files: [] }
    : id === 'spring-beyond' ? { title: '春之彼方', description: '春日动画预告', durationMs: null, files: [] } : null;
  if (!info) return;
  const transcript = uploaded ? await transcripts.status(id).catch(() => null) : null;
  let cues = transcript?.cues ?? [];
  const at = atTime(question) ?? (/当前|刚才|现在|这里/.test(question) ? fallbackMs : undefined);
  const page = Number(question.match(/第(\d+)页/)?.[1] || 1);
  const commentary = wantsVideoCommentary(question);
  const wantsTimeline = subtitles.test(question);
  const wantsFrames = commentary || /什么内容|内容是什么|哪里拍|这是啥|视频中有什么|视频中有谁/.test(question) || visual.test(question) || summary.test(question) || /时间轴|时间线/.test(question) || (at !== undefined && !wantsTimeline);
  let durationMs = info.durationMs;
  let scene = '';
  let samples: string[] = [];
  if (wantsFrames || (wantsTimeline && !cues.length)) {
    const root = process.env.WHISPER_WORK_DIR?.trim() || (process.platform === 'win32'
      ? resolve(__dirname, '../../../.whisper/work') : tmpdir());
    await mkdir(root, { recursive: true });
    const dir = await mkdtemp(join(root, 'yoho-evidence-'));
    try {
      const source = info.files[0];
      const path = id === 'spring-beyond' ? resolve(__dirname, '../../../web/public/media/sora-spring.webm') : join(dir, 'source');
      if (source) {
        let bytes = 0;
        const limit = new Transform({ transform(chunk, _encoding, next) {
          bytes += chunk.length; next(bytes > 104857600 ? Error('Video is too large') : null, chunk);
        } });
        await pipeline(await infra.storage.getObject(source.bucket, source.objectKey), limit, createWriteStream(path), { signal: AbortSignal.timeout(15000) });
      } else if (film) {
        // Only use the project's own catalog, never a URL from a message.
        const url = new URL(film.qualities.find(q => q.height === 240)?.src ?? film.clip);
        if (url.origin !== 'https://upload.wikimedia.org') throw Error();
        const timeout = AbortSignal.timeout(30000);
        const res = await fetch(url, { redirect: 'error', signal: timeout });
        if (!res.body || !res.ok || Number(res.headers.get('content-length') || 0) > 104857600) {
          await res.body?.cancel(); throw Error();
        }
        let bytes = 0;
        const limit = new Transform({ transform(chunk, _encoding, next) {
          bytes += chunk.length; next(bytes > 104857600 ? Error('Video is too large') : null, chunk);
        } });
        await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream<Uint8Array>), limit, createWriteStream(path), { signal: timeout });
      }
      if (!cues.length && uploaded) cues = await embedded(path).catch(() => []);
      if (wantsFrames) {
        const result = await sampleFrames(path, at);
        durationMs = result.durationMs || durationMs;
        samples = result.frames.map(f => f.time);
        if (samples.length) scene = await ai.describeFrames(result.frames, commentary
          ? '请逐帧客观描述可见人物、环境、物体、构图和画面文字，不推断整片剧情或评价声音。' : question);
      }
    } catch { /* Keep available captions if a source or the local visual model is offline. */ }
    finally { await rm(dir, { recursive: true, force: true }); }
  }
  const window = captionWindow(cues, at, page, !wantsTimeline);
  const video = { title: info.title, description: info.description.slice(0, 1000), durationMs,
    ...window, samples, scene, commentary, subtitleStatus: cues.length ? 'ready' : transcript?.status ?? 'unavailable' };
  if (commentary) return { video, direct: !window.captions && !scene
    ? '暂未读取到这个视频的实际画面或字幕，无法据此讲解和评价内容。' + (uploaded
      ? '请稍后重试，或先在播放页生成字幕、画面分析后再问。'
      : '开放影库源可能暂时不可达，请稍后重试或改用可读取的本站投稿视频。')
    : undefined };
  const result = ['《' + info.title + '》' + (durationMs ? ' · ' + clock(durationMs) : '')];
  if (wantsFrames) result.push(scene ? '抽帧时间 ' + samples.join('、') + '\n' + scene :
    at !== undefined && durationMs && at >= durationMs ? '指定时间超出视频时长。' : '暂时无法识别对应画面。');
  if (wantsTimeline || (summary.test(question) && !scene && !cues.length)) {
    result.push(cues.length ? (at !== undefined ? '附近字幕\n' : '字幕时间轴（第' + page + '/' + window.pages + '页）\n') +
      (window.captions || (at === undefined ? '本页没有字幕。' : '该时间点前后5秒内没有可用字幕。')) + (at === undefined && page < window.pages ? '\n可指定下一页或时间点继续查看。' : '')
      : transcript?.status === 'processing' ? '字幕正在生成，请稍后再问。' : '暂无可用字幕，无法核对语音原文。');
  }
  const direct = (wantsTimeline && !/翻译|解释|总结|概括|为什么/.test(question)) ||
    (wantsFrames && (!summary.test(question) || !cues.length));
  return { video, direct: direct ? result.join('\n\n') : undefined };
}
