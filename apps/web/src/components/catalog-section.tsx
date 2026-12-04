'use client';

import { useEffect, useRef, type ReactNode } from 'react';

export function CatalogSection({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const panel = ref.current;
    const page = document.scrollingElement;
    if (!panel || !page) return;

    const reserveScrollSpace = () => {
      const bounds = panel.getBoundingClientRect();
      const spaceAfterPanel = page.scrollHeight - page.scrollTop - bounds.bottom;
      // Keep enough room for the current viewport when a filter shortens the list.
      const height = Math.max(0, Math.ceil(page.clientHeight - bounds.top - spaceAfterPanel));
      const minimum = `${height}px`;
      if (panel.style.minBlockSize !== minimum) panel.style.minBlockSize = minimum;
    };

    reserveScrollSpace();
    window.addEventListener('scroll', reserveScrollSpace, { passive: true });
    window.addEventListener('resize', reserveScrollSpace);
    return () => {
      window.removeEventListener('scroll', reserveScrollSpace);
      window.removeEventListener('resize', reserveScrollSpace);
    };
  }, []);

  return <section className="video-section panel" id="catalog" aria-labelledby="video-section-title" ref={ref}>{children}</section>;
}
