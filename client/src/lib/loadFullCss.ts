/**
 * Applies the full stylesheet, which ships as a preload (see the
 * critical-css Vite plugin): the critical inline sheet covers the
 * first viewport, so the full sheet's style recalculation is kept
 * out of the first-paint main-thread budget and applied on idle,
 * on scroll-approach (LazyMount), or after a few seconds.
 */
let applied = false;

export function loadFullCss(): void {
  if (applied) return;
  applied = true;
  const link = document.getElementById('mb-full-css');
  if (link instanceof HTMLLinkElement) {
    link.rel = 'stylesheet';
  }
}

export function scheduleFullCss(): void {
  // Apply on first scroll/interaction (below-fold styles needed
  // then), on LazyMount, or after a late idle fallback — never in
  // the first-paint main-thread budget.
  const onFirstUse = () => loadFullCss();
  window.addEventListener('scroll', onFirstUse, { once: true, passive: true });
  window.addEventListener('pointerdown', onFirstUse, { once: true });
  const idle = (cb: () => void) => {
    window.setTimeout(() => {
      if ('requestIdleCallback' in window) {
        window.requestIdleCallback(cb, { timeout: 3000 });
      } else {
        cb();
      }
    }, 8000);
  };
  if (document.readyState === 'complete') {
    idle(loadFullCss);
  } else {
    window.addEventListener('load', () => idle(loadFullCss), { once: true });
  }
}
