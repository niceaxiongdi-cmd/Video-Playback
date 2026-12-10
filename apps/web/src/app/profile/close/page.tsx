import type { Metadata } from 'next';
import { CloseAccount } from '@/components/close-account';

export const metadata: Metadata = { title: '注销账号' };

export default function CloseAccountPage() { return <CloseAccount />; }
