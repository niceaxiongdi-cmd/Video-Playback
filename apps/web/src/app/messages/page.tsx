import type { Metadata } from 'next';
import { formatUid, parseUid } from '@platform/shared/user-uid.js';
import { Messages } from '@/components/messages';

export const metadata: Metadata = { title: '消息' };

export default async function MessagesPage({ searchParams }: { searchParams: Promise<{ uid?: string; tab?: string }> }) {
  const { uid, tab } = await searchParams;
  const parsed = parseUid(uid);
  const selected = parsed === null ? undefined : formatUid(parsed);
  return <Messages selected={tab === 'yoho' ? 'yoho' : selected} reviews={tab === 'reviews'} />;
}
