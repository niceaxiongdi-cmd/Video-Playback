import { notFound } from 'next/navigation';
import { formatUid, parseUid } from '@platform/shared/user-uid.js';
import { UserConnections } from '@/components/social';

export default async function ConnectionsPage({ params, searchParams }: { params: Promise<{ uid: string }>; searchParams: Promise<{ kind?: string }> }) {
  const [{ uid }, query] = await Promise.all([params, searchParams]);
  const parsed = parseUid(uid);
  if (parsed === null) notFound();
  const kind = query.kind === 'followers' ? 'followers' : 'following';
  return <UserConnections key={`${uid}:${kind}`} uid={formatUid(parsed)} kind={kind} />;
}
