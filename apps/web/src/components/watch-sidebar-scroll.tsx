'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import styles from './watch-sidebar.module.css';

export function WatchSidebarScroll({ episodes, children }: { episodes: ReactNode; children: ReactNode }) {
  const sidebar = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [canScrollDown, setCanScrollDown] = useState(false);
  const hasRecommendations = Boolean(children);

  useEffect(() => {
    const panel = sidebar.current;
    const box = scroller.current;
    const list = content.current;
    if (!panel) return;
    const intro = panel.closest('.watch-layout')?.querySelector('.watch-intro');
    const fitPanel = () => {
      if (intro) panel.style.setProperty('--watch-sidebar-height', `${intro.getBoundingClientRect().height}px`);
    };
    const updateFade = () => setCanScrollDown(Boolean(box && box.scrollHeight - box.scrollTop - box.clientHeight > 1));
    const resize = new ResizeObserver(() => {
      fitPanel();
      updateFade();
    });
    if (intro) resize.observe(intro);
    if (box) resize.observe(box);
    if (list) resize.observe(list);
    box?.addEventListener('scroll', updateFade, { passive: true });
    fitPanel();
    updateFade();
    return () => {
      resize.disconnect();
      box?.removeEventListener('scroll', updateFade);
    };
  }, [hasRecommendations]);

  return <aside ref={sidebar} className={styles.sidebar} aria-label="选集与相关推荐">
    {episodes}
    {hasRecommendations && <section className={styles.recommendationSection} aria-labelledby="watch-related-title">
      <h2 id="watch-related-title">相关推荐</h2>
      <div ref={scroller} className={styles.scroller} data-more={canScrollDown} tabIndex={0} role="region" aria-label="推荐视频列表">
        <div ref={content} className={styles.content}>{children}</div>
      </div>
    </section>}
  </aside>;
}
