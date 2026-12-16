import { z } from 'zod';
import { openFilms } from '@platform/shared/open-films.js';
import type { InfrastructureService } from '../infrastructure/infrastructure.service.js';

const categories = { 动画: 'animation', 动漫: 'animation', 番剧: 'animation', 旅行: 'travel', 自然: 'nature',
  城市: 'city', 生活: 'life', 科技: 'technology' } as const;
export const discoveryState = z.object({ keyword: z.string().max(80), category: z.string().max(30).optional(),
  page: z.number().int().min(1).max(10000), refs: z.array(z.string().max(100)).max(10), selectedRef: z.string().max(100).optional() });
export type DiscoveryState = z.infer<typeof discoveryState>;

export function discoveryQuery(prompt: string): DiscoveryState | undefined {
  if (/怎么|如何|教程|原理|是什么|找回.*密码|登录|验证码|我的|我上传|我发布|观看历史|观看记录|看过|看了|最近看|刚才看|上次看|收藏|投稿|点赞/.test(prompt)) return;
  if (!/推荐|找[一几些个部下]?|搜[索一下]*|有什么|有哪些|有没有|想看|想找|找点/.test(prompt) ||
      !/视频|动画|动漫|番剧|影片|短片|纪录片|站内|片库/.test(prompt)) return;
  const categoryText = prompt.replace(/《[^》]*》|“[^”]*”|"[^"]*"/g, '');
  const category = Object.entries(categories).find(([label]) => categoryText.includes(label));
  const named = prompt.match(/《([^》]{1,80})》|[“"]([^”"]{1,80})[”"]/);
  const keyword = (named?.[1] ?? named?.[2] ?? prompt
    .replace(/能不能|可不可以|能|可以|帮我|给我|请问|请|我想|我|推荐|搜索|搜一下|搜|找一些|找几部|找部|找点|找|一下|一些|几个|几部|有没有|有哪些|有什么|想看|站内|本站|片库|关于|有关/g, '')
    .replace(/动画片|动画|动漫|番剧|旅行|自然|城市|生活|科技|影片|短片|视频|好看|有趣|热门|最新|几条|些|一部|一个|的|类|吗|呢|吧|[？?！!。\s]/g, '')).trim().slice(0, 80);
  return { keyword, category: category?.[1], page: 1, refs: [] };
}

// Public discovery selects published metadata and a source existence check only.
// It never accepts an owner ID or returns storage keys, original URLs or credentials.
export async function discoverVideos(db: InfrastructureService['database'], query: DiscoveryState, ref?: string) {
  const text = query.keyword ? { contains: query.keyword, mode: 'insensitive' as const } : undefined;
  const where = { status: 'PUBLISHED' as const, deletedAt: null, files: { some: { kind: 'SOURCE' as const } },
    ...(ref ? { id: ref } : {}), ...(query.category ? { category: { slug: query.category } } : {}),
    ...(text ? { OR: [{ title: text }, { description: text }, { tags: { some: { tag: { name: text } } } }] } : {}) };
  const size = 10, skip = (query.page - 1) * size;
  const builtinReference = ref && !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(ref);
  const [rows, total] = await Promise.all([
    builtinReference ? Promise.resolve([]) : db.video.findMany({ where, select: { id: true, title: true, description: true },
      orderBy: [{ clickCount: 'desc' }, { publishedAt: 'desc' }, { id: 'asc' }], skip: ref ? 0 : skip, take: ref ? 1 : size }),
    builtinReference ? Promise.resolve(0) : db.video.count({ where }),
  ]);
  const builtins = [{ id: 'spring-beyond', title: '春之彼方', description: '春日动画预告', categorySlug: 'animation' },
    ...openFilms.map(v => ({ ...v, categorySlug: categories[v.category] }))]
    .filter(v => (!ref || v.id === ref) && (!query.category || v.categorySlug === query.category) &&
      (!query.keyword || (v.title + ' ' + v.description).toLowerCase().includes(query.keyword.toLowerCase())));
  const selected = [...rows];
  if (selected.length < size && !ref) selected.push(...builtins.slice(Math.max(0, skip - total), Math.max(0, skip - total) + size - selected.length));
  if (ref && !selected.length) selected.push(...builtins.slice(0, 1));
  const count = total + (ref && rows.length ? 0 : builtins.length);
  const lines = selected.map((v, i) => `${i + 1}. 《${v.title}》\n/watch/${v.id}`);
  return { refs: selected.map(v => v.id), text: ref
    ? (lines.join('\n\n') || '该视频已下架或不再符合条件，请重新查询。')
    : `站内可播放视频（共${count}条，第${query.page}页）\n` + (lines.join('\n\n') || '未找到符合条件的已发布视频，可以换个关键词或分类。') +
      (count > skip + size ? '\n\n可发送“下一页”，也可按当前页序号继续提问。' : '') };
}
