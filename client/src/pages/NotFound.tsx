import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';
import { NOINDEX_ROBOTS, setPageMeta } from '../lib/page-meta';

/**
 * Real 404 page (improvement pass 13 Dec 2026) instead of the old
 * silent redirect home: tells the visitor the link is wrong, keeps
 * them on useful paths (discover / Finder / Scam Check) and marks
 * itself noindex so soft-404 shells never enter the index.
 */
export function NotFoundPage() {
  const { t, lp } = useI18n();

  // Central meta stack: single robots tag, no canonical claim, and
  // exact restore of the route baseline on unmount (the old code
  // appended a second robots meta and restored a stale title).
  useEffect(
    () =>
      setPageMeta('not-found', {
        title: `${t('common.notFoundTitle')} | ${t('brand.name')}`,
        robots: NOINDEX_ROBOTS,
        canonical: null,
      }),
    [t],
  );

  return (
    <main className="container page-main">
      <div className="page-heading">
        <h1>{t('common.notFoundTitle')}</h1>
        <p>{t('common.notFoundText')}</p>
      </div>
      <section className="section-block">
        <p className="notfound-actions">
          <Link className="button" to={lp('/')}>{t('common.notFoundHome')}</Link>{' '}
          <Link className="button button-ghost" to={lp('/search')}>{t('nav.discover')}</Link>{' '}
          <Link className="button button-ghost" to={lp('/finder')}>{t('nav.finder')}</Link>{' '}
          <Link className="button button-ghost" to={lp('/scam-check')}>{t('nav.scamCheck')}</Link>
        </p>
      </section>
    </main>
  );
}
