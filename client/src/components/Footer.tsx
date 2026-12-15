import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Logo } from './Logo';
import { SocialLinks } from './SocialLinks';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fa';
import { fetchApps } from '../lib/api';
import { appSupportsLang, localizedName, nativeTier } from '../lib/lang';
import { getPrerenderData } from '../lib/prerender';
import type { MarketplaceApp } from '../types';

/** Catalog category slugs (i18n keys `cat.<slug>.name`); the embedded
 * prerender snapshot overrides this list when present. */
const CATEGORY_SLUGS = ['games', 'tools', 'education', 'admin-tools', 'entertainment', 'assistants', 'music', 'news', 'finance', 'ai', 'web3-defi'];

/** Account routes are private: no prerender shells, no sitemap
 * entries, disallowed in robots.txt. The SPA shell served for them
 * starts as index,follow, so flip the robots meta to noindex while
 * an account route is active (the account pages add their own
 * noindex as well). */
const ACCOUNT_ROUTE = /^\/(ar\/|en\/)?(account|settings|signin)(\/|$)/;

const linkColumnStyle = { display: 'grid', alignContent: 'start', gap: 8 } as const;

export function Footer() {
  const { locale, t, lp } = useI18n();
  const { pathname } = useLocation();
  const robotsFlipped = useRef(false);
  const [fetchedApps, setFetchedApps] = useState<MarketplaceApp[] | null>(null);

  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (!meta) return;
    if (ACCOUNT_ROUTE.test(pathname)) {
      meta.content = 'noindex,nofollow';
      robotsFlipped.current = true;
    } else if (robotsFlipped.current) {
      meta.content = 'index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1';
      robotsFlipped.current = false;
    }
  }, [pathname]);

  const embedded = useMemo(() => getPrerenderData(), []);
  const categorySlugs = useMemo(() => {
    const fromSnapshot = embedded?.categories?.map((cat) => cat.slug).filter(Boolean);
    const slugs = fromSnapshot && fromSnapshot.length ? fromSnapshot : CATEGORY_SLUGS;
    // Thin categories (<5 apps in this locale) stay reachable by URL
    // and browse filters, but leave footer navigation until they grow.
    const pool = embedded?.apps ?? [];
    if (!pool.length || !embedded?.categories?.length) return slugs;
    // Same deterministic order as the prerendered static footer
    // (locale count desc, slug tie-break) so hydration does not
    // reshuffle the columns.
    const countFor = (slug: string) => {
      const cat = embedded.categories?.find((c) => c.slug === slug);
      if (!cat) return Number.MAX_SAFE_INTEGER;
      return pool.filter((app) => app.category === cat.name && appSupportsLang(app, locale)).length;
    };
    return slugs
      .filter((slug) => countFor(slug) >= 5)
      .sort((a, b) => countFor(b) - countFor(a) || a.localeCompare(b));
  }, [embedded, locale]);

  const topApps = useMemo(() => {
    const pool = embedded?.apps ?? fetchedApps ?? [];
    // Mirror prerender.mjs topAppsForLocale exactly (native tier,
    // real review count, slug) so the static footer and the
    // hydrated footer list the same apps in the same order.
    return pool
      .filter((app) => appSupportsLang(app, locale))
      .sort(
        (a, b) =>
          nativeTier(a, locale) - nativeTier(b, locale) ||
          (b.reviewCount || 0) - (a.reviewCount || 0) ||
          a.slug.localeCompare(b.slug),
      )
      .slice(0, 6);
  }, [embedded, fetchedApps, locale]);

  useEffect(() => {
    if (embedded?.apps?.length) return;
    let cancelled = false;
    fetchApps({ lang: locale })
      .then((apps) => {
        if (!cancelled) setFetchedApps(apps);
      })
      .catch(() => {
        /* footer top-apps block simply stays empty */
      });
    return () => {
      cancelled = true;
    };
  }, [embedded, locale]);

  return (
    <footer className="site-footer">
      <div className="container footer-grid">
        <div>
          <Link className="brand footer-brand" to={lp('/')}>
            <Logo className="brand-logo" />
            <span className="brand-text">
              <strong className="brand-names"><span>{t('brand.name')}</span></strong>
              <small>{t('footer.tagline')}</small>
            </span>
          </Link>
          <p>{t('footer.about')}</p>
          <p>
            {t('footer.operator')}{' '}
            <a href="mailto:founder@minibazaar.app">founder@minibazaar.app</a>
          </p>
          <p className="footer-trust-links">
            <Link to={lp('/about')}>{t('footer.aboutLink')}</Link>
            {' · '}
            <Link to={lp('/privacy')}>{t('footer.privacy')}</Link>
            {' · '}
            <Link to={lp('/contact')}>{t('footer.contact')}</Link>
            {' · '}
            <Link to={lp('/rules')}>{t('footer.rules')}</Link>
          </p>
          <p>{t('footer.trustLine')}</p>
          <SocialLinks />
        </div>

        <div>
          <h3>{t('footer.quickAccess')}</h3>
          <Link to={lp('/search')}>{t('footer.discoverAll')}</Link>
          <Link to={lp('/trending')}>{t('nav.trending')}</Link>
          <Link to={lp('/rankings')}>{t('nav.rankings')}</Link>
          <Link to={lp('/compare')}>{t('nav.compare')}</Link>
          <Link to={lp('/finder')}>{t('nav.finder')}</Link>
          <Link to={lp('/trust')}>{t('nav.trustPage')}</Link>
          <Link to={lp('/submit')}>{t('footer.submitNew')}</Link>
          <Link to={lp('/my-apps')}>{t('nav.myApps')}</Link>
          <Link to={lp('/promote')}>{t('footer.promote')}</Link>
          <Link to={lp('/scam-check')}>{t('nav.scamCheck')}</Link>
          <Link to={lp('/audit')}>{t('audit.footerLink')}</Link>
          <Link to={lp('/pricing')}>{t('footer.pricing')}</Link>
          <Link to={`${lp('/rules')}#refunds`}>{t('rules.refundTitle')}</Link>
          <Link to={lp('/guides')}>{t('footer.guides')}</Link>
          <Link to={lp('/guides/what-is-telegram-mini-app')}>{t('guides.whatis.short')}</Link>
          <Link to={lp('/persian-mini-apps')}>{t('hub.persian.short')}</Link>
          <Link to={lp('/arabic-mini-apps')}>{t('hub.arabic.short')}</Link>
          <Link to={lp('/guides/best-islamic-telegram-bots')}>{t('guides.islamic.short')}</Link>
          <Link to={lp('/guides/telegram-translation-bots')}>{t('guides.translate.short')}</Link>
          <Link to={lp('/guides/telegram-video-downloader-bots')}>{t('guides.download.short')}</Link>
          <Link to={lp('/guides/earn-from-telegram-safely')}>{t('guides.earn.short')}</Link>
          <Link to={lp('/guides/build-mini-app')}>{t('guides.build.short')}</Link>
          <Link to={lp('/guides/stars-payments')}>{t('guides.stars.short')}</Link>
          <Link to={lp('/guides/stay-safe')}>{t('guides.safe.short')}</Link>
          <Link to={lp('/guides/best-mini-apps')}>{t('guides.best.short')}</Link>
          <Link to={lp('/guides/best-telegram-games')}>{t('guides.games.short')}</Link>
          <Link to={lp('/guides/best-telegram-finance-apps')}>{t('guides.finance.short')}</Link>
          <Link to={lp('/guides/best-ai-telegram-mini-apps')}>{t('guides.ai.short')}</Link>
          <Link to={lp('/about')}>{t('footer.aboutLink')}</Link>
          <Link to={lp('/privacy')}>{t('footer.privacy')}</Link>
          <Link to={lp('/contact')}>{t('footer.contact')}</Link>
          <Link to={lp('/rules')}>{t('footer.rules')}</Link>
          <a href="https://ko-fi.com/madirax" target="_blank" rel="noopener noreferrer">{t('footer.kofi')}</a>
          <Link to={`${lp('/about')}#supporters`}>{t('footer.supporters')}</Link>
        </div>

        <div>
          <h3>{t('footer.forDevs')}</h3>
          <p>{t('footer.forDevsText')}</p>
          <Link to={lp('/developers')}>{t('developers.title')}</Link>
          <Link className="footer-action" to={lp('/submit')}>{t('footer.startSubmit')}</Link>
        </div>
      </div>

      <div className="container footer-grid">
        <div style={linkColumnStyle}>
          <h3>{t('common.categories')}</h3>
          {categorySlugs.map((slug) => (
            <Link key={slug} to={lp(`/category/${slug}`)}>
              {t(`cat.${slug}.name` as MessageKey)}
            </Link>
          ))}
        </div>

        <div style={linkColumnStyle}>
          <h3>{t('browse.topApps')}</h3>
          {topApps.map((app) => (
            <Link key={app.slug} to={lp(`/app/${app.slug}`)}>
              <bdi>{localizedName(app, locale)}</bdi>
            </Link>
          ))}
          <Link to={lp('/charts')}>{t('nav.charts')}</Link>
        </div>

        <div style={linkColumnStyle}>
          <h3>{t('trust.linkText')}</h3>
          <Link to={lp('/scam-check')}>{t('nav.scamCheck')}</Link>
          <Link to={lp('/trust')}>{t('trust.title')}</Link>
          <Link to={`${lp('/trust')}#promise`}>{t('footer.promise')}</Link>
          <Link to={lp('/charts')}>{t('nav.charts')}</Link>
          <Link to={lp('/trending')}>{t('nav.trending')}</Link>
          <Link to={lp('/rankings')}>{t('nav.rankings')}</Link>
          <Link to={lp('/guides/stay-safe')}>{t('guides.safe.short')}</Link>
          <Link to={lp('/guides/best-mini-apps')}>{t('guides.best.short')}</Link>
        </div>
      </div>

      <div className="container footer-bottom">
        <span className="footer-trust-links">
          <Link to={lp('/about')}>{t('footer.aboutLink')}</Link>
          {' · '}
          <Link to={lp('/privacy')}>{t('footer.privacy')}</Link>
          {' · '}
          <Link to={lp('/contact')}>{t('footer.contact')}</Link>
        </span>
        <span>{t('footer.madeFor')}</span>
        <span>{t('footer.safety')}</span>
        <span className="footer-enzonic">
          <a href="https://enzonic.com" target="_blank" rel="noopener noreferrer">{t('footer.enzonic')}</a>
        </span>
      </div>
    </footer>
  );
}
