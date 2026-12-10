import type { Metadata } from 'next';
import { developmentAccount } from '@platform/shared/development-account.js';
import { AuthForm } from '@/components/auth-form';
import { returnPath } from '@/lib/auth-navigation';

export const metadata: Metadata = { title: '登录' };

async function showDemoCredentials() {
  if (process.env.NODE_ENV !== 'development' || process.env.FRAME_DEV !== '1') return false;
  const origin = process.env.API_ORIGIN ?? `http://127.0.0.1:${process.env.API_PORT ?? 4000}`;
  try {
    const response = await fetch(`${origin}/api/auth/development-login`, { cache: 'no-store', signal: AbortSignal.timeout(3000) });
    return response.ok && (await response.json()).demo === true;
  } catch {
    return false;
  }
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[]; mode?: string | string[] }> }) {
  const { next, mode } = await searchParams;
  const initialMode = mode === 'email' ? 'email' : 'phone';
  const testAccount = initialMode === 'phone' && await showDemoCredentials() ? developmentAccount : undefined;
  return <AuthForm initialMode={initialMode} testAccount={testAccount} nextPath={returnPath(next)} />;
}
