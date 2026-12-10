import type { Metadata } from 'next';
import { AdminConsole } from '@/components/admin-console';

export const metadata: Metadata = { title: '管理后台' };

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  return (
    <section className="inner-page">
      <header className="page-heading"><h1>管理后台</h1><p>查看服务状态、审核作品和管理发布。</p></header>
      <AdminConsole tab={tab === 'review' || tab === 'catalog' || tab === 'users' ? tab : 'overview'} />
    </section>
  );
}
