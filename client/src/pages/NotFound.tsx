import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';

/**
 * Real 404 page (improvement pass 13 Dec 2026) instead of the old
 * silent redirect home: tells the visitor the link is wrong, keeps
 * them on useful paths (discover / Finder / Scam Check) and marks
 * itself noindex so soft-404 shells never enter the index.
 */
export function NotFoundPage() {
  const { t, lp } = useI18n();

  useEffect(() => {
    const prevTitle = document.title;
    document.title = `${t('common.notFoundTitle')} | ${t('brand.name')}`;
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex,follow';
    document.head.appendChild(meta);
    return () => {
      document.title = prevTitle;
      meta.remove();
    };
  }, [t]);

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
