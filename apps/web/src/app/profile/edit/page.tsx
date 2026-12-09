import type { Metadata } from 'next';
import { ProfileEdit } from '@/components/profile-settings';

export const metadata: Metadata = { title: '修改个人资料' };

export default function EditProfilePage() {
  return <ProfileEdit />;
}
