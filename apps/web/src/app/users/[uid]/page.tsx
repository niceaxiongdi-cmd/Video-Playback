import { notFound } from 'next/navigation';
import { formatUid, parseUid } from '@platform/shared/user-uid.js';
import { PublicProfile } from '@/components/social';

export default async function UserPage({ params }: { params: Promise<{ uid: string }> }) {
  const { uid } = await params;
  const parsed = parseUid(uid);
  if (parsed === null) notFound();
  return <PublicProfile key={uid} uid={formatUid(parsed)} />;
}
