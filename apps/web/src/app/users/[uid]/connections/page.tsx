import { notFound } from 'next/navigation';
import { UserConnections } from '@/components/social';

export default async function ConnectionsPage({ params, searchParams }: { params: Promise<{ uid: string }>; searchParams: Promise<{ kind?: string }> }) {
  const [{ uid }, query] = await Promise.all([params, searchParams]);
  if (!/^[1-9]\d{0,9}$/.test(uid) || Number(uid) > 2_147_483_647) notFound();
  const kind = query.kind === 'followers' ? 'followers' : 'following';
  return <UserConnections key={`${uid}:${kind}`} uid={Number(uid)} kind={kind} />;
}
