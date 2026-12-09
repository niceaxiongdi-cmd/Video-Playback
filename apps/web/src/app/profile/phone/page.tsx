import type { Metadata } from 'next';
import { PhoneSettings } from '@/components/phone-settings';

export const metadata: Metadata = { title: '更换手机号' };

export default function ChangePhonePage() {
  return <PhoneSettings />;
}
