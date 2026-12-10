import { useEffect, useRef, useState, type ReactNode } from 'react';
import { loadFullCss } from '../lib/loadFullCss';

/**
 * Mounts below-the-fold content only when it approaches the
 * viewport (or after a late fallback), keeping its render/layout
 * cost out of the first-paint main-thread budget. The placeholder
 * reserves height so mounting never shifts visible content.
 */
export function LazyMount({
  children,
  minHeight = 600,
  rootMargin = '120px 0px',
}: {
  children: ReactNode;
  minHeight?: number;
  rootMargin?: string;
}) {
  const [visible, setVisible] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (visible) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setVisible(true);
      },
      { rootMargin },
    );
    observer.observe(el);
    const timer = window.setTimeout(() => setVisible(true), 15000);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [visible, rootMargin]);

  useEffect(() => {
    if (visible) loadFullCss();
  }, [visible]);

  if (!visible) {
    return <div ref={ref} style={{ minHeight }} aria-hidden="true" />;
  }
  return <>{children}</>;
}
