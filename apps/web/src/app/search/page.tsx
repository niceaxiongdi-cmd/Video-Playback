import type { Metadata } from 'next';
import Link from 'next/link';
import { Search } from 'lucide-react';
import { VideoGrid } from '@/components/video-card';
import { UserSearchResults } from '@/components/social';
import { searchVideos } from '@/lib/catalog';
import { getPublicSearch } from '@/lib/server-catalog';

export const metadata: Metadata = { title: '搜索视频' };

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string | string[]; page?: string }> }) {
  const { q, page: requestedPage } = await searchParams;
  const query = (Array.isArray(q) ? q[0] : q)?.trim().slice(0, 160) ?? '';
  const page = /^\d{1,6}$/.test(requestedPage ?? '') ? Math.max(1, Number(requestedPage)) : 1;
  const pageSize = 12;
  const { videos, total } = await getPublicSearch(query, page, pageSize);
  const samples = searchVideos(query);
  const offset = (page - 1) * pageSize;
  const results = [...videos, ...samples.slice(Math.max(0, offset - total), Math.max(0, offset + pageSize - total))];
  const count = total + samples.length;
  const pageCount = Math.max(1, Math.ceil(count / pageSize));
  const href = (next: number) => `/search?${new URLSearchParams({ q: query, page: String(next) })}`;

  return (
    <section className="inner-page">
      <header className="page-heading"><h1>搜索视频</h1><p>按视频、创作者或分类搜索。</p></header>
      <form action="/search" className="inline-search" role="search">
        <input type="search" name="q" aria-label="关键词" defaultValue={query} maxLength={160} placeholder="输入关键词" />
        <button className="button button-primary" type="submit"><Search size={17} /> 搜索</button>
      </form>
      {query && <UserSearchResults key={query} query={query} />}
      <p className="results-count">{query ? `“${query}” · ` : ''}共 {count} 个视频结果</p>
      {results.length ? <VideoGrid videos={results} /> : <p className="empty-state">没有找到匹配的视频。请试试其他关键词。</p>}
      {(pageCount > 1 || page > 1) && <nav className="form-actions" aria-label="搜索结果分页">
        {page > 1 && <Link className="button button-subtle" href={href(Math.min(page - 1, pageCount))}>上一页</Link>}
        <span>第 {page} 页 · 共 {pageCount} 页</span>
        {page < pageCount && <Link className="button button-subtle" href={href(page + 1)}>下一页</Link>}
      </nav>}
    </section>
  );
}
