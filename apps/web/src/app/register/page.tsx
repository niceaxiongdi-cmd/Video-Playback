import type { Metadata } from 'next';
import { AuthForm } from '@/components/auth-form';
import { returnPath } from '@/lib/auth-navigation';

export const metadata: Metadata = { title: '注册' };

export default async function RegisterPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  return <AuthForm register nextPath={returnPath((await searchParams).next)} />;
}
