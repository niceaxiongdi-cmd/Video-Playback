import type { Metadata } from 'next';
import { Search } from 'lucide-react';
import { VideoGrid } from '@/components/video-card';
import { searchVideos } from '@/lib/catalog';
import { getPublicVideos } from '@/lib/server-catalog';

export const metadata: Metadata = { title: '搜索视频' };

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const { q } = await searchParams;
  const query = (Array.isArray(q) ? q[0] : q)?.trim() ?? '';
  const results = [...await getPublicVideos(query), ...searchVideos(query)];

  return (
    <section className="inner-page">
      <header className="page-heading"><h1>搜索视频</h1><p>按视频、创作者或分类搜索。</p></header>
      <form action="/search" className="inline-search" role="search">
        <input type="search" name="q" aria-label="关键词" defaultValue={query} placeholder="输入关键词" />
        <button className="button button-primary" type="submit"><Search size={17} /> 搜索</button>
      </form>
      <p className="results-count">{query ? `“${query}” · 共 ${results.length} 个结果` : '浏览全部视频'}</p>
      {results.length ? <VideoGrid videos={results} /> : <p className="empty-state">没有找到匹配的视频。请试试其他关键词。</p>}
    </section>
  );
}
