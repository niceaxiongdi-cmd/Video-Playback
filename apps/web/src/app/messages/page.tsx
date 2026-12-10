import type { Metadata } from 'next';
import { Messages } from '@/components/messages';

export const metadata: Metadata = { title: '消息' };

export default async function MessagesPage({ searchParams }: { searchParams: Promise<{ uid?: string }> }) {
  const { uid } = await searchParams;
  const selected = typeof uid === 'string' && /^[1-9]\d{0,9}$/.test(uid) && Number(uid) <= 2_147_483_647 ? Number(uid) : undefined;
  return <Messages selected={selected} />;
}
