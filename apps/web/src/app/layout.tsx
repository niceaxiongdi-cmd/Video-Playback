import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Shell } from '@/components/shell';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'SoraPlay · 发现好看的动画和视频', template: '%s · SoraPlay' },
  description: '发现动画、番剧和原创视频，收藏喜欢的作品。',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>
        <a className="skip-link" href="#main-content">跳转至页面内容</a>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
