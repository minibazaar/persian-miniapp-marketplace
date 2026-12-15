import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppCard } from '../components/AppCard';
import { ErrorState, LoadingState } from '../components/States';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/fa';
import { fetchApps, fetchCategories } from '../lib/api';
import { byTrustScore } from '../lib/catalog';
import { formatDateLocale, formatNumber } from '../lib/format';
import { appSupportsLang, filterAppsByLang, localizedShort, nativeTier } from '../lib/lang';
import { setPageMeta } from '../lib/page-meta';
import type { CategorySummary, MarketplaceApp } from '../types';

type GuideSlug = 'whatis' | 'build' | 'stars' | 'safe' | 'best' | 'games' | 'adminbots' | 'utility' | 'finance' | 'ai' | 'islamic' | 'download' | 'translate' | 'earn';

interface GuideSection {
  h: string;
  paras?: string[];
  list?: string[];
  ordered?: boolean;
  after?: string[];
}

interface GuideDef {
  slug: GuideSlug;
  path: string;
  sections: GuideSection[];
  faqCount: number;
  ctaTo: string;
  ctaKey: MessageKey;
  nextLinks: { to: string; labelKey: MessageKey }[];
  /** ISO date the editorial team last reviewed this guide. */
  reviewedAt: string;
  /** Factual sources behind the guide (official docs / catalog). */
  sources: { label: string; href: string }[];
  /** True when rankings come from the live catalog (source note shown). */
  catalogSourced?: boolean;
}

const TELEGRAM_WEBAPPS_SOURCE = {
  label: 'Telegram Mini Apps documentation',
  href: 'https://core.telegram.org/bots/webapps',
};
const TELEGRAM_BOTS_SOURCE = {
  label: 'Telegram Bots documentation',
  href: 'https://core.telegram.org/bots',
};
const TELEGRAM_STARS_SOURCE = {
  label: 'Telegram Stars payments documentation',
  href: 'https://core.telegram.org/bots/payments-stars',
};
const GUIDE_REVIEWED_AT = '2026-12-11';

const GUIDE_DEFS: GuideDef[] = [
  {
    slug: 'whatis',
    path: '/guides/what-is-telegram-mini-app',
    reviewedAt: GUIDE_REVIEWED_AT,
    sources: [TELEGRAM_WEBAPPS_SOURCE, TELEGRAM_BOTS_SOURCE],
    sections: [
      { h: 's1h', paras: ['s1p1', 's1p2'] },
      { h: 's2h', paras: ['s2p1'], list: ['s2l1', 's2l2', 's2l3', 's2l4'], ordered: true },
      { h: 's3h', paras: ['s3p1', 's3p2'] },
      { h: 's4h', list: ['s4l1', 's4l2', 's4l3', 's4l4', 's4l5'], ordered: true },
      { h: 's5h', paras: ['s5p1', 's5p2'] },
      { h: 's6h', paras: ['s6p1'], list: ['s6l1', 's6l2', 's6l3', 's6l4', 's6l5'], after: ['s6p2'] },
    ],
    faqCount: 6,
    ctaTo: '/guides/best-mini-apps',
    ctaKey: 'guides.best.short',
    nextLinks: [
      { to: '/guides/best-telegram-games', labelKey: 'guides.games.short' },
      { to: '/persian-mini-apps', labelKey: 'hub.persian.short' },
      { to: '/guides/stay-safe', labelKey: 'guides.safe.short' },
      { to: '/scam-check', labelKey: 'nav.scamCheck' },
    ],
  },
  {
    slug: 'build',
    path: '/guides/build-mini-app',
    reviewedAt: GUIDE_REVIEWED_AT,
    sources: [TELEGRAM_WEBAPPS_SOURCE, TELEGRAM_BOTS_SOURCE],
    sections: [
      { h: 's1h', paras: ['s1p1'], list: ['s1l1', 's1l2', 's1l3', 's1l4'] },
      { h: 's2h', paras: ['s2p1'], list: ['s2l1', 's2l2', 's2l3', 's2l4'], ordered: true },
      { h: 's3h', paras: ['s3p1', 's3p2', 's3p3'] },
      { h: 's4h', paras: ['s4p1', 's4p2'] },
      { h: 's5h', paras: ['s5p1', 's5p2'] },
      { h: 's6h', paras: ['s6p1', 's6p2'] },
      { h: 's7h', paras: ['s7p1', 's7p2'] },
      { h: 's8h', paras: ['s8p1', 's8p2'] },
    ],
    faqCount: 5,
    ctaTo: '/submit',
    ctaKey: 'footer.submitNew',
    nextLinks: [
      { to: '/guides/stars-payments', labelKey: 'guides.stars.short' },
      { to: '/audit', labelKey: 'audit.footerLink' },
      { to: '/promote', labelKey: 'footer.promote' },
    ],
  },
  {
    slug: 'stars',
    path: '/guides/stars-payments',
    reviewedAt: GUIDE_REVIEWED_AT,
    sources: [TELEGRAM_STARS_SOURCE],
    sections: [
      { h: 's1h', paras: ['s1p1', 's1p2'] },
      { h: 's2h', paras: ['s2p1', 's2p2'] },
      { h: 's3h', paras: ['s3p1', 's3p2'] },
      { h: 's4h', paras: ['s4p1', 's4p2'] },
      { h: 's5h', list: ['s5l1', 's5l2', 's5l3'] },
      { h: 's6h', paras: ['s6p1', 's6p2'] },
    ],
    faqCount: 5,
    ctaTo: '/promote',
    ctaKey: 'footer.promote',
    nextLinks: [
      { to: '/guides/build-mini-app', labelKey: 'guides.build.short' },
      { to: '/guides/stay-safe', labelKey: 'guides.safe.short' },
      { to: '/scam-check', labelKey: 'nav.scamCheck' },
    ],
  },
  {
    slug: 'safe',
    path: '/guides/stay-safe',
    reviewedAt: GUIDE_REVIEWED_AT,
    sources: [TELEGRAM_WEBAPPS_SOURCE, { label: 'MiniBazaar trust methodology', href: '/trust' }],
    sections: [
      { h: 's1h', list: ['s1l1', 's1l2', 's1l3', 's1l4', 's1l5', 's1l6', 's1l7', 's1l8', 's1l9', 's1l10'], ordered: true },
      { h: 's2h', list: ['s2l1', 's2l2', 's2l3', 's2l4', 's2l5'], ordered: true },
      { h: 's3h', paras: ['s3p1', 's3p2'] },
      { h: 's4h', list: ['s4l1', 's4l2', 's4l3', 's4l4', 's4l5'], ordered: true },
      { h: 's5h', paras: ['s5p1', 's5p2'] },
    ],
    faqCount: 5,
    ctaTo: '/scam-check',
    ctaKey: 'nav.scamCheck',
    nextLinks: [
      { to: '/guides/best-mini-apps', labelKey: 'guides.best.short' },
      { to: '/audit', labelKey: 'audit.footerLink' },
      { to: '/guides/stars-payments', labelKey: 'guides.stars.short' },
    ],
  },

  /* Arabic SEO guides (13 Dec 2026): Islamic bots, video-download
   * safety, translation bots, earning-from-Telegram risks. */
  {
    slug: 'islamic',
    path: '/guides/best-islamic-telegram-bots',
    reviewedAt: '2026-12-13',
    sources: [TELEGRAM_BOTS_SOURCE],
    catalogSourced: true,
    sections: [1, 2, 3, 4].map((n) => ({ h: `s${n}Title`, paras: [`s${n}P1`, `s${n}P2`] })),
    faqCount: 5,
    ctaTo: '/arabic-mini-apps',
    ctaKey: 'hub.arabic.ctaButton',
    nextLinks: [
      { to: '/arabic-mini-apps', labelKey: 'hub.arabic.short' },
      { to: '/guides/telegram-translation-bots', labelKey: 'guides.translate.short' },
      { to: '/guides/stay-safe', labelKey: 'guides.safe.short' },
      { to: '/scam-check', labelKey: 'nav.scamCheck' },
    ],
  },
  {
    slug: 'download',
    path: '/guides/telegram-video-downloader-bots',
    reviewedAt: '2026-12-13',
    sources: [TELEGRAM_BOTS_SOURCE],
    sections: [1, 2, 3, 4].map((n) => ({ h: `s${n}Title`, paras: [`s${n}P1`, `s${n}P2`] })),
    faqCount: 5,
    ctaTo: '/arabic-mini-apps',
    ctaKey: 'hub.arabic.ctaButton',
    nextLinks: [
      { to: '/guides/stay-safe', labelKey: 'guides.safe.short' },
      { to: '/guides/best-telegram-utility-bots', labelKey: 'guides.utility.short' },
      { to: '/arabic-mini-apps', labelKey: 'hub.arabic.short' },
      { to: '/scam-check', labelKey: 'nav.scamCheck' },
    ],
  },
  {
    slug: 'translate',
    path: '/guides/telegram-translation-bots',
    reviewedAt: '2026-12-13',
    sources: [TELEGRAM_BOTS_SOURCE],
    catalogSourced: true,
    sections: [1, 2, 3, 4].map((n) => ({ h: `s${n}Title`, paras: [`s${n}P1`, `s${n}P2`] })),
    faqCount: 5,
    ctaTo: '/arabic-mini-apps',
    ctaKey: 'hub.arabic.ctaButton',
    nextLinks: [
      { to: '/arabic-mini-apps', labelKey: 'hub.arabic.short' },
      { to: '/guides/best-islamic-telegram-bots', labelKey: 'guides.islamic.short' },
      { to: '/guides/best-telegram-utility-bots', labelKey: 'guides.utility.short' },
      { to: '/scam-check', labelKey: 'nav.scamCheck' },
    ],
  },
  {
    slug: 'earn',
    path: '/guides/earn-from-telegram-safely',
    reviewedAt: '2026-12-13',
    sources: [TELEGRAM_BOTS_SOURCE, { label: 'MiniBazaar trust methodology', href: '/trust' }],
    sections: [1, 2, 3, 4].map((n) => ({ h: `s${n}Title`, paras: [`s${n}P1`, `s${n}P2`] })),
    faqCount: 5,
    ctaTo: '/arabic-mini-apps',
    ctaKey: 'hub.arabic.ctaButton',
    nextLinks: [
      { to: '/guides/stay-safe', labelKey: 'guides.safe.short' },
      { to: '/guides/build-mini-app', labelKey: 'guides.build.short' },
      { to: '/arabic-mini-apps', labelKey: 'hub.arabic.short' },
      { to: '/scam-check', labelKey: 'nav.scamCheck' },
    ],
  },
];

const BEST_DEF: GuideDef = {
  slug: 'best',
  path: '/guides/best-mini-apps',
  reviewedAt: GUIDE_REVIEWED_AT,
  sources: [],
  catalogSourced: true,
  sections: [],
  faqCount: 5,
  ctaTo: '/submit',
  ctaKey: 'footer.submitNew',
  nextLinks: [
    { to: '/guides/best-telegram-games', labelKey: 'guides.games.short' },
    { to: '/persian-mini-apps', labelKey: 'hub.persian.short' },
    { to: '/guides/stay-safe', labelKey: 'guides.safe.short' },
    { to: '/scam-check', labelKey: 'nav.scamCheck' },
  ],
};

const GAMES_DEF: GuideDef = {
  slug: 'games',
  path: '/guides/best-telegram-games',
  reviewedAt: GUIDE_REVIEWED_AT,
  sources: [],
  catalogSourced: true,
  sections: [],
  faqCount: 5,
  ctaTo: '/category/games',
  ctaKey: 'guides.games.ctaButton',
  nextLinks: [
    { to: '/guides/best-mini-apps', labelKey: 'guides.best.short' },
    { to: '/persian-mini-apps', labelKey: 'hub.persian.short' },
    { to: '/guides/stay-safe', labelKey: 'guides.safe.short' },
    { to: '/scam-check', labelKey: 'nav.scamCheck' },
  ],
};

const ADMINBOTS_DEF: GuideDef = {
  slug: 'adminbots',
  path: '/guides/telegram-group-admin-bots',
  reviewedAt: GUIDE_REVIEWED_AT,
  sources: [],
  catalogSourced: true,
  sections: [],
  faqCount: 5,
  ctaTo: '/category/admin-tools',
  ctaKey: 'guides.adminbots.ctaButton',
  nextLinks: [
    { to: '/guides/best-telegram-utility-bots', labelKey: 'guides.utility.short' },
    { to: '/guides/best-mini-apps', labelKey: 'guides.best.short' },
    { to: '/guides/stay-safe', labelKey: 'guides.safe.short' },
    { to: '/scam-check', labelKey: 'nav.scamCheck' },
  ],
};

const UTILITY_DEF: GuideDef = {
  slug: 'utility',
  path: '/guides/best-telegram-utility-bots',
  reviewedAt: GUIDE_REVIEWED_AT,
  sources: [],
  catalogSourced: true,
  sections: [],
  faqCount: 5,
  ctaTo: '/category/tools',
  ctaKey: 'guides.utility.ctaButton',
  nextLinks: [
    { to: '/guides/telegram-group-admin-bots', labelKey: 'guides.adminbots.short' },
    { to: '/guides/best-mini-apps', labelKey: 'guides.best.short' },
    { to: '/persian-mini-apps', labelKey: 'hub.persian.short' },
    { to: '/scam-check', labelKey: 'nav.scamCheck' },
  ],
};

const FINANCE_DEF: GuideDef = {
  slug: 'finance',
  path: '/guides/best-telegram-finance-apps',
  reviewedAt: GUIDE_REVIEWED_AT,
  sources: [],
  catalogSourced: true,
  sections: [],
  faqCount: 5,
  ctaTo: '/category/finance',
  ctaKey: 'guides.finance.ctaButton',
  nextLinks: [
    { to: '/guides/best-ai-telegram-mini-apps', labelKey: 'guides.ai.short' },
    { to: '/guides/stars-payments', labelKey: 'guides.stars.short' },
    { to: '/guides/stay-safe', labelKey: 'guides.safe.short' },
    { to: '/scam-check', labelKey: 'nav.scamCheck' },
  ],
};

const AI_DEF: GuideDef = {
  slug: 'ai',
  path: '/guides/best-ai-telegram-mini-apps',
  reviewedAt: GUIDE_REVIEWED_AT,
  sources: [],
  catalogSourced: true,
  sections: [],
  faqCount: 5,
  ctaTo: '/category/ai',
  ctaKey: 'guides.ai.ctaButton',
  nextLinks: [
    { to: '/guides/best-telegram-finance-apps', labelKey: 'guides.finance.short' },
    { to: '/guides/best-telegram-utility-bots', labelKey: 'guides.utility.short' },
    { to: '/guides/best-mini-apps', labelKey: 'guides.best.short' },
    { to: '/scam-check', labelKey: 'nav.scamCheck' },
  ],
};

const ALL_GUIDES: GuideDef[] = [...GUIDE_DEFS, BEST_DEF, GAMES_DEF, ADMINBOTS_DEF, UTILITY_DEF, FINANCE_DEF, AI_DEF];

function gk(slug: GuideSlug, suffix: string): MessageKey {
  return `guides.${slug}.${suffix}` as MessageKey;
}

function usePageMeta(titleKey: MessageKey, descKey: MessageKey) {
  const { t, locale } = useI18n();
  // Central meta stack: og/twitter mirror the guide title/desc and
  // unmount restores the route baseline exactly.
  useEffect(
    () => setPageMeta('guide', { title: t(titleKey), description: t(descKey) }),
    [t, locale, titleKey, descKey],
  );
}


/**
 * Editorial metadata for a guide: author line, last-reviewed date,
 * sources behind factual claims, and Article JSON-LD with
 * dateModified. Rankings sourced from the live catalog say so.
 */
function GuideMeta({ def }: { def: GuideDef }) {
  const { t, locale, lp } = useI18n();
  useEffect(() => {
    const script = document.createElement('script');
    script.type = 'application/ld+json';
    script.dataset.guideMeta = def.slug;
    script.textContent = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: t(gk(def.slug, 'title')),
      author: { '@type': 'Organization', name: t('guides.meta.author') },
      dateModified: def.reviewedAt,
      inLanguage: locale,
      mainEntityOfPage: `https://minibazaar.app${lp(def.path)}`,
    });
    document.head.appendChild(script);
    return () => {
      script.remove();
    };
  }, [def, locale, lp, t]);
  return (
    <div className="guide-meta">
      <p className="guide-meta-line">
        <span>{t('guides.meta.author')}</span>
        <span aria-hidden="true"> · </span>
        <span>{t('guides.meta.reviewedOn', { date: formatDateLocale(locale, def.reviewedAt) })}</span>
      </p>
      {def.catalogSourced && <p className="guide-meta-note">{t('guides.meta.catalogSource')}</p>}
      {def.sources.length > 0 && (
        <p className="guide-meta-sources">
          <strong>{t('guides.meta.sources')}:</strong>{' '}
          {def.sources.map((source, index) => (
            <span key={source.href}>
              {index > 0 && <span aria-hidden="true"> · </span>}
              {source.href.startsWith('/') ? (
                <Link to={lp(source.href)}>{source.label}</Link>
              ) : (
                <a href={source.href} target="_blank" rel="noopener noreferrer">
                  {source.label}
                </a>
              )}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

function GuideBreadcrumb({ currentKey }: { currentKey: MessageKey }) {
  const { t, lp } = useI18n();
  return (
    <nav className="guide-breadcrumb" aria-label={t('guides.common.breadcrumbGuides')}>
      <Link to={lp('/')}>{t('brand.name')}</Link>
      <span aria-hidden="true"> › </span>
      <Link to={lp('/guides')}>{t('guides.common.breadcrumbGuides')}</Link>
      <span aria-hidden="true"> › </span>
      <span aria-current="page">{t(currentKey)}</span>
    </nav>
  );
}

function GuideFaq({ slug, count }: { slug: GuideSlug; count: number }) {
  const { t } = useI18n();
  return (
    <section className="guide-section seo-faq" aria-labelledby={`guide-faq-${slug}`}>
      <h2 id={`guide-faq-${slug}`}>{t('guides.common.faqTitle')}</h2>
      {Array.from({ length: count }, (_, i) => i + 1).map((n) => (
        <details className="faq-item" key={n}>
          <summary>{t(gk(slug, `faq${n}Q`))}</summary>
          <p>{t(gk(slug, `faq${n}A`))}</p>
        </details>
      ))}
    </section>
  );
}

function RelatedGuides({ current }: { current: GuideSlug }) {
  const { t, lp } = useI18n();
  return (
    <section className="guide-section" aria-labelledby="guide-related-title">
      <h2 id="guide-related-title">{t('guides.common.relatedTitle')}</h2>
      <div className="guide-cards">
        {ALL_GUIDES.filter((guide) => guide.slug !== current).map((guide) => (
          <Link className="guide-card" key={guide.slug} to={lp(guide.path)}>
            <strong>{t(gk(guide.slug, 'short'))}</strong>
            <span>{t('guides.index.cardCta')}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

function GuideCta({ def }: { def: GuideDef }) {
  const { t, lp } = useI18n();
  return (
    <section className="audit-hero-card audit-final-cta guide-cta">
      <h2>{t(gk(def.slug, 'ctaTitle'))}</h2>
      <p>{t(gk(def.slug, 'ctaText'))}</p>
      <div className="guide-cta-actions">
        <Link className="button button-primary" to={lp(def.ctaTo)}>
          {t(def.ctaKey)}
        </Link>
        {def.nextLinks.map((link) => (
          <Link className="button button-secondary" key={link.to} to={lp(link.to)}>
            {t(link.labelKey)}
          </Link>
        ))}
      </div>
    </section>
  );
}


/* Curated catalog lists for the Islamic / translation guides: real
 * Arabic-supporting catalog apps only, in trust order, never padded. */
const GUIDE_APP_SLUGS: Partial<Record<GuideSlug, string[]>> = {
  islamic: [
    'hisnulmuslimbot', 'readquran-bot', 'alfurqanrobot', 'audioquranbot', 'mp3quranbot',
    'quran63bot', 'bismillahbot', 'adhkar-bot', 'tasbeehbot', 'global-prayer-bot',
    'alaa-salah-bot', 'muadzinbot', 'bukharibot', 'whatsurahbot',
  ],
  translate: [
    'world-translate-bot', 'translatebot', 'texifybot', 'learn-lang-bot', 'memo-card-bot',
    'quizzy-chatbot', 'arabicgrammarbot', 'nahwbot', 'learnarabicbot', 'arabicbookbot',
  ],
};

function GuideCatalogList({ slug }: { slug: GuideSlug }) {
  const { t, locale } = useI18n();
  const { apps, loading, error } = useCatalog();
  const slugs = GUIDE_APP_SLUGS[slug] ?? [];
  const listed = useMemo(
    () => apps.filter((app) => slugs.includes(app.slug)).sort(byTrustScore(locale)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [apps, locale, slug],
  );
  if (loading || error || listed.length === 0) return null;
  return (
    <section className="section-block" aria-labelledby={`${slug}-list-title`}>
      <div className="section-heading">
        <div>
          <span className="section-kicker">{t(gk(slug, 'kicker'))}</span>
          <h2 id={`${slug}-list-title`}>{t(gk(slug, 'listTitle'))}</h2>
        </div>
      </div>
      <div className="app-grid">
        {listed.map((app) => (
          <div className="guide-rank-wrap" key={app.id}>
            {isPaid(app) && <span className="paid-chip">{t('guides.common.paidLabel')}</span>}
            <AppCard app={app} featured={isPaid(app)} />
            <p className="guide-app-oneliner">{guideOneLiner(app, locale) || t('detail.summaryNotLocalized')}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

export function GuideArticlePage({ slug }: { slug: 'whatis' | 'build' | 'stars' | 'safe' | 'islamic' | 'download' | 'translate' | 'earn' }) {
  const { t } = useI18n();
  const def = GUIDE_DEFS.find((guide) => guide.slug === slug) as GuideDef;
  usePageMeta(gk(slug, 'metaTitle'), gk(slug, 'metaDesc'));
  return (
    <main className="container page-main guide-page">
      <GuideBreadcrumb currentKey={gk(slug, 'short')} />
      <div className="page-heading narrow">
        <span className="section-kicker">{t(gk(slug, 'kicker'))}</span>
        <h1>{t(gk(slug, 'title'))}</h1>
        <p>{t(gk(slug, 'subtitle'))}</p>
      </div>
      <GuideMeta def={def} />

      <article className="guide-article">
        <p>{t(gk(slug, 'intro1'))}</p>
        <p>{t(gk(slug, 'intro2'))}</p>
        {def.sections.map((section) => (
          <section className="guide-section" key={section.h} aria-labelledby={`guide-${slug}-${section.h}`}>
            <h2 id={`guide-${slug}-${section.h}`}>{t(gk(slug, section.h))}</h2>
            {section.paras?.map((para) => (
              <p key={para}>{t(gk(slug, para))}</p>
            ))}
            {section.list &&
              (section.ordered ? (
                <ol className="guide-list">
                  {section.list.map((item) => (
                    <li key={item}>{t(gk(slug, item))}</li>
                  ))}
                </ol>
              ) : (
                <ul className="guide-list">
                  {section.list.map((item) => (
                    <li key={item}>{t(gk(slug, item))}</li>
                  ))}
                </ul>
              ))}
            {section.after?.map((para) => (
              <p key={para}>{t(gk(slug, para))}</p>
            ))}
            {slug === 'build' && section.h === 's1h' && <p>{t(gk(slug, 's1p2'))}</p>}
            {slug === 'build' && section.h === 's2h' && <p>{t(gk(slug, 's2p2'))}</p>}
            {slug === 'stars' && section.h === 's5h' && <p>{t(gk(slug, 's5p1'))}</p>}
          </section>
        ))}
      </article>

      {GUIDE_APP_SLUGS[slug] && <GuideCatalogList slug={slug} />}
      <GuideFaq slug={slug} count={def.faqCount} />
      <RelatedGuides current={slug} />
      <GuideCta def={def} />
    </main>
  );
}

export function GuidesIndexPage() {
  const { t, lp } = useI18n();
  usePageMeta('guides.index.metaTitle', 'guides.index.metaDesc');
  return (
    <main className="container page-main guide-page">
      <nav className="guide-breadcrumb" aria-label={t('guides.common.breadcrumbGuides')}>
        <Link to={lp('/')}>{t('brand.name')}</Link>
        <span aria-hidden="true"> › </span>
        <span aria-current="page">{t('guides.common.breadcrumbGuides')}</span>
      </nav>
      <div className="page-heading narrow">
        <span className="section-kicker">{t('guides.index.kicker')}</span>
        <h1>{t('guides.index.title')}</h1>
        <p>{t('guides.index.subtitle')}</p>
      </div>
      <div className="guide-cards guide-cards-large">
        {ALL_GUIDES.map((guide) => (
          <Link className="guide-card" key={guide.slug} to={lp(guide.path)}>
            <span className="section-kicker">{t(gk(guide.slug, 'kicker'))}</span>
            <strong>{t(gk(guide.slug, 'title'))}</strong>
            <p>{t(gk(guide.slug, 'subtitle'))}</p>
            <span>{t('guides.index.cardCta')}</span>
          </Link>
        ))}
        <Link className="guide-card" to={lp('/persian-mini-apps')}>
          <span className="section-kicker">{t('hub.persian.kicker')}</span>
          <strong>{t('hub.persian.title')}</strong>
          <p>{t('hub.persian.subtitle')}</p>
          <span>{t('guides.index.cardCta')}</span>
        </Link>
        <Link className="guide-card" to={lp('/arabic-mini-apps')}>
          <span className="section-kicker">{t('hub.arabic.kicker')}</span>
          <strong>{t('hub.arabic.title')}</strong>
          <p>{t('hub.arabic.subtitle')}</p>
          <span>{t('guides.index.cardCta')}</span>
        </Link>
      </div>
    </main>
  );
}

function rankScore(app: MarketplaceApp): number {
  return (app.verified ? 1000 : 0) + (app.reviewAverage || 0) * 100 + app.reviewCount;
}

function isPaid(app: MarketplaceApp): boolean {
  const now = Date.now();
  const active = (until: string | null | undefined) => Boolean(until && Date.parse(until) > now);
  return (app.featured && active(app.featuredUntil)) || active(app.heroUntil) || active(app.categoryTopUntil);
}

export function BestMiniAppsPage() {
  const { t, lp, locale, categoryName, errorMessage } = useI18n();
  usePageMeta('guides.best.metaTitle', 'guides.best.metaDesc');
  const [apps, setApps] = useState<MarketplaceApp[]>([]);
  const [categories, setCategories] = useState<CategorySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    Promise.all([fetchApps({ sort: 'top' }), fetchCategories(false)])
      .then(([appRows, categoryRows]) => {
        if (cancelled) return;
        setApps(appRows);
        setCategories(categoryRows);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err, 'home.loadError'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey]);

  const ranked = useMemo(
    () => filterAppsByLang(apps, locale).sort((a, b) => rankScore(b) - rankScore(a)),
    [apps, locale],
  );
  const topOverall = ranked.slice(0, 8);

  return (
    <main className="container page-main guide-page">
      <GuideBreadcrumb currentKey="guides.best.short" />
      <div className="page-heading narrow">
        <span className="section-kicker">{t('guides.best.kicker')}</span>
        <h1>{t('guides.best.title')}</h1>
        <p>{t('guides.best.subtitle')}</p>
      </div>
      <GuideMeta def={BEST_DEF} />

      <article className="guide-article">
        <p>{t('guides.best.intro1')}</p>
        <p>{t('guides.best.intro2')}</p>
        <section className="guide-section" aria-labelledby="best-method-title">
          <h2 id="best-method-title">{t('guides.best.methodTitle')}</h2>
          <p>{t('guides.best.methodP')}</p>
        </section>
      </article>

      {loading && <LoadingState message={t('home.loading')} />}
      {!loading && error && <ErrorState message={error} onRetry={() => setReloadKey((key) => key + 1)} />}

      {!loading && !error && (
        <>
          <section className="section-block" aria-labelledby="best-top-title">
            <div className="section-heading">
              <div>
                <span className="section-kicker">{t('guides.best.kicker')}</span>
                <h2 id="best-top-title">{t('guides.common.topOverall')}</h2>
              </div>
            </div>
            <div className="app-grid">
              {topOverall.map((app) => (
                <div className="guide-rank-wrap" key={app.id}>
                  {isPaid(app) && <span className="paid-chip">{t('guides.common.paidLabel')}</span>}
                  <AppCard app={app} featured={isPaid(app)} />
                </div>
              ))}
            </div>
          </section>

          <section className="section-block" aria-labelledby="best-by-category-title">
            <div className="section-heading">
              <div>
                <span className="section-kicker">{t('guides.best.kicker')}</span>
                <h2 id="best-by-category-title">{t('guides.common.byCategory')}</h2>
              </div>
            </div>
            {categories.map((category) => {
              const list = ranked.filter((app) => app.category === category.name).slice(0, 3);
              if (!list.length) return null;
              return (
                <div className="guide-category-block" key={category.slug}>
                  <h3>
                    <Link to={lp(`/category/${category.slug}`)}>{categoryName(category.slug, category.name)}</Link>
                  </h3>
                  <div className="app-grid">
                    {list.map((app) => (
                      <div className="guide-rank-wrap" key={app.id}>
                        {isPaid(app) && <span className="paid-chip">{t('guides.common.paidLabel')}</span>}
                        <AppCard app={app} featured={isPaid(app)} />
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </section>
        </>
      )}

      <article className="guide-article">
        <section className="guide-section" aria-labelledby="best-picks-title">
          <h2 id="best-picks-title">{t('guides.best.picksTitle')}</h2>
          <p>{t('guides.best.picksP1')}</p>
          <p>{t('guides.best.picksP2')}</p>
        </section>
        <section className="guide-section" aria-labelledby="best-choose-title">
          <h2 id="best-choose-title">{t('guides.best.chooseTitle')}</h2>
          <p>{t('guides.best.chooseP')}</p>
        </section>
      </article>

      <GuideFaq slug="best" count={BEST_DEF.faqCount} />
      <RelatedGuides current="best" />
      <GuideCta def={BEST_DEF} />
    </main>
  );
}

export function GamesGuidePage() {
  const { t, lp, locale, errorMessage } = useI18n();
  usePageMeta('guides.games.metaTitle', 'guides.games.metaDesc');
  const [apps, setApps] = useState<MarketplaceApp[]>([]);
  const [categories, setCategories] = useState<CategorySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    Promise.all([fetchApps({ sort: 'top' }), fetchCategories(false)])
      .then(([appRows, categoryRows]) => {
        if (cancelled) return;
        setApps(appRows);
        setCategories(categoryRows);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err, 'home.loadError'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey]);

  const games = useMemo(() => {
    const gamesName = categories.find((category) => category.slug === 'games')?.name;
    return filterAppsByLang(apps, locale)
      .filter((app) => app.category === gamesName)
      .sort((a, b) => rankScore(b) - rankScore(a));
  }, [apps, categories, locale]);

  return (
    <main className="container page-main guide-page">
      <GuideBreadcrumb currentKey="guides.games.short" />
      <div className="page-heading narrow">
        <span className="section-kicker">{t('guides.games.kicker')}</span>
        <h1>{t('guides.games.title')}</h1>
        <p>{t('guides.games.subtitle')}</p>
      </div>
      <GuideMeta def={GAMES_DEF} />

      <article className="guide-article">
        <p>{t('guides.games.intro1')}</p>
        <p>{t('guides.games.intro2')}</p>
        <section className="guide-section" aria-labelledby="games-method-title">
          <h2 id="games-method-title">{t('guides.games.methodTitle')}</h2>
          <p>{t('guides.games.methodP')}</p>
        </section>
      </article>

      {loading && <LoadingState message={t('home.loading')} />}
      {!loading && error && <ErrorState message={error} onRetry={() => setReloadKey((key) => key + 1)} />}

      {!loading && !error && (
        <section className="section-block" aria-labelledby="games-list-title">
          <div className="section-heading">
            <div>
              <span className="section-kicker">{t('guides.games.kicker')}</span>
              <h2 id="games-list-title">{t('guides.games.listTitle')}</h2>
            </div>
          </div>
          <div className="app-grid">
            {games.slice(0, 12).map((app) => (
              <div className="guide-rank-wrap" key={app.id}>
                {isPaid(app) && <span className="paid-chip">{t('guides.common.paidLabel')}</span>}
                <AppCard app={app} featured={isPaid(app)} />
              </div>
            ))}
          </div>
          <p>
            <Link to={lp('/category/games')}>{t('guides.games.ctaButton')}</Link>
          </p>
        </section>
      )}

      <article className="guide-article">
        <section className="guide-section" aria-labelledby="games-picks-title">
          <h2 id="games-picks-title">{t('guides.games.picksTitle')}</h2>
          <p>{t('guides.games.picksP1')}</p>
          <p>{t('guides.games.picksP2')}</p>
        </section>
        <section className="guide-section" aria-labelledby="games-choose-title">
          <h2 id="games-choose-title">{t('guides.games.chooseTitle')}</h2>
          <p>{t('guides.games.chooseP')}</p>
        </section>
      </article>

      <GuideFaq slug="games" count={GAMES_DEF.faqCount} />
      <RelatedGuides current="games" />
      <GuideCta def={GAMES_DEF} />
    </main>
  );
}

/* Category guides (group-admin bots, utility bots): same shape as
 * the games guide — live catalog list for the given category slugs,
 * transparent method, picks, safety checks, FAQ. */
function CategoryGuidePage({ def, categorySlugs }: { def: GuideDef; categorySlugs: string[] }) {
  const { t, lp, locale, errorMessage } = useI18n();
  usePageMeta(gk(def.slug, 'metaTitle'), gk(def.slug, 'metaDesc'));
  const [apps, setApps] = useState<MarketplaceApp[]>([]);
  const [categories, setCategories] = useState<CategorySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    Promise.all([fetchApps({ sort: 'top' }), fetchCategories(false)])
      .then(([appRows, categoryRows]) => {
        if (cancelled) return;
        setApps(appRows);
        setCategories(categoryRows);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err, 'home.loadError'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey]);

  const listed = useMemo(() => {
    const names = categories.filter((category) => categorySlugs.includes(category.slug)).map((category) => category.name);
    return filterAppsByLang(apps, locale)
      .filter((app) => names.includes(app.category))
      .sort((a, b) => rankScore(b) - rankScore(a));
  }, [apps, categories, locale, categorySlugs]);

  return (
    <main className="container page-main guide-page">
      <GuideBreadcrumb currentKey={gk(def.slug, 'short')} />
      <div className="page-heading narrow">
        <span className="section-kicker">{t(gk(def.slug, 'kicker'))}</span>
        <h1>{t(gk(def.slug, 'title'))}</h1>
        <p>{t(gk(def.slug, 'subtitle'))}</p>
      </div>
      <GuideMeta def={def} />

      <article className="guide-article">
        <p>{t(gk(def.slug, 'intro1'))}</p>
        <p>{t(gk(def.slug, 'intro2'))}</p>
        <section className="guide-section" aria-labelledby={`${def.slug}-method-title`}>
          <h2 id={`${def.slug}-method-title`}>{t(gk(def.slug, 'methodTitle'))}</h2>
          <p>{t(gk(def.slug, 'methodP'))}</p>
        </section>
      </article>

      {loading && <LoadingState message={t('home.loading')} />}
      {!loading && error && <ErrorState message={error} onRetry={() => setReloadKey((key) => key + 1)} />}

      {!loading && !error && (
        <section className="section-block" aria-labelledby={`${def.slug}-list-title`}>
          <div className="section-heading">
            <div>
              <span className="section-kicker">{t(gk(def.slug, 'kicker'))}</span>
              <h2 id={`${def.slug}-list-title`}>{t(gk(def.slug, 'listTitle'))}</h2>
            </div>
          </div>
          <div className="app-grid">
            {listed.slice(0, 12).map((app) => (
              <div className="guide-rank-wrap" key={app.id}>
                {isPaid(app) && <span className="paid-chip">{t('guides.common.paidLabel')}</span>}
                <AppCard app={app} featured={isPaid(app)} />
              </div>
            ))}
          </div>
          <p>
            <Link to={lp(def.ctaTo)}>{t(gk(def.slug, 'ctaButton'))}</Link>
          </p>
        </section>
      )}

      <article className="guide-article">
        <section className="guide-section" aria-labelledby={`${def.slug}-picks-title`}>
          <h2 id={`${def.slug}-picks-title`}>{t(gk(def.slug, 'picksTitle'))}</h2>
          <p>{t(gk(def.slug, 'picksP1'))}</p>
          <p>{t(gk(def.slug, 'picksP2'))}</p>
        </section>
        <section className="guide-section" aria-labelledby={`${def.slug}-choose-title`}>
          <h2 id={`${def.slug}-choose-title`}>{t(gk(def.slug, 'chooseTitle'))}</h2>
          <p>{t(gk(def.slug, 'chooseP'))}</p>
        </section>
      </article>

      <GuideFaq slug={def.slug} count={def.faqCount} />
      <RelatedGuides current={def.slug} />
      <GuideCta def={def} />
    </main>
  );
}

export function AdminBotsGuidePage() {
  return <CategoryGuidePage def={ADMINBOTS_DEF} categorySlugs={['admin-tools']} />;
}

export function UtilityGuidePage() {
  return <CategoryGuidePage def={UTILITY_DEF} categorySlugs={['tools', 'assistants']} />;
}

/* Finance + AI guides (pass 2): live catalog picks in trust order
 * (green-check tier first, then the catalog trust score), each app
 * with a one-liner excerpted from its own listing. The AI guide
 * qualifies apps by an explicit, stated rule and never pads the
 * list; its count line reports the real qualifying total. */

function useCatalog() {
  const { errorMessage } = useI18n();
  const [apps, setApps] = useState<MarketplaceApp[]>([]);
  const [categories, setCategories] = useState<CategorySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    Promise.all([fetchApps({ sort: 'top' }), fetchCategories(false)])
      .then(([appRows, categoryRows]) => {
        if (cancelled) return;
        setApps(appRows);
        setCategories(categoryRows);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err, 'home.loadError'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey]);

  return { apps, categories, loading, error, retry: () => setReloadKey((key) => key + 1) };
}

/** One-liner from the app's own listing: first description sentence
 * in the UI language, falling back to the localized short text. */
function guideOneLiner(app: MarketplaceApp, locale: 'fa' | 'ar' | 'en'): string {
  const description =
    locale === 'en'
      ? app.descriptionEn
      : locale === 'ar'
        ? app.descriptionAr || app.descriptionFa
        : app.descriptionFa;
  const text = (description || '').trim();
  if (text) {
    const first = text.split(/(?<=[.!?؟۔])\s/)[0].trim();
    return first.length > 200 ? `${first.slice(0, 197)}…` : first;
  }
  return localizedShort(app, locale);
}

function GuideAppList({ def, listed }: { def: GuideDef; listed: MarketplaceApp[] }) {
  const { t, lp, locale } = useI18n();
  return (
    <section className="section-block" aria-labelledby={`${def.slug}-list-title`}>
      <div className="section-heading">
        <div>
          <span className="section-kicker">{t(gk(def.slug, 'kicker'))}</span>
          <h2 id={`${def.slug}-list-title`}>{t(gk(def.slug, 'listTitle'))}</h2>
        </div>
      </div>
      <p>{t(gk(def.slug, 'countLine'), { count: formatNumber(locale, listed.length) })}</p>
      {def.slug === 'ai' && <p>{t('guides.ai.langNote')}</p>}
      {listed.length === 0 ? (
        <p>{t(gk(def.slug, 'emptyText'))}</p>
      ) : (
        <div className="app-grid">
          {listed.slice(0, 12).map((app) => (
            <div className="guide-rank-wrap" key={app.id}>
              {isPaid(app) && <span className="paid-chip">{t('guides.common.paidLabel')}</span>}
              <AppCard app={app} featured={isPaid(app)} />
              <p className="guide-app-oneliner">{guideOneLiner(app, locale)}</p>
            </div>
          ))}
        </div>
      )}
      <p>
        <Link to={lp(def.ctaTo)}>{t(gk(def.slug, 'ctaButton'))}</Link>
      </p>
    </section>
  );
}

function TrustGuideShell({
  def,
  listed,
  loading,
  error,
  retry,
  extra,
}: {
  def: GuideDef;
  listed: MarketplaceApp[];
  loading: boolean;
  error: string;
  retry: () => void;
  extra: React.ReactNode;
}) {
  const { t } = useI18n();
  usePageMeta(gk(def.slug, 'metaTitle'), gk(def.slug, 'metaDesc'));
  return (
    <main className="container page-main guide-page">
      <GuideBreadcrumb currentKey={gk(def.slug, 'short')} />
      <div className="page-heading narrow">
        <span className="section-kicker">{t(gk(def.slug, 'kicker'))}</span>
        <h1>{t(gk(def.slug, 'title'))}</h1>
        <p>{t(gk(def.slug, 'subtitle'))}</p>
      </div>
      <GuideMeta def={def} />

      <article className="guide-article">
        <p>{t(gk(def.slug, 'intro1'))}</p>
        <p>{t(gk(def.slug, 'intro2'))}</p>
        <section className="guide-section" aria-labelledby={`${def.slug}-method-title`}>
          <h2 id={`${def.slug}-method-title`}>{t(gk(def.slug, 'methodTitle'))}</h2>
          <p>{t(gk(def.slug, 'methodP'))}</p>
        </section>
      </article>

      {loading && <LoadingState message={t('home.loading')} />}
      {!loading && error && <ErrorState message={error} onRetry={retry} />}
      {!loading && !error && <GuideAppList def={def} listed={listed} />}

      <article className="guide-article">
        {extra}
        <section className="guide-section" aria-labelledby={`${def.slug}-picks-title`}>
          <h2 id={`${def.slug}-picks-title`}>{t(gk(def.slug, 'picksTitle'))}</h2>
          <p>{t(gk(def.slug, 'picksP1'))}</p>
          <p>{t(gk(def.slug, 'picksP2'))}</p>
        </section>
        <section className="guide-section" aria-labelledby={`${def.slug}-choose-title`}>
          <h2 id={`${def.slug}-choose-title`}>{t(gk(def.slug, 'chooseTitle'))}</h2>
          <p>{t(gk(def.slug, 'chooseP'))}</p>
        </section>
      </article>

      <GuideFaq slug={def.slug} count={def.faqCount} />
      <RelatedGuides current={def.slug} />
      <GuideCta def={def} />
    </main>
  );
}

export function FinanceGuidePage() {
  const { t, locale } = useI18n();
  const { apps, categories, loading, error, retry } = useCatalog();

  const listed = useMemo(() => {
    const names = categories
      .filter((category) => category.slug === 'finance' || category.slug === 'web3-defi')
      .map((category) => category.name);
    return filterAppsByLang(apps, locale)
      .filter((app) => names.includes(app.category))
      .sort(byTrustScore(locale));
  }, [apps, categories, locale]);

  return (
    <TrustGuideShell
      def={FINANCE_DEF}
      listed={listed}
      loading={loading}
      error={error}
      retry={retry}
      extra={
        <section className="guide-section" aria-labelledby="finance-safety-title">
          <h2 id="finance-safety-title">{t('guides.finance.safetyTitle')}</h2>
          <p>{t('guides.finance.safetyP')}</p>
          <ol className="guide-list">
            <li>{t('guides.finance.safetyL1')}</li>
            <li>{t('guides.finance.safetyL2')}</li>
            <li>{t('guides.finance.safetyL3')}</li>
          </ol>
        </section>
      }
    />
  );
}

/* An app qualifies for the AI guide only when its own listing
 * genuinely indicates AI (or it sits in the AI category). The
 * pattern is deliberately explicit — “smart” branding alone,
 * without an AI indication in the listing text, does not qualify. */
const AI_TEXT_PATTERN =
  /\bAI\b|artificial intelligence|هوش مصنوعی|الذكاء الاصطناعي|\bGPT\b|chatgpt|machine learning|یادگیری ماشین/i;

function indicatesAi(app: MarketplaceApp): boolean {
  const text = [
    app.nameFa,
    app.nameEn,
    app.nameAr,
    app.shortFa,
    app.shortAr,
    app.descriptionFa,
    app.descriptionEn,
    app.descriptionAr,
    (app.tags ?? []).join(' '),
    (app.featuresFa ?? []).join(' '),
    (app.featuresAr ?? []).join(' '),
  ]
    .filter(Boolean)
    .join(' ');
  return AI_TEXT_PATTERN.test(text);
}

export function AiGuidePage() {
  const { t, locale } = useI18n();
  const { apps, categories, loading, error, retry } = useCatalog();

  // Whole-catalog qualification (no language filter): the guide
  // reports the real catalog-wide count and each app page states
  // the languages that app supports.
  const listed = useMemo(() => {
    const aiName = categories.find((category) => category.slug === 'ai')?.name;
    return apps
      .filter((app) => (aiName !== undefined && app.category === aiName) || indicatesAi(app))
      .sort(byTrustScore(locale));
  }, [apps, categories, locale]);

  return (
    <TrustGuideShell
      def={AI_DEF}
      listed={listed}
      loading={loading}
      error={error}
      retry={retry}
      extra={
        <section className="guide-section" aria-labelledby="ai-criteria-title">
          <h2 id="ai-criteria-title">{t('guides.ai.criteriaTitle')}</h2>
          <p>{t('guides.ai.criteriaP')}</p>
          <p>{t('guides.ai.growingP')}</p>
        </section>
      }
    />
  );
}

/* Language hubs: every catalog app with Persian (fa + en indexed)
 * or Arabic (ar + en indexed) support, grouped by category. The
 * listing always targets the hub language, whatever the UI locale. */
function LanguageHubPage({ hub, lang }: { hub: 'persian' | 'arabic'; lang: 'fa' | 'ar' }) {
  const hk = (suffix: string): MessageKey => `hub.${hub}.${suffix}` as MessageKey;
  const { t, lp, locale, categoryName, errorMessage } = useI18n();
  usePageMeta(hk('metaTitle'), hk('metaDesc'));
  const [apps, setApps] = useState<MarketplaceApp[]>([]);
  const [categories, setCategories] = useState<CategorySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    Promise.all([fetchApps({ sort: 'top' }), fetchCategories(false)])
      .then(([appRows, categoryRows]) => {
        if (cancelled) return;
        setApps(appRows);
        setCategories(categoryRows);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err, 'home.loadError'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey]);

  const hubApps = useMemo(
    () =>
      apps
        .filter((app) => appSupportsLang(app, lang))
        // Hub featured + category lists: apps native to the hub
        // language first, merely-supporting/global apps after.
        .sort((a, b) => nativeTier(a, lang) - nativeTier(b, lang) || rankScore(b) - rankScore(a)),
    [apps, lang],
  );
  const topHub = hubApps.slice(0, 8);
  const countLabel = formatNumber(locale, hubApps.length);

  return (
    <main className="container page-main guide-page">
      <nav className="guide-breadcrumb" aria-label={t('guides.common.breadcrumbGuides')}>
        <Link to={lp('/')}>{t('brand.name')}</Link>
        <span aria-hidden="true"> › </span>
        <span aria-current="page">{t(hk('short'))}</span>
      </nav>
      <div className="page-heading narrow">
        <span className="section-kicker">{t(hk('kicker'))}</span>
        <h1>{t(hk('title'))}</h1>
        <p>{t(hk('subtitle'))}</p>
      </div>

      <article className="guide-article">
        <p>{t(hk('intro1'))}</p>
        <p>{t(hk('intro2'))}</p>
        {!loading && !error && <p>{t(hk('countLine'), { count: countLabel })}</p>}
        <section className="guide-section" aria-labelledby="hub-method-title">
          <h2 id="hub-method-title">{t(hk('methodTitle'))}</h2>
          <p>{t(hk('methodP'))}</p>
        </section>
      </article>

      {loading && <LoadingState message={t('home.loading')} />}
      {!loading && error && <ErrorState message={error} onRetry={() => setReloadKey((key) => key + 1)} />}

      {!loading && !error && (
        <>
          <section className="section-block" aria-labelledby="hub-top-title">
            <div className="section-heading">
              <div>
                <span className="section-kicker">{t(hk('kicker'))}</span>
                <h2 id="hub-top-title">{t(hk('topTitle'))}</h2>
              </div>
            </div>
            <div className="app-grid">
              {topHub.map((app) => (
                <div className="guide-rank-wrap" key={app.id}>
                  {isPaid(app) && <span className="paid-chip">{t('guides.common.paidLabel')}</span>}
                  <AppCard app={app} featured={isPaid(app)} />
                </div>
              ))}
            </div>
          </section>

          <section className="section-block" aria-labelledby="hub-by-category-title">
            <div className="section-heading">
              <div>
                <span className="section-kicker">{t(hk('kicker'))}</span>
                <h2 id="hub-by-category-title">{t(hk('byCategoryTitle'))}</h2>
              </div>
            </div>
            {categories.map((category) => {
              const list = hubApps.filter((app) => app.category === category.name);
              if (!list.length) return null;
              return (
                <div className="guide-category-block" key={category.slug}>
                  <h3>
                    <Link to={lp(`/category/${category.slug}`)}>{categoryName(category.slug, category.name)}</Link>
                  </h3>
                  <div className="app-grid">
                    {list.map((app) => (
                      <div className="guide-rank-wrap" key={app.id}>
                        {isPaid(app) && <span className="paid-chip">{t('guides.common.paidLabel')}</span>}
                        <AppCard app={app} featured={isPaid(app)} />
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </section>
        </>
      )}

      <article className="guide-article">
        <section className="guide-section" aria-labelledby="hub-choose-title">
          <h2 id="hub-choose-title">{t(hk('chooseTitle'))}</h2>
          <p>{t(hk('chooseP'))}</p>
        </section>
      </article>

      <section className="guide-section seo-faq" aria-labelledby="hub-faq">
        <h2 id="hub-faq">{t('guides.common.faqTitle')}</h2>
        {[1, 2, 3, 4, 5].map((n) => (
          <details className="faq-item" key={n}>
            <summary>{t(hk(`faq${n}Q`))}</summary>
            <p>{t(hk(`faq${n}A`))}</p>
          </details>
        ))}
      </section>

      <section className="guide-section" aria-labelledby="hub-related-title">
        <h2 id="hub-related-title">{t('guides.common.relatedTitle')}</h2>
        <div className="guide-cards">
          <Link className="guide-card" to={lp(hub === 'arabic' ? '/persian-mini-apps' : '/arabic-mini-apps')}>
            <strong>{t(hub === 'arabic' ? 'hub.persian.short' : 'hub.arabic.short')}</strong>
            <span>{t('guides.index.cardCta')}</span>
          </Link>
          {ALL_GUIDES.map((guide) => (
            <Link className="guide-card" key={guide.slug} to={lp(guide.path)}>
              <strong>{t(gk(guide.slug, 'short'))}</strong>
              <span>{t('guides.index.cardCta')}</span>
            </Link>
          ))}
        </div>
      </section>

      <section className="audit-hero-card audit-final-cta guide-cta">
        <h2>{t(hk('ctaTitle'))}</h2>
        <p>{t(hk('ctaText'))}</p>
        <div className="guide-cta-actions">
          <Link className="button button-primary" to={lp('/submit')}>
            {t('footer.submitNew')}
          </Link>
          <Link className="button button-secondary" to={lp('/guides/best-mini-apps')}>
            {t('guides.best.short')}
          </Link>
          <Link className="button button-secondary" to={lp('/guides/best-telegram-games')}>
            {t('guides.games.short')}
          </Link>
          <Link className="button button-secondary" to={lp('/scam-check')}>
            {t('nav.scamCheck')}
          </Link>
        </div>
      </section>
    </main>
  );
}

export function PersianHubPage() {
  return <LanguageHubPage hub="persian" lang="fa" />;
}

export function ArabicHubPage() {
  return <LanguageHubPage hub="arabic" lang="ar" />;
}
