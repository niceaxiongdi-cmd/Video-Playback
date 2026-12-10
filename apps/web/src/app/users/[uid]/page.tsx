import { notFound } from 'next/navigation';
import { PublicProfile } from '@/components/social';

export default async function UserPage({ params }: { params: Promise<{ uid: string }> }) {
  const { uid } = await params;
  if (!/^[1-9]\d{0,9}$/.test(uid) || Number(uid) > 2_147_483_647) notFound();
  return <PublicProfile key={uid} uid={Number(uid)} />;
}
