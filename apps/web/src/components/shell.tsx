'use client';

import * as Dialog from '@radix-ui/react-dialog';
import { ArrowUp, ArrowUpRight, Cloud, Menu, Play, Search, UploadCloud, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { AccountProvider, useAccount } from '@/lib/account';
import { mascotArtwork } from '@/lib/catalog';

const links = [
  { href: '/', label: '首页', section: '' },
  { href: '/?section=series', label: '番剧', section: 'series' },
  { href: '/?section=animation', label: '动画', section: 'animation' },
  { href: '/?section=ranking', label: '排行榜', section: 'ranking' },
] as const;

function scrollToTop() {
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function NavigationLinks({ active, mobile }: { active?: string; mobile?: boolean }) {
  return <>{links.map(({ href, label, section }) => {
    const link = <Link key={href} href={href} scroll={false} onNavigate={scrollToTop} className="nav-link" aria-current={active === section ? 'page' : undefined}>{label}</Link>;
    return mobile ? <Dialog.Close key={href} asChild>{link}</Dialog.Close> : link;
  })}</>;
}

function CurrentNavigation({ mobile }: { mobile?: boolean }) {
  const path = usePathname();
  const params = useSearchParams();
  return <NavigationLinks active={path === '/' ? params.get('section') ?? '' : undefined} mobile={mobile} />;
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
  return <AccountProvider><Frame>{children}</Frame></AccountProvider>;
}

function Frame({ children }: { children: ReactNode }) {
  const { user } = useAccount();
  return <>
    <header className="topbar">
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
          <input name="q" type="search" placeholder="搜索视频、番剧或创作者" aria-label="搜索视频、番剧或创作者" />
        </form>
        <div className="header-actions">
          <Link className="icon-button mobile-search" href="/search" aria-label="搜索"><Search size={19} /></Link>
          <Link className="header-upload" href="/upload" aria-label="上传视频"><UploadCloud size={18} /><span>上传</span></Link>
          <Dialog.Root>
            <Dialog.Trigger asChild><button type="button" className="avatar-button" aria-label="账户菜单"><img src={mascotArtwork} alt="" width={40} height={40} /></button></Dialog.Trigger>
            <Dialog.Portal>
              <Dialog.Overlay className="dialog-overlay" />
              <Dialog.Content className="dialog-panel">
                <div className="dialog-heading"><Dialog.Title>{user?.displayName ?? '我的账户'}</Dialog.Title><Dialog.Close className="icon-button" aria-label="关闭"><X size={20} /></Dialog.Close></div>
                <Dialog.Description className="sr-only">访问个人中心和账户设置</Dialog.Description>
                <div className="dialog-actions">
                  <Dialog.Close asChild><Link className="button button-subtle" href="/profile">个人中心</Link></Dialog.Close>
                  <Dialog.Close asChild><Link className="button button-primary" href={user ? '/profile?tab=account' : '/login'}>{user ? '账户设置' : '登录'}</Link></Dialog.Close>
                  {user?.role === 'admin' && <Dialog.Close asChild><Link className="button button-subtle" href="/admin">管理后台</Link></Dialog.Close>}
                </div>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        </div>
      </div>
    </header>
    <main id="main-content" className="content">
      {children}
      <footer className="footer"><Link href="/">SoraPlay</Link><Link href="/admin">服务状态 <ArrowUpRight size={13} /></Link></footer>
    </main>
    <BackToTop />
  </>;
}
