import { z } from 'zod';
import { discoveryQuery, discoveryState } from './video-discovery.js';
import { wantsVideoCommentary } from './video-evidence.js';

const kinds = ['观看历史', '收藏', '收藏夹', '投稿', '草稿', '评论', '点赞'] as const;
const topics = ['一起看和私人影院邀请好友', '找回密码和验证码', '播放器画质和清晰度',
  '收藏和收藏夹操作', '上传投稿和审核', '评论回复和提及', '个人资料和账号设置', '关注和好友关系',
  '视频字幕、关键帧和OCR操作', 'AI调用用量和费用'] as const;
export const dialogueMemory = z.object({
  focus: z.enum(['list', 'video', 'knowledge', 'none', 'catalog']),
  catalog: discoveryState.optional(),
  topic: z.enum(topics).optional(),
  platform: z.enum(['mobile', 'web']).optional(),
  list: z.object({ kind: z.enum(kinds), page: z.number().int().min(1).max(10000),
    refs: z.array(z.string().min(1).max(256)).max(10) }).optional(),
  video: z.object({ id: z.string().regex(/^[a-zA-Z0-9-]{1,100}$/),
    facet: z.enum(['字幕', '画面', '总结', 'OCR', '讲解', '评价']) }).optional(),
});
export type DialogueMemory = z.infer<typeof dialogueMemory>;
export type Intent = { prompt: string; next: DialogueMemory; ref?: string; clarify?: string };
export const instructionQuestion = (q: string) => /如何|怎么|教程|什么意思|是什么|功能|规则|原理|为什么|为啥/.test(q);

function number(text: string) {
  if (/^\d+$/.test(text)) return Number(text);
  const digits = '零一二三四五六七八九';
  const parts = text.replaceAll('两', '二').split('十');
  if (parts.length === 2) return (parts[0] ? digits.indexOf(parts[0]) : 1) * 10 + (parts[1] ? digits.indexOf(parts[1]) : 0);
  return digits.indexOf(text);
}
function topic(q: string, previous?: DialogueMemory['topic']): DialogueMemory['topic'] {
  if (/字幕|OCR|画面文字|关键帧|屏幕.*字|读出.*字|文字识别/i.test(q)) return topics[8];
  if (/用量|tokens|AI.*(?:调用|费用)|花了多少钱/i.test(q)) return topics[9];
  if (/影院|一起看|邀请.*朋友|朋友.*看视频/.test(q)) return topics[0];
  if (/密码|验证码|邮箱.*找回/.test(q)) return topics[1];
  if (/清晰度|画质|分辨率/.test(q)) return topics[2];
  if (/收藏/.test(q)) return topics[3];
  if (/上传|投稿|审核/.test(q)) return topics[4];
  if (/评论|回复|@/.test(q)) return topics[5];
  if (/关注|好友/.test(q)) return previous === topics[0] ? previous : topics[7];
  if (/资料|账号设置|头像|签名/.test(q)) return topics[6];
}

// Resolve only bounded references. The original message still passes through
// the account guards before this rewritten message can reach a business tool.
export function resolveIntent(prompt: string, memory: DialogueMemory): Intent {
  const q = prompt.normalize('NFKC').replace(/\s/g, '');
  const next: DialogueMemory = { focus: 'none' };
  const ordinalLookup = /^(?:(?:这|本|当前)(?:一)?页(?:的)?)?(?:那)?第[\d零一二三四五六七八九十两]+(?:个|条|部)(?:是什么|是啥|叫什么|是哪一个|是哪个视频|呢)?[?？。!！]*$/.test(q);
  const how = instructionQuestion(q) && !ordinalLookup;
  const kind = /收藏夹/.test(q) ? '收藏夹' : /收藏/.test(q) ? '收藏'
    : /草稿/.test(q) ? '草稿' : /投稿|我上传|我发布|我的作品|我的视频/.test(q) ? '投稿'
    : /我的评论|评论记录|我的回复/.test(q) ? '评论' : /点赞|我赞过/.test(q) ? '点赞'
    : /观看历史|历史记录|观看记录|播放历史|播放记录|浏览记录|最近看|看过|看到哪|播放进度/.test(q) ? '观看历史' : undefined;
  const pageMatch = q.match(/第([\d零一二三四五六七八九十两]+)页/);
  const ordinalMatch = q.match(/第([\d零一二三四五六七八九十两]+)(?:个|条|部)/);
  const pageStep = /下一页|往后翻|继续看/.test(q) ? 1 : /上一页|往前翻/.test(q) ? -1 : 0;
  const page = pageMatch ? number(pageMatch[1]) : undefined;
  const ordinal = ordinalMatch ? number(ordinalMatch[1]) : undefined;
  const timestamp = /\d+:\d+|\d+(?:\.\d+)?秒|\d+分/.test(q);
  const commentary = wantsVideoCommentary(q) || (memory.focus === 'video' &&
    ['讲解', '评价'].includes(memory.video?.facet ?? '') && /再详细|展开|具体|优点|缺点|改进|为什么这么说|讲清楚|仔细/.test(q));
  const videoFollowup = commentary || timestamp || /OCR|文字识别|读图|屏幕|图中|画中|颜色|字幕|画面|关键帧|总结|概括|摘要|章节|知识点|原话|时间轴|讲了什么/i.test(q);
  const videoRead = commentary || !/怎么|如何|教程|什么是(?:OCR|视觉|关键帧)/i.test(q);
  const explicitVideo = /\/watch\/[a-z0-9-]+/i.test(q) || (/《[^》]+》/.test(q) && videoFollowup);
  const discovery = discoveryQuery(prompt);
  if (!explicitVideo && discovery) return { prompt, next: { focus: 'catalog', catalog: discovery } };
  if (memory.focus === 'catalog' && memory.catalog && commentary && !explicitVideo && ordinal === undefined) {
    const ref = memory.catalog.selectedRef ?? (memory.catalog.refs.length === 1 ? memory.catalog.refs[0] : undefined);
    if (!ref) return { prompt, next: memory, clarify: '你想讲解或评价列表中的第几个视频？请告诉我序号或作品名称。' };
    return { prompt: '/watch/' + ref + ' ' + prompt, next: { focus: 'video', video: { id: ref, facet: '讲解' } } };
  }
  if (memory.focus === 'catalog' && memory.catalog && !kind && (ordinal !== undefined || page !== undefined || pageStep)) {
    const catalog = memory.catalog;
    if (ordinal !== undefined && (!catalog.refs[ordinal - 1] || ordinal < 1))
      return { prompt, next: memory, clarify: '这个序号不在当前页的站内视频列表中，请重新指定。' };
    const currentPage = page ?? catalog.page + pageStep;
    if (currentPage < 1 || currentPage > 10000) return { prompt, next: memory, clarify: '页码超出范围，请重新指定。' };
    const ref = ordinal !== undefined ? catalog.refs[ordinal - 1] : undefined;
    if (ref && videoFollowup) return { prompt: '/watch/' + ref + ' ' + prompt, next: { focus: 'video', video: { id: ref, facet: '字幕' } } };
    return { prompt, ref, next: { focus: 'catalog', catalog: { ...catalog, page: currentPage, selectedRef: ref } } };
  }
  if (explicitVideo || (videoRead && videoFollowup && /这[个部条段]视频|最近看|刚才看|上次看|刚看|当前视频|正在看|刚刚看/.test(q)))
    return { prompt, next: { focus: 'video' } };
  if (videoRead && !explicitVideo && memory.focus === 'video' && memory.video &&
      (videoFollowup || page !== undefined || pageStep)) {
    if (pageStep || (page !== undefined && (page < 1 || page > 10000)))
      return { prompt, next: memory, clarify: '请指定字幕的页码或具体时间点。' };
    const facet = commentary ? (/评价|点评|拍得|评析|优点|缺点|改进/.test(q) ? '评价' :
      /讲解|解说|解释/.test(q) ? '讲解' : memory.video.facet === '评价' ? '评价' : '讲解') : /OCR|画面文字|文字识别|读图|屏幕文字/i.test(q) ? 'OCR' : /字幕|原话|时间轴/.test(q) ? '字幕'
      : /画面|关键帧|颜色/.test(q) ? '画面' : /总结/.test(q) ? '总结' : memory.video.facet;
    return { prompt: '/watch/' + memory.video.id + ' ' + facet + ' ' + prompt,
      next: { focus: 'video', video: { ...memory.video, facet } } };
  }
  if (!how && !explicitVideo && (kind || page !== undefined || ordinal !== undefined || pageStep)) {
    const self = /我|自己|本人|当前|最近|上次|^(?:查看)?(?:观看历史|观看记录|收藏夹?|投稿|草稿|评论|点赞)(?:第[\d零一二三四五六七八九十两]+页)?[?？。!！]*$/.test(q);
    if (kind && !self && page === undefined && ordinal === undefined && !pageStep)
      return { prompt, next: { focus: 'knowledge', topic: topic(q) } };
    const last = memory.focus === 'list' ? memory.list : undefined;
    const target = kind ?? last?.kind;
    if (!target || (ordinal !== undefined && (!last || (kind && kind !== last.kind))))
      return { prompt, next: memory, clarify: '请说明想查看哪一类列表，或先发送“我的观看历史”“我的收藏”。' };
    const currentPage = page ?? (pageStep ? (last?.page ?? 1) + pageStep : ordinal !== undefined ? last!.page : 1);
    if (currentPage < 1 || currentPage > 10000 || (ordinal !== undefined && (!last?.refs[ordinal - 1] || ordinal < 1)))
      return { prompt, next: memory, clarify: '这个页码或序号不在当前列表中，请重新指定。' };
    return { prompt: '我的' + target + '第' + currentPage + '页' + (/(删除|清空|取消|修改)/.test(q) ? ' ' + prompt : ''),
      ref: ordinal !== undefined ? last!.refs[ordinal - 1] : undefined,
      next: { focus: 'list', list: ordinal !== undefined ? last : { kind: target, page: currentPage, refs: [] } } };
  }
  const explicitTopic = topic(q, memory.focus === 'knowledge' ? memory.topic : undefined);
  const followup = /^(那|还|能|可以|如果|但是|不过|然后|他|她)|入口在哪|收不到|怎么操作/.test(q);
  const anchor = explicitTopic ?? (followup && memory.focus === 'knowledge' ? memory.topic : undefined);
  next.focus = 'knowledge';
  next.topic = anchor;
  next.platform = /手机|移动端|Flutter|Android|安卓|iOS/i.test(q) ? 'mobile'
    : /网页|电脑端|Web端|浏览器/i.test(q) ? 'web'
    : memory.focus === 'knowledge' ? memory.platform : undefined;
  const context = [anchor, next.platform === 'mobile' ? '移动端手机操作' : next.platform === 'web' ? '网页端操作' : undefined].filter(Boolean).join('，');
  return { prompt: context ? context + '\n当前问题：' + prompt : prompt, next };
}
