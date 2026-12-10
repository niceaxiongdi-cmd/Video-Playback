'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { authPage } from '@/lib/auth-navigation';
import styles from './social.module.css';

export function CommentLogin() {
  const path = usePathname();
  return <div className={styles.commentGate}>
    <div className={styles.fadedComment} aria-hidden="true"><i /><span /><span /></div>
    <div className={styles.commentPrompt}><p>观看详情内容请先登录</p><Link className="button button-primary" href={authPage('/login', `${path}#watch-comments`)}>去登录</Link></div>
  </div>;
}
