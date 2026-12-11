import type { VideoRecord, VideoState } from '@platform/shared';
import { builtInVideoIds } from '@platform/shared/built-in-video-ids.js';
import { openFilms, type OpenFilm } from '@platform/shared/open-films.js';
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
  tags?: string[];
  episode?: string;
  openSource?: Pick<OpenFilm, 'source' | 'credit' | 'license'>;
}

export const heroArtwork = '/media/sora-hero.webp';
export const mascotArtwork = '/media/sora-mascot.webp';

function sampleQualities(name: string) {
  return [360, 480, 720, 1080].map((height) => ({ height, src: `/media/${name}-${height}p.webm` }));
}

const spring: Video = {
  id: builtInVideoIds.springBeyond, title: '春之彼方', creator: 'SoraPlay 影像', category: '动画', cover: heroArtwork,
  description: '春风吹过堤岸，落樱飘进蔚蓝的天空。跟随镜头走进这支原创春日动画预告。',
  clip: '/media/sora-spring.webm', qualities: sampleQualities('sora-spring'), duration: '00:05', tags: ['春日', '原创动画', '治愈', '番剧'], episode: '春日预告',
};

export const openFilmVideos: Video[] = openFilms.map((film) => ({
  id: film.id, title: film.title, creator: film.creator, category: film.category,
  description: film.description, publishedAt: film.releasedAt, cover: film.cover, clip: film.clip,
  qualities: film.qualities, tags: ['影视', '开放影库', ...film.tags],
  duration: [Math.floor(film.seconds / 60), film.seconds % 60].map((part) => String(part).padStart(2, '0')).join(':'),
  openSource: { source: film.source, credit: film.credit, license: film.license },
}));

export const videos: Video[] = [
  spring,
  ...openFilmVideos,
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
  const tags = new Set(video.tags?.map((tag) => tag.normalize('NFC').toLowerCase()));
  function relevance(item: Video) {
    const sameCreator = creatorHref(item) === creatorHref(video);
    const sameCategory = video.category !== '未分类' && item.category === video.category;
    const matchingTags = item.tags?.filter((tag) => tags.has(tag.normalize('NFC').toLowerCase())).length ?? 0;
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
    creatorUid: video.creatorUid, tags: video.tags, seriesName: video.seriesName ?? undefined, episodeNumber: video.episodeNumber ?? undefined,
    clickCount: video.clickCount, likeCount: video.likeCount, publishedAt: video.publishedAt ?? undefined,
  };
}

export function formatViews(views: number) {
  return views >= 10_000 ? `${(views / 10_000).toFixed(1).replace(/\.0$/, '')}万` : views.toLocaleString('zh-CN');
}

export function formatVideoDate(date: string, formatter: Intl.DateTimeFormat) {
  return /^\d{4}$/.test(date) ? `${date} 年` : formatter.format(new Date(date));
}

export function searchVideos(query: string) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return videos.filter((video) => {
    const text = [video.title, video.creator, video.description, video.category, ...(video.tags ?? [])].join(' ').toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
