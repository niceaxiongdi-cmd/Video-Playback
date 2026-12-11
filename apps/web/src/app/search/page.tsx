import type { Metadata } from 'next';
import type { SortDirection, VideoSearchFilters, VideoSort } from '@platform/shared';
import Link from 'next/link';
import { Search } from 'lucide-react';
import { ExactUserResult, UserSearchResults } from '@/components/social';
import { SearchInput } from '@/components/search-input';
import { searchVideos, videoCategories, type Video } from '@/lib/catalog';
import { getPublicSearch } from '@/lib/server-catalog';
import styles from './search.module.css';
import { SearchFilters } from './search-filters';
import { SearchVideoList } from './video-results';

export const metadata: Metadata = { title: '搜索' };

const tabs = [
  { id: 'all', label: '综合' }, { id: 'series', label: '番剧' }, { id: 'live', label: '直播' },
  { id: 'users', label: '用户' }, { id: 'films', label: '影视' }, { id: 'articles', label: '图文' },
] as const;
type SearchTab = (typeof tabs)[number]['id'];
type VideoCategory = (typeof videoCategories)[number];
const userMatches = [{ name: '仅昵称', slug: 'name' }, { name: '仅 UID', slug: 'uid' }] as const;
const sortFields = [{ id: 'likes', label: '点赞数' }, { id: 'clicks', label: '点击数' }, { id: 'published', label: '发布时间' }] as const;
const directions = [{ id: 'desc', label: '从高到低' }, { id: 'asc', label: '从低到高' }] as const;
const categoryLabels: Partial<Record<VideoCategory['slug'], string>> = { animation: '动漫', technology: '科技·科普' };
const calendarYear = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', year: 'numeric' });

function searchHref(query: string, tab: SearchTab, filters?: VideoSearchFilters, page?: number) {
  const params = new URLSearchParams();
  if (query) params.set('q', query);
  if (tab !== 'all') params.set('tab', tab);
  for (const [key, value] of Object.entries(filters ?? {})) if (value) params.set(key, value);
  if (page && page > 1) params.set('page', String(page));
  return params.size ? `/search?${params}` : '/search';
}

function showsVideos(tab: SearchTab) {
  return tab === 'all' || tab === 'series' || tab === 'films';
}

function compareVideos(a: Video, b: Video, sort?: VideoSort, direction?: SortDirection) {
  const order = direction === 'asc' ? 1 : -1;
  if (sort === 'likes' || sort === 'clicks') {
    const value = (item: Video) => sort === 'likes' ? item.likeCount ?? 0 : item.clickCount ?? item.views ?? 0;
    const difference = value(a) - value(b);
    if (difference) return order * difference;
  }
  if (!a.publishedAt || !b.publishedAt) return Number(Boolean(b.publishedAt)) - Number(Boolean(a.publishedAt));
  return (Date.parse(a.publishedAt) - Date.parse(b.publishedAt)) * (sort === 'likes' || sort === 'clicks' ? -1 : order);
}

async function VideoSearchResults({ query, tab, label, category, filters, page }: {
  query: string; tab: SearchTab; label: string; category?: VideoCategory; filters: VideoSearchFilters; page: number;
}) {
  const tag = tab === 'all' ? undefined : label;
  const pageSize = 12;
  const samples = searchVideos(query).filter((item) =>
    (!category || item.category === category.name) && (!tag || item.tags?.includes(tag)) &&
    (!filters.year || item.publishedAt?.slice(0, 4) === filters.year));
  const offset = (page - 1) * pageSize;
  // At most samples.length results before this page can come from the built-in catalog.
  const databaseOffset = Math.max(0, offset - samples.length);
  const { videos, total } = await getPublicSearch(query, databaseOffset, offset - databaseOffset + pageSize, { ...filters, tag });
  const results = [...videos, ...samples].sort((a, b) => compareVideos(a, b, filters.sort, filters.direction))
    .slice(offset - databaseOffset, offset - databaseOffset + pageSize);
  const count = total + samples.length;
  const pageCount = Math.max(1, Math.ceil(count / pageSize));
  const kind = tab === 'all' ? '视频' : label;

  return <>
    <SearchVideoList videos={results} total={count} kind={kind} query={query} />
    {!results.length && <p className="empty-state">没有找到匹配的{kind}。{query && tab === 'all' &&
      <Link className="text-link" href={searchHref(query, 'users')}>查找相关用户</Link>}</p>}
    {(pageCount > 1 || page > 1) && <nav className="form-actions" aria-label="搜索结果分页">
      {page > 1 && <Link className="button button-subtle" href={searchHref(query, tab, filters, Math.min(page - 1, pageCount))}>上一页</Link>}
      <span>第 {page} 页 · 共 {pageCount} 页</span>
      {page < pageCount && <Link className="button button-subtle" href={searchHref(query, tab, filters, page + 1)}>下一页</Link>}
    </nav>}
  </>;
}

export default async function SearchPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { q, tab: requestedTab, category: requestedCategory, match: requestedMatch, page: requestedPage,
    year: requestedYear, sort: requestedSort, direction: requestedDirection } = await searchParams;
  const query = (Array.isArray(q) ? q[0] : q)?.trim().slice(0, 160) ?? '';
  const tab = tabs.find(({ id }) => id === requestedTab) ?? tabs[0];
  const videoTab = showsVideos(tab.id);
  const category = videoTab ? videoCategories.find(({ slug }) => slug === requestedCategory) : undefined;
  const currentYear = Number(calendarYear.format(new Date()));
  const years = Array.from({ length: 10 }, (_, index) => String(currentYear - index));
  const year = videoTab ? years.find((option) => option === requestedYear) : undefined;
  const sort = videoTab ? sortFields.find(({ id }) => id === requestedSort)?.id : undefined;
  const direction = videoTab ? directions.find(({ id }) => id === requestedDirection)?.id : undefined;
  const filters = { category: category?.slug, year, sort, direction };
  const match = tab.id === 'users' ? userMatches.find(({ slug }) => slug === requestedMatch)?.slug : undefined;
  const page = typeof requestedPage === 'string' && /^\d{1,6}$/.test(requestedPage) ? Math.max(1, Number(requestedPage)) : 1;
  const groups = videoTab ? [
    { name: 'year', label: '年份', value: year, options: [{ id: '', label: '全部年份' }, ...years.map((id) => ({ id, label: id }))] },
    { name: 'category', label: '视频分区', value: category?.slug, options: [
      { id: '', label: '全部分区' }, ...videoCategories.map(({ slug, name }) => ({ id: slug, label: categoryLabels[slug] ?? name })),
    ] },
    { name: 'direction', label: '排序方向', value: direction, defaultValue: 'desc', options: directions },
    { name: 'sort', label: '排序依据', value: sort, defaultValue: 'published', options: sortFields },
  ] : tab.id === 'users' ? [
    { name: 'match', label: '匹配方式', value: match, options: [
      { id: '', label: '昵称与 UID' }, ...userMatches.map(({ slug, name }) => ({ id: slug, label: name })),
    ] },
  ] : [];

  return (
    <section className="inner-page">
      <header className="page-heading"><h1>搜索</h1></header>
      <form action="/search" className="inline-search" role="search">
        <SearchInput key={query} initialValue={query} label="关键词" />
        {tab.id !== 'all' && <input type="hidden" name="tab" value={tab.id} />}
        {Object.entries(filters).map(([key, value]) => value && <input key={key} type="hidden" name={key} value={value} />)}
        {match && <input type="hidden" name="match" value={match} />}
        <button className="button button-primary" type="submit"><Search size={17} /> 搜索</button>
      </form>
      <div className={styles.toolbar}>
        <nav className={styles.tabs} aria-label="搜索分类">
          {tabs.map(({ id, label }) => <Link key={id} href={searchHref(query, id, showsVideos(id) ? filters : undefined)}
            scroll={false} prefetch={false} aria-current={tab.id === id ? 'page' : undefined}>{label}</Link>)}
        </nav>
        <SearchFilters key={tab.id} groups={groups} href={searchHref(query, tab.id)} />
      </div>
      {tab.id === 'all' && query && page === 1 && <ExactUserResult key={query} query={query} />}
      {videoTab ? <VideoSearchResults query={query} tab={tab.id} label={tab.label} category={category} filters={filters} page={page} />
        : tab.id === 'users' && query ? <UserSearchResults key={`${query}:${match ?? ''}`} query={query} match={match} />
          : <p className="empty-state">{tab.id === 'users' ? '输入昵称或 UID 搜索用户。' : `没有找到匹配的${tab.label}。`}</p>}
    </section>
  );
}
