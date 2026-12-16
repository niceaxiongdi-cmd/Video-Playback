import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import type { Account } from '@platform/shared';
import { openFilms } from '@platform/shared/open-films.js';
import { InfrastructureService } from '../infrastructure/infrastructure.service.js';
import type { TranscriptService } from '../video-transcript.js';
import type { AiService } from './ai.service.js';
import { clock } from './timeline.js';
import { videoEvidence, wantsVideoCommentary } from './video-evidence.js';
import { accountReply } from './account-reply.js';
import { VideoSummaryService, wantsFullSummary } from '../video-summary.js';
import { VideoVisualService, wantsVisual } from '../video-visual.js';
import { discoverVideos, type DiscoveryState } from './video-discovery.js';

const catalog = new Map<string, string>(openFilms.map(f => [f.id, f.title]));
catalog.set('spring-beyond', '春之彼方');
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const published = { status: 'PUBLISHED', deletedAt: null } as const;
const status = { DRAFT: '草稿', PROCESSING: '处理中', READY: '待审核', PUBLISHED: '已发布', FAILED: '处理失败', REJECTED: '已退回' };
const date = (t: Date) => t.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
const redact = (s: string) => s.replace(/[\w.+-]+@[\w.-]+\.\w+|(?:\+?86[- ]?)?1[3-9]\d{9}|(?:密码|验证码|密钥|password|token)\s*[:：=]?\s*\S+/gi, '[已隐藏]');

export type ListReference = { kind: string; page: number; refs: string[] };
type Selection = { ref?: string; onList?: (list: ListReference) => void };


@Injectable()
export class ActivityService {
  constructor(private readonly infra: InfrastructureService, @Optional() private readonly summaries?: VideoSummaryService,
    @Optional() private readonly visual?: VideoVisualService) {}
  private get db() { return this.infra.database; }
  discover(query: DiscoveryState, ref?: string) { return discoverVideos(this.db, query, ref); }

  async record(userId: string, id: string, positionMs: unknown, viewedAt?: unknown) {
    if (viewedAt !== undefined && (typeof viewedAt !== 'number' || !Number.isSafeInteger(viewedAt) ||
        viewedAt < 1 || viewedAt > Date.now() + 60000)) throw new BadRequestException('观看时间无效。');
    const updatedAt = new Date(typeof viewedAt === 'number' ? viewedAt : Date.now());
    if (positionMs !== null && (typeof positionMs !== 'number' || !Number.isInteger(positionMs) || positionMs < 0 || positionMs > 2147483647))
      throw new BadRequestException('播放进度无效。');
    if (catalog.has(id)) {
      const key = 'yoho:catalog:history:' + userId;
      if (positionMs === null) await this.infra.redis.hdel(key, id);
      else if (viewedAt !== undefined) await this.infra.redis.hsetnx(key, id, JSON.stringify({ positionMs, updatedAt: updatedAt.getTime() }));
      else await this.infra.redis.hset(key, id, JSON.stringify({ positionMs, updatedAt: updatedAt.getTime() }));
      return;
    }
    if (!uuid.test(id)) throw new NotFoundException();
    const data = { userId, videoId: id };
    if (positionMs === null) { await this.db.watchHistory.deleteMany({ where: data }); return; }
    if (!await this.db.video.findFirst({ where: { id, ...published }, select: { id: true } })) throw new NotFoundException();
    await this.db.watchHistory.upsert({ where: { userId_videoId: data }, create: { ...data, positionMs, updatedAt }, update: viewedAt === undefined ? { positionMs, updatedAt } : {} });
  }

  async recent(userId: string, take: number) {
    const [rows, local] = await Promise.all([
      this.db.watchHistory.findMany({ where: { userId, video: published }, orderBy: [{ updatedAt: 'desc' }, { videoId: 'asc' }], take,
        select: { videoId: true, updatedAt: true, positionMs: true, video: { select: { title: true } } } }),
      this.infra.redis.hgetall('yoho:catalog:history:' + userId),
    ]);
    for (const [videoId, value] of Object.entries(local)) {
      const title = catalog.get(videoId);
      if (!title) continue;
      const { updatedAt, positionMs } = JSON.parse(value);
      rows.push({ videoId, video: { title }, updatedAt: new Date(updatedAt), positionMs });
    }
    return rows.sort((a,b) => b.updatedAt.getTime() - a.updatedAt.getTime()).slice(0, take);
  }

  private async titles(keys: string[]) {
    const videos = await this.db.video.findMany({ where: { id: { in: keys.filter(k => uuid.test(k)) }, ...published },
      select: { id: true, title: true } });
    const map = new Map(catalog);
    for (const v of videos) map.set(v.id, v.title);
    return (key: string) => map.get(key) ?? '已不可用的视频';
  }

  async video(prompt: string, me: Account, transcripts: TranscriptService, ai: AiService) {
    if (/别人|其他用户|他人|他的观看|她的观看/.test(prompt)) return;
    const linked = prompt.match(/\/watch\/([a-z0-9-]+)/i)?.[1];
    const name = prompt.match(/《([^》]{1,160})》/)?.[1];
    if (!linked && !name && !/这[个部条段]视频|最近看|刚才看|上次看|刚看|当前视频|正在看|刚刚看/.test(prompt)) return;
      if (!linked && !wantsVideoCommentary(prompt) && !/OCR|文字识别|读图|屏幕|图中|画中|画面|镜头|字幕|转写|提取语音|台词|时间轴|时间线|视觉|关键帧|总结|概括|分层摘要|章节|知识点|视频内容|讲了什么|发生了什么|说了什么|第\d+秒|\d+:\d+/i.test(prompt)) return;
    let id = linked;
    let position: number | undefined;
    if (!id && name) {
      id = [...catalog].find(([, title]) => title === name)?.[0];
      if (!id) {
        const matches = await this.db.video.findMany({ where: { title: name, ...published }, select: { id: true }, take: 2 });
        if (matches.length === 1) id = matches[0].id;
      }
    } else if (!id) {
      const [last] = await this.recent(me.id, 1);
      id = last?.videoId;
      position = last?.positionMs;
    }
      if (id && this.visual && wantsVisual(prompt) && !wantsVideoCommentary(prompt)) {
      const direct = await this.visual.assistant(id, me, prompt, position);
      if (direct) return { videoId: id, video: undefined, direct };
    }
      if (id && this.summaries && wantsFullSummary(prompt) && !wantsVideoCommentary(prompt)) return { videoId: id, video: undefined,
      direct: await this.summaries.assistant(id, me, prompt) };
    const evidence = id ? await videoEvidence(this.infra, transcripts, ai, id, prompt, position) : undefined;
    if (id && evidence && /生成字幕|转写字幕|提取语音/.test(prompt) && uuid.test(id) &&
        evidence.video.subtitleStatus !== 'ready' && evidence.video.subtitleStatus !== 'processing') {
      if ((process.env.WHISPER_PROVIDER || 'local') !== 'local')
        return { ...evidence, videoId: id, direct: '请由上传者在播放页确认后启动云端语音转写。' };
      try {
        const state = await transcripts.start(id, me);
        return { ...evidence, videoId: id, direct: state.status === 'ready' ? '字幕已就绪，请重新查询。' : '正在生成字幕，请稍后再查询时间轴。' };
      } catch {
        return { ...evidence, videoId: id, direct: '未能启动转写。请确认本人是投稿人、原片可读取且本地 Whisper 已就绪。' };
      }
    }
    return evidence ? { ...evidence, videoId: id } : { direct: '未能确定可访问的已发布视频，请粘贴本站播放页链接并附上问题。', video: undefined };
  }

  async answer(prompt: string, me: Account, selection: Selection = {}) {
    const q = prompt.normalize('NFKC').replace(/\s/g, '');
    const all = /我的(?:全部|所有|个人主页|主页|个人数据|账号数据)|我的账号信息|本人全部/.test(q) && !/我的(?:全部|所有)(?:评论|投稿|收藏|观看|点赞)/.test(q);
    const kinds = [
      /历史记录|观看历史|观看记录|播放历史|播放记录|浏览记录|看过|看了什么|看了哪些|最近看|看到哪|上次看|看过哪些|播放进度/,
      /收藏/, /投稿|我上传|我发布|我的作品|我的视频|草稿/, /我的评论|评论记录|我在.+评论|我的历史评论|我.*(?:发过的评论|评论过|评论了|的评论|的回复)|^评论内容|^评论$/, /点赞|我赞过|点过赞/,
    ];
    if (!all && !kinds.some(p => p.test(q))) return;
    if (/如何|怎么|教程/.test(q) && !all) return;
    if (/手机|邮箱|密码|验证码|令牌|密钥/.test(q)) return '助手不读取敏感账号字段。请在账号设置中管理这些信息。';
    if (/其他人|别人|他人|他的|她的|其他用户|用户.+的|@|uid\s*[:：]?\d|(?:^|\D)\d{9,}/i.test(q) ||
        !/我|自己|本人|当前|最近|上次|^查看(观看历史|收藏|投稿|评论|点赞)|^(观看历史|观看记录|收藏夹?|投稿|评论|点赞)(第\d+页)?$/.test(q))
      return '仅能读取当前登录账号的记录，不能检索其他用户。';
    if (/删除|清空|修改|取消收藏/.test(q)) return '助手只有读取权限，请在相应页面操作。';
    const userId = me.id;
    const page = Math.min(10000, Math.max(1, Number(q.match(/第(\d+)页/)?.[1] ?? 1)));
    const size = all ? 3 : 10;
    const skip = (page - 1) * size;
    const sections: string[] = [];
    if (all) sections.push(accountReply('我的账号信息', me)!, '头像' + (me.avatarUrl ? '已设置' : '未设置') +
      '，关注列表' + (me.showFollowing ? '公开' : '隐藏') + '，粉丝列表' + (me.showFollowers ? '公开' : '隐藏'));
    const add = (label: string, rows: string[], total: number, refs: string[]) => {
      if (selection.ref !== undefined) {
        const index = refs.indexOf(selection.ref);
        sections.push(index < 0 ? '该记录已变化，请重新查看列表。' : rows[index]);
        return;
      }
      if (!all) selection.onList?.({ kind: label, page, refs });
      const next = all && total > size ? '\n查看完整列表可发送“我的' + label + '”。' : total > skip + size ? '\n继续查看可发送“我的' + label + '第' + (page + 1) + '页”。' : '';
      sections.push(label + '（共' + total + '条）\n' + (rows.join('\n') || (skip ? '本页没有记录。' : '暂无记录。')) + next);
    };
    const paging = { skip, take: size };
    if (all || kinds[0].test(q)) {
      const rows = await this.recent(userId, skip + size);
      const total = await this.db.watchHistory.count({ where: { userId, video: published } }) +
        await this.infra.redis.hlen('yoho:catalog:history:' + userId);
      add('观看历史', rows.slice(skip).map(r => date(r.updatedAt) + ' 《' + r.video.title + '》 ' + clock(r.positionMs)), total, rows.slice(skip).map(r => r.videoId));
    }
    if (all || kinds[1].test(q)) {
      const where = { folder: { userId } };
      const rows = await this.db.favoriteFolderItem.findMany({ where, ...paging, orderBy: [{ createdAt: 'desc' }, { videoKey: 'asc' }, { folderId: 'asc' }],
        select: { videoKey: true, folderId: true, folder: { select: { name: true } } } });
      const title = await this.titles(rows.map(r => r.videoKey));
      add('收藏', rows.map(r => r.folder.name + ' · 《' + title(r.videoKey) + '》'), await this.db.favoriteFolderItem.count({ where }), rows.map(r => r.folderId + '|' + r.videoKey));
      if (/收藏夹/.test(q)) {
        const folders = await this.db.favoriteFolder.findMany({ where: { userId }, ...paging, orderBy: { name: 'asc' }, select: { id: true, name: true, _count: { select: { items: true } } } });
        add('收藏夹', folders.map(f => f.name + '（' + f._count.items + '）'), await this.db.favoriteFolder.count({ where: { userId } }), folders.map(f => f.id));
      }
    }
    if (all || kinds[2].test(q)) {
      const where = { uploaderId: userId, deletedAt: null, ...(/草稿/.test(q) ? { status: 'DRAFT' as const } : {}) };
      const rows = await this.db.video.findMany({ where, ...paging, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        select: { id: true, title: true, status: true, clickCount: true, updatedAt: true, description: true } });
      add(/草稿/.test(q) ? '草稿' : '投稿', rows.map(r => '《' + r.title + '》' + status[r.status] + ' · ' + r.clickCount + '次播放 · ' + date(r.updatedAt) +
        (all || !r.description ? '' : '\n' + r.description.slice(0, 200))), await this.db.video.count({ where }), rows.map(r => r.id));
    }
    if (all || kinds[3].test(q)) {
      const where = { authorId: userId, deletedAt: null, OR: [{ parentId: null }, { parent: { deletedAt: null } }] };
      const rows = await this.db.comment.findMany({ where, ...paging, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        select: { id: true, threadKey: true, body: true, createdAt: true } });
      const title = await this.titles(rows.map(r => r.threadKey));
      add('评论', rows.map(r => date(r.createdAt) + ' 《' + title(r.threadKey) + '》\n' + r.body), await this.db.comment.count({ where }), rows.map(r => r.id));
    }
    if (all || kinds[4].test(q)) {
      const where = { userId, video: published };
      const rows = await this.db.like.findMany({ where, ...paging, orderBy: [{ createdAt: 'desc' }, { videoId: 'asc' }],
        select: { videoId: true, video: { select: { title: true } }, createdAt: true } });
      add('点赞', rows.map(r => date(r.createdAt) + ' 《' + r.video.title + '》'), await this.db.like.count({ where }), rows.map(r => r.videoId));
    }
    return redact(sections.join('\n\n'));
  }
}
