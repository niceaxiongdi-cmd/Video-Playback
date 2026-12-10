import type { Metadata } from 'next';
import { ContactChange } from '@/components/contact-change';

export const metadata: Metadata = { title: '换绑邮箱' };

export default function ChangeEmailPage() {
  return <ContactChange channel="email" />;
}
