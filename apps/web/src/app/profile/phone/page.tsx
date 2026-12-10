import type { Metadata } from 'next';
import { ContactChange } from '@/components/contact-change';

export const metadata: Metadata = { title: '换绑手机号' };

export default function ChangePhonePage() {
  return <ContactChange channel="phone" />;
}
