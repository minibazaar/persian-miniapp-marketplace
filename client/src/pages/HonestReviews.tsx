import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { GreenCheckBadge } from '../components/AppCard';
import { LoadingState } from '../components/States';
import { useI18n } from '../i18n';
import { fetchApps } from '../lib/api';
import { formatDateLocale } from '../lib/format';
import { HONEST_REVIEWS, honestReviewText } from '../lib/honest-reviews';
import { localizedName } from '../lib/lang';
import { getPrerenderData } from '../lib/prerender';
import type { MarketplaceApp } from '../types';

/**
 * Honest Reviews: short editorial reviews (pros AND cons, dated,
 * unpaid) for selected apps. The review text is editorial and
 * static; the app name, icon and current security badge come
 * from the live catalog so the page never shows stale trust data.
 */
export function HonestReviewsPage() {
  const { t, locale, lp } = useI18n();
  const embeddedApps = useMemo(() => getPrerenderData()?.apps ?? [], []);
  const [apps, setApps] = useState<MarketplaceApp[]>(() => embeddedApps);
  const [loading, setLoading] = useState(() => embeddedApps.length === 0);

  useEffect(() => {
    let cancelled = false;
    fetchApps({ sort: 'top' })
      .then((rows) => {
        if (!cancelled) setApps(rows);
      })
      .catch(() => {
        // Keep the prerender snapshot; reviews still render.
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const bySlug = useMemo(() => new Map(apps.map((app) => [app.slug, app])), [apps]);

  return (
    <main className="container page-main">
      <section className="section-block" aria-labelledby="honest-reviews-page-title">
        <div className="section-heading">
          <div>
            <span className="section-kicker">{t('reviews.kicker')}</span>
            <h1 id="honest-reviews-page-title">{t('reviews.title')}</h1>
          </div>
        </div>
        <p>{t('reviews.intro')}</p>
        <p className="honest-review-disclosure">{t('reviews.editorialNote')}</p>

        {loading && apps.length === 0 ? (
          <LoadingState message={t('common.loading')} />
        ) : (
          <div className="honest-review-list">
            {HONEST_REVIEWS.map((review) => {
              const app = bySlug.get(review.slug);
              const text = honestReviewText(review, locale);
              const name = app ? localizedName(app, locale) : review.slug;
              return (
                <article className="honest-review-full" id={review.slug} key={review.slug}>
                  <header className="honest-review-head">
                    <h2>
                      <Link to={lp(`/app/${review.slug}`)}>{name}</Link>
                    </h2>
                    {app?.security?.greenCheck && <GreenCheckBadge compact />}
                    <span className="honest-review-date">
                      {t('reviews.reviewedOn', { date: formatDateLocale(locale, review.reviewedAt) })}
                    </span>
                  </header>
                  <p className="honest-review-verdict">{text.verdict}</p>
                  <div className="honest-review-columns">
                    <div>
                      <h3>{t('reviews.pros')}</h3>
                      <ul>
                        {text.pros.map((pro) => (
                          <li key={pro}>{pro}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <h3>{t('reviews.cons')}</h3>
                      <ul>
                        {text.cons.map((con) => (
                          <li key={con}>{con}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                  <p>
                    <Link to={lp(`/app/${review.slug}`)}>{t('reviews.viewApp')}</Link>
                  </p>
                </article>
              );
            })}
          </div>
        )}

        <section className="honest-review-method" aria-labelledby="honest-method-title">
          <h2 id="honest-method-title">{t('reviews.methodTitle')}</h2>
          <p>{t('reviews.methodText')}</p>
        </section>
      </section>
    </main>
  );
}
