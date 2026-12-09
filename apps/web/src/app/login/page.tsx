import type { Metadata } from 'next';
import { developmentAccount } from '@platform/shared/development-account.js';
import { AuthForm } from '@/components/auth-form';
import { returnPath } from '@/lib/auth-navigation';

export const metadata: Metadata = { title: '登录' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const testAccount = process.env.NODE_ENV === 'development' && process.env.FRAME_DEV === '1' ? developmentAccount : undefined;
  return <AuthForm testAccount={testAccount} nextPath={returnPath((await searchParams).next)} />;
}
