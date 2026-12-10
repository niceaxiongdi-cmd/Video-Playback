import type { VideoRecord, VideoState } from '@platform/shared';
import { randomSample, recommendationLimit } from '@platform/shared/recommendation-sample.js';

export const videoCategories = [
  { name: '旅行', slug: 'travel' }, { name: '自然', slug: 'nature' }, { name: '城市', slug: 'city' },
  { name: '动画', slug: 'animation' }, { name: '生活', slug: 'life' }, { name: '科技', slug: 'technology' },
] as const;
export const categories = ['全部', ...videoCategories.map(({ name }) => name)] as const;

export const videoStateLabels: Record<VideoState, string> = {
  DRAFT: '草稿', PROCESSING: '处理中', READY: '待审核', PUBLISHED: '已发布', FAILED: '处理失败', REJECTED: '已退回',
};

export interface Video {
  id: string;
  title: string;
  creator: string;
  creatorUid?: string;
  seriesName?: string;
  episodeNumber?: number;
  category: (typeof categories)[number] | '未分类';
  cover?: string;
  duration?: string;
  views?: number;
  clickCount?: number;
  likeCount?: number;
  publishedAt?: string;
  description: string;
  clip?: string;
  qualities?: { height: number; src: string }[];
  clipPoster?: string;
  tile?: number;
  tags?: string[];
  episode?: string;
}

export const heroArtwork = '/media/sora-hero.webp';
export const mascotArtwork = '/media/sora-mascot.webp';

function sampleQualities(name: string) {
  return [360, 480, 720, 1080].map((height) => ({ height, src: `/media/${name}-${height}p.webm` }));
}

const spring: Video = {
  id: 'spring-beyond', title: '春之彼方', creator: 'SoraPlay 影像', category: '动画', cover: heroArtwork,
  description: '春风吹过堤岸，落樱飘进蔚蓝的天空。跟随镜头走进这支原创春日动画预告。',
  clip: '/media/sora-spring.webm', qualities: sampleQualities('sora-spring'), duration: '00:05', tags: ['春日', '原创动画', '治愈', '番剧'], episode: '春日预告',
};

export const animeVideos: Video[] = [
  { id: 'summer-promise', title: '夏日的约定', creator: 'SoraPlay 影像', category: '动画', tile: 0,
    description: '临海小镇的夏天，一封迟到的信把两位旧友带回约定的地方。', tags: ['夏日', '青春'] },
  { id: 'sakura-campus', title: '樱色校园', creator: 'SoraPlay 影像', category: '动画', tile: 1,
    description: '樱花盛开的校园里，一封未署名的来信，让两段平行的日常第一次交错。',
    clip: '/media/sora-sakura.webm', qualities: sampleQualities('sora-sakura'), duration: '00:05', tags: ['校园', '日常', '青春', '治愈', '番剧'], episode: '起始的相遇' },
  { id: 'star-sea', title: '星海的旅途', creator: 'SoraPlay 影像', category: '动画', tile: 2,
    description: '两位旅人在群山与湖泊之间寻找星辰坠落的方向。', tags: ['奇幻', '旅行'] },
  { id: 'wind-and-girl', title: '风与少女的物语', creator: 'SoraPlay 影像', category: '动画', tile: 3,
    description: '风吹过庭院，一位少女把散落的故事写进春天。', tags: ['日常', '治愈'] },
  { id: 'night-station', title: '夜色巡礼', creator: 'SoraPlay 影像', category: '动画', tile: 4,
    description: '末班列车即将到站，站台上的灯光照亮一段关于告别的旅程。', tags: ['都市', '短片'] },
  { id: 'shrine-days', title: '神社的日常', creator: 'SoraPlay 影像', category: '动画', tile: 5,
    description: '傍晚的神社，枫叶在鸟居下打转，也吹来了一位意外的访客。', tags: ['日常', '秋日'] },
];

function photo(id: string, width = 800) {
  return `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=${width}&q=82`;
}

const media = 'https://storage.googleapis.com/gtv-videos-bucket/sample';

export const videos: Video[] = [
  spring,
  ...animeVideos,
  {
    id: 'polar-night',
    title: '极夜之上',
    creator: '北纬影像',
    category: '自然',
    cover: photo('1649452815618-1f359a5b3d14', 1800),
    duration: '00:06',
    views: 186000,
    description: '穿越挪威罗弗敦群岛，在漫长极夜里等待北极光。本条目配有一段六秒的原创极光动画，可用于本地播放测试。',
    clip: '/media/polar-night.webm',
    qualities: sampleQualities('polar-night'),
    clipPoster: '/media/polar-night.jpg',
  },
  {
    id: 'tokyo-midnight',
    title: '东京午夜漫游',
    creator: '城市漫游者',
    category: '城市',
    cover: photo('1764418658505-84b1e699cdac'),
    duration: '12:36',
    views: 124000,
    description: '从涩谷路口到深夜小巷，沿着街灯和招牌漫游东京。',
  },
  {
    id: 'blue-tide',
    title: '潮汐之间',
    creator: '野生视角',
    category: '自然',
    cover: photo('1518837695005-2083093ee35b'),
    duration: '06:18',
    views: 89000,
    description: '从海面观察浪涌、潮汐与水色的变化。',
  },
  {
    id: 'forest-walk',
    title: '进入森林，关掉通知',
    creator: '山野来信',
    category: '旅行',
    cover: photo('1441974231531-c6227db76b6e'),
    duration: '15:24',
    views: 71200,
    description: '沿森林步道走进树冠之下，在清晨的自然光中停留片刻。',
  },
  {
    id: 'alpine-line',
    title: '阿尔卑斯山脊线',
    creator: '山野来信',
    category: '旅行',
    cover: photo('1464822759023-fed622ff2c3b'),
    duration: '09:48',
    views: 56300,
    description: '一段沿高山山脊线展开的旅行专题。',
  },
  {
    id: 'coffee-morning',
    title: '一杯咖啡的早晨',
    creator: '慢动作工作室',
    category: '生活',
    cover: photo('1495474472287-4d71bcdd2085'),
    duration: '04:21',
    views: 34200,
    description: '从研磨咖啡豆到完成一杯手冲，记录一段安静的晨间日常。',
  },
  {
    id: 'big-buck-bunny',
    title: 'Big Buck Bunny',
    creator: 'Blender Foundation',
    category: '动画',
    cover: `${media}/images/BigBuckBunny.jpg`,
    duration: '09:56',
    views: 98800,
    description: 'Blender Foundation 的开放动画短片，通过一个森林故事展示 CG 动画制作。此条目提供完整的样片播放。',
    clip: `${media}/BigBuckBunny.mp4`,
    tags: ['影视'],
  },
  {
    id: 'observing-stars',
    title: '如何拍下一片星空',
    creator: '北纬影像',
    category: '科技',
    cover: photo('1519681393784-d120267933ba'),
    duration: '11:08',
    views: 48100,
    description: '介绍星空摄影的构图、手动曝光与夜间拍摄准备。',
  },
  {
    id: 'sintel',
    title: 'Sintel',
    creator: 'Blender Foundation',
    category: '动画',
    cover: `${media}/images/Sintel.jpg`,
    duration: '14:48',
    views: 68900,
    description: 'Blender Foundation 的开放动画短片，讲述 Sintel 寻找伙伴的旅程。此条目提供完整的样片播放。',
    clip: `${media}/Sintel.mp4`,
    tags: ['影视'],
  },
];

export const featured = spring;

export function creatorHref(video: Video) {
  return video.creatorUid ? `/users/${video.creatorUid}` : `/creators/${encodeURIComponent(video.creator)}`;
}

export interface WatchRecommendations {
  related: Video[];
  others: Video[];
}

export function watchRecommendations(video: Video, database: { related: Video[]; relatedCount: number; popular: Video[] }): WatchRecommendations {
  const tags = new Set(video.tags?.map((tag) => tag.toLowerCase()));
  function relevance(item: Video) {
    const sameCreator = creatorHref(item) === creatorHref(video);
    const sameCategory = video.category !== '未分类' && item.category === video.category;
    const matchingTags = item.tags?.filter((tag) => tags.has(tag.toLowerCase())).length ?? 0;
    return matchingTags * 4 + (sameCategory ? 3 : 0) + (sameCreator ? 2 : 0);
  }
  const samples = videos.filter((item) => item.id !== video.id);
  const relatedSamples = samples.filter((item) => relevance(item) > 0);
  let related = [...database.related, ...relatedSamples];
  if (database.relatedCount + relatedSamples.length > recommendationLimit) {
    // Draw from the full catalog, even though the API only returns a sample of its related videos.
    let remainingDatabase = database.relatedCount;
    let remainingSamples = relatedSamples.length;
    for (let index = 0; index < recommendationLimit; index++) {
      if (Math.random() * (remainingDatabase + remainingSamples) < remainingDatabase) remainingDatabase--;
      else remainingSamples--;
    }
    related = [
      ...randomSample(database.related, database.relatedCount - remainingDatabase),
      ...randomSample(relatedSamples, relatedSamples.length - remainingSamples),
    ];
  }
  related.sort((a, b) => relevance(b) - relevance(a) || (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''));
  const others = [...database.popular, ...samples.filter((item) => relevance(item) === 0)]
    .sort((a, b) => Number(Boolean(b.clip)) - Number(Boolean(a.clip)) ||
      (b.clickCount ?? b.views ?? 0) - (a.clickCount ?? a.views ?? 0) ||
      (b.likeCount ?? 0) - (a.likeCount ?? 0) ||
      (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''))
    .slice(0, recommendationLimit - related.length);
  return { related, others };
}

export function catalogVideo(video: VideoRecord): Video {
  return {
    id: video.id, title: video.title, creator: video.creator, category: video.category ?? '未分类',
    description: video.description, clip: video.mediaUrl ?? undefined, cover: video.posterUrl ?? undefined,
    creatorUid: video.creatorUid, seriesName: video.seriesName ?? undefined, episodeNumber: video.episodeNumber ?? undefined,
    clickCount: video.clickCount, likeCount: video.likeCount, publishedAt: video.publishedAt ?? undefined,
  };
}

export function formatViews(views: number) {
  return views >= 10_000 ? `${(views / 10_000).toFixed(1).replace(/\.0$/, '')}万` : views.toLocaleString('zh-CN');
}

export function searchVideos(query: string) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return videos.filter((video) => {
    const text = [video.title, video.creator, video.description, video.category, ...(video.tags ?? [])].join(' ').toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
