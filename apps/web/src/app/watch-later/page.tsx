import type { Metadata } from 'next';
import Link from 'next/link';
import { WatchLaterList } from './watch-later-list';

export const metadata: Metadata = { title: '稍后观看' };

export default function WatchLaterPage() {
  return <section className="inner-page">
    <header className="page-heading"><h1>稍后观看</h1></header>
    <WatchLaterList />
    <Link className="text-link" href="/search">返回搜索</Link>
  </section>;
}
