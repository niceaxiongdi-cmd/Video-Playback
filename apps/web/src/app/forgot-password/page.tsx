import type { Metadata } from 'next';
import { PasswordRecovery } from '@/components/password-recovery';
import { returnPath } from '@/lib/auth-navigation';

export const metadata: Metadata = { title: '找回密码' };

export default async function ForgotPasswordPage({ searchParams }: {
  searchParams: Promise<{ next?: string | string[]; mode?: string | string[] }>;
}) {
  const { next, mode } = await searchParams;
  const channel = mode === 'phone' ? 'phone' : 'email';
  return <PasswordRecovery key={channel} channel={channel} nextPath={returnPath(next)} />;
}
