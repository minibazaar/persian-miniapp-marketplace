/**
 * Applies the full stylesheet, which ships as a preload (see the
 * critical-css Vite plugin): the critical inline sheet covers the
 * first viewport, so the full sheet's style recalculation is kept
 * out of the first-paint main-thread budget.
 *
 * It must still land promptly after first paint. The previous
 * schedule (8s after window load, or first scroll/pointer) left
 * every non-critical surface — sign-in form, account/settings,
 * provider buttons, nav-link padding — unstyled or broken for up
 * to ~8 seconds on a direct load (15 Dec audit: "tiny side-by-side
 * sign-in form", "zero-gap header nav"). The sheet is already
 * prefetched, so applying it on the first idle slot after paint
 * costs a style recalc, not a download wait. App.tsx also calls
 * loadFullCss() immediately on any non-home route, so deep links
 * and in-app transitions to lazy pages never render unstyled.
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
  const onFirstUse = () => loadFullCss();
  window.addEventListener('scroll', onFirstUse, { once: true, passive: true });
  window.addEventListener('pointerdown', onFirstUse, { once: true });
  window.addEventListener('keydown', onFirstUse, { once: true });
  // After the shell has painted (double rAF), apply on the first
  // idle slot — capped at 1s so a busy main thread cannot defer
  // the full sheet back into the multi-second range.
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      const idleWindow = window as Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void;
      };
      if (idleWindow.requestIdleCallback) {
        idleWindow.requestIdleCallback(() => loadFullCss(), { timeout: 1000 });
      } else {
        window.setTimeout(loadFullCss, 250);
      }
    });
  });
}
