import { Discovery } from '@/components/discovery';
import { getPublicVideos } from '@/lib/server-catalog';
import { categories } from '@/lib/catalog';

export const dynamic = 'force-dynamic';

export default async function HomePage({ searchParams }: { searchParams: Promise<{ section?: string; category?: string }> }) {
  const { section, category } = await searchParams;
  const current = ['series', 'animation', 'popular', 'ranking', 'categories', 'open-films'].find((item) => item === section) ?? '';
  return <Discovery published={await getPublicVideos()} section={current} category={current === 'categories' ? categories.slice(1).find((item) => item === category) : undefined} />;
}
