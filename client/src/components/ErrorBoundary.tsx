import { Component, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useI18n } from '../i18n';

/**
 * Last-resort guard: a render crash in a page (e.g. a field missing
 * from the prerender snapshot) must never blank the whole main
 * between header and footer. Shows a localized error card with a
 * reload action; navigating to another route resets the boundary.
 */
class Boundary extends Component<
  { children: ReactNode; resetKey: string; title: string; reloadLabel: string },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error) {
    console.error('[MiniBazaar] page render failed', error);
  }

  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.failed) {
      this.setState({ failed: false });
    }
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="container page-main">
        <div className="state-card" role="alert">
          <h2>{this.props.title}</h2>
          <button
            type="button"
            className="button button-primary"
            onClick={() => window.location.reload()}
          >
            {this.props.reloadLabel}
          </button>
        </div>
      </main>
    );
  }
}

export function ErrorBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const { t } = useI18n();
  return (
    <Boundary resetKey={pathname} title={t('state.errorTitle')} reloadLabel={t('state.retry')}>
      {children}
    </Boundary>
  );
}
