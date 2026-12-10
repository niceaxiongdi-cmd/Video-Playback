import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ContactBinding } from '@/components/contact-binding';

export const metadata: Metadata = { title: '绑定联系方式' };

export default async function BindContactPage({ params }: { params: Promise<{ channel: string }> }) {
  const { channel } = await params;
  if (channel !== 'phone' && channel !== 'email') notFound();
  return <ContactBinding key={channel} channel={channel} />;
}
