'use client';

import * as Dialog from '@radix-ui/react-dialog';
import { isAdministrator } from '@platform/shared/account-role.js';
import { ArrowUp, ArrowUpRight, Cloud, History, LogIn, LogOut, Menu, Play, Search, Settings, Shield, UploadCloud, UserRound, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { AccountAvatar } from '@/components/account-avatar';
import { MessageMenu } from '@/components/messages';
import { SearchInput } from '@/components/search-input';
import { AccountProvider, useAccount } from '@/lib/account';
import { authPage, needsAccount } from '@/lib/auth-navigation';
import { MessageConnection } from '@/lib/message-connection';
import avatarStyles from './account-avatar.module.css';
import styles from './account-menu.module.css';

const links = [
  { href: '/', label: '首页', section: '' },
  { href: '/?section=series', label: '番剧', section: 'series' },
  { href: '/?section=animation', label: '动画', section: 'animation' },
  { href: '/?section=ranking', label: '排行榜', section: 'ranking' },
] as const;
const reviewLink = { href: '/admin?tab=review', label: '审核视频', section: 'review' };

function scrollToTop() {
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function NavigationLinks({ active, mobile }: { active?: string; mobile?: boolean }) {
  const { user } = useAccount();
  const visibleLinks = isAdministrator(user?.role) ? [...links, reviewLink] : links;
  return <>{visibleLinks.map(({ href, label, section }) => {
    const link = <Link key={href} href={href} scroll={false} onNavigate={scrollToTop} className="nav-link" aria-current={active === section ? 'page' : undefined}>{label}</Link>;
    return mobile ? <Dialog.Close key={href} asChild>{link}</Dialog.Close> : link;
  })}</>;
}

function CurrentNavigation({ mobile }: { mobile?: boolean }) {
  const path = usePathname();
  const params = useSearchParams();
  const active = path === '/' ? params.get('section') ?? '' : undefined;
  return <NavigationLinks active={path === '/admin' && params.get('tab') === 'review' ? reviewLink.section : active} mobile={mobile} />;
}

function Navigation({ mobile }: { mobile?: boolean }) {
  return <nav className={mobile ? 'mobile-navigation' : 'main-navigation'} aria-label="主导航">
    <Suspense fallback={<NavigationLinks mobile={mobile} />}><CurrentNavigation mobile={mobile} /></Suspense>
  </nav>;
}

function BackToTop() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const trackScroll = () => setVisible(window.scrollY > 0);
    trackScroll();
    window.addEventListener('scroll', trackScroll, { passive: true });
    return () => window.removeEventListener('scroll', trackScroll);
  }, []);

  return visible && <button className="icon-button back-to-top" type="button" onClick={scrollToTop} aria-label="回到顶部" title="回到顶部">
    <ArrowUp size={21} aria-hidden="true" />
  </button>;
}

export function Shell({ children }: { children: ReactNode }) {
  return <AccountProvider><MessageConnection><SessionGate>{children}</SessionGate></MessageConnection></AccountProvider>;
}

function SessionGate({ children }: { children: ReactNode }) {
  const { user, loading, error, retry } = useAccount();
  const pathname = usePathname();
  const router = useRouter();
  const publicPage = !needsAccount(pathname);

  useEffect(() => {
    if (publicPage || loading || error || user) return;
    router.replace(authPage('/login', pathname + window.location.search));
  }, [publicPage, loading, error, user, pathname, router]);

  if (publicPage || user) return <Frame>{children}</Frame>;
  return <main id="main-content" className="session-gate">
    {error ? <div className="panel session-status">
      <p role="alert">{error}</p>
      <button type="button" className="button button-primary" onClick={retry}>重试</button>
    </div> : <p role="status">{loading ? '正在验证登录状态…' : '正在前往登录页…'}</p>}
  </main>;
}

function AccountMenu() {
  const { user, logout } = useAccount();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLAnchorElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  async function signOut() {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await logout(); }
    catch (cause) { setError((cause as Error).message); setBusy(false); }
  }

  return <div className={styles.menu} ref={root}
    onPointerEnter={(event) => { if (event.pointerType !== 'touch') setOpen(true); }}
    onPointerLeave={(event) => { if (event.pointerType !== 'touch') setOpen(false); }}
    onBlur={(event) => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}
    onKeyDown={(event) => {
      if (!open || event.key !== 'Escape') return;
      event.preventDefault();
      trigger.current?.focus();
      setOpen(false);
    }}>
    <Link ref={trigger} href={user ? '/profile' : '/login'} className={`avatar-button ${styles.trigger}`}
      aria-label={user ? '打开个人中心' : '登录 SoraPlay'} aria-controls={panelId} aria-expanded={open}
      onFocus={() => setOpen(true)} onClick={() => setOpen(false)}>
      <AccountAvatar className={avatarStyles.header} src={user?.avatarUrl} name={user?.displayName} />
    </Link>
    <nav className={styles.panel} id={panelId} aria-label="账户菜单" hidden={!open}>
      {user && <p className={styles.name}>{user.displayName}</p>}
      <Link className={styles.item} href="/profile" onClick={() => setOpen(false)}><UserRound size={17} aria-hidden="true" />个人中心</Link>
      <Link className={styles.item} href="/profile?tab=account" onClick={() => setOpen(false)}><Settings size={17} aria-hidden="true" />账户设置</Link>
      <Link className={styles.item} href="/profile?tab=history" onClick={() => setOpen(false)}><History size={17} aria-hidden="true" />观看历史</Link>
      {isAdministrator(user?.role) && <Link className={styles.item} href="/admin" onClick={() => setOpen(false)}><Shield size={17} aria-hidden="true" />管理后台</Link>}
      {user ? <div className={styles.session}>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <button className={`${styles.item} ${styles.logout}`} type="button" disabled={busy} onClick={() => void signOut()}>
          <LogOut size={17} aria-hidden="true" />{busy ? '退出中…' : '退出登录'}
        </button>
      </div> : <Link className={styles.item} href="/login" onClick={() => setOpen(false)}><LogIn size={17} aria-hidden="true" />登录</Link>}
    </nav>
  </div>;
}

function Frame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const showHeader = !['/login', '/register', '/forgot-password'].includes(pathname);
  return <>
    {showHeader && <header className="topbar">
      <div className="topbar-inner">
        <Dialog.Root>
          <Dialog.Trigger asChild><button type="button" className="icon-button mobile-menu" aria-label="打开主导航"><Menu size={21} /></button></Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Overlay className="dialog-overlay" />
            <Dialog.Content className="dialog-panel menu-panel">
              <div className="dialog-heading"><Dialog.Title>主导航</Dialog.Title><Dialog.Close className="icon-button" aria-label="关闭"><X size={20} /></Dialog.Close></div>
              <Dialog.Description className="sr-only">浏览平台页面</Dialog.Description>
              <Navigation mobile />
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
        <Link href="/" className="brand" aria-label="SoraPlay 首页">
          <span className="brand-mark" aria-hidden="true"><Cloud size={31} fill="currentColor" /><Play size={10} fill="currentColor" /></span>
          <span>SoraPlay</span>
        </Link>
        <Navigation />
        <form className="top-search" action="/search" role="search">
          <Search size={17} aria-hidden="true" />
          <SearchInput label="搜索视频、昵称或 UID" />
        </form>
        <div className="header-actions">
          <Link className="icon-button mobile-search" href="/search" aria-label="搜索"><Search size={19} /></Link>
          <Link className="header-upload" href="/upload" aria-label="上传视频"><UploadCloud size={18} /><span>上传</span></Link>
          <MessageMenu />
          <AccountMenu />
        </div>
      </div>
    </header>}
    <main id="main-content" className={showHeader ? 'content' : 'content content-without-header'}>
      {children}
      <footer className="footer"><Link href="/">SoraPlay</Link><Link href="/admin">服务状态 <ArrowUpRight size={13} /></Link></footer>
    </main>
    <BackToTop />
  </>;
}
