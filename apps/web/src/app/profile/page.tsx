import type { Metadata } from 'next';
import { ProfileContent } from '@/components/profile-content';
import { getPublicVideos } from '@/lib/server-catalog';

export const metadata: Metadata = { title: '个人中心' };

export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  const section = tab === 'history' || tab === 'drafts' || tab === 'account' || tab === 'favorites' ? tab : 'home';
  return (
    <section className="inner-page">
      <ProfileContent tab={section} published={section === 'favorites' || section === 'history' ? await getPublicVideos() : []} />
    </section>
  );
}
