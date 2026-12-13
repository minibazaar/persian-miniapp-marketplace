import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { MessageKey } from '../i18n/fa';
import { useI18n } from '../i18n';
import { fetchApps } from '../lib/api';
import { AI_TOOLS, aiToolHref } from '../lib/ai-tools';
import { trackDiscovery } from '../lib/discovery';
import { getPrerenderData } from '../lib/prerender';
import { appSupportsLang, localizedName } from '../lib/lang';
import { trustStatus } from '../lib/trust-status';
import type { MarketplaceApp } from '../types';

/**
 * Finder MVP — rule-based "find by need" (Trust Framework,
 * 13 Dec 2026). No LLM cost, no invented facts: AI-tool facts come
 * from the checked editor reviews (13 Dec 2026), mini-app facts
 * from the live catalog. Unreviewed options are labelled as such;
 * safety is never claimed for them.
 */
const CATEGORIES = ['writing', 'image', 'video', 'audio', 'coding', 'productivity', 'games', 'tools', 'finance', 'education', 'entertainment', 'ai', 'assistants', 'admin-tools', 'music', 'news', 'web3-defi'] as const;

/**
 * Mini-app category slug → the Persian category name the API stores
 * in `app.category` (server/src/categories.ts). Comparing the slug
 * itself to `app.category` never matches, which used to make every
 * mini-app category in the Finder return zero apps.
 */
const MINI_APP_CATEGORY_NAMES: Record<string, string> = {
  games: 'بازی',
  tools: 'ابزار',
  education: 'آموزش',
  'admin-tools': 'ابزار مدیریت',
  entertainment: 'سرگرمی',
  assistants: 'دستیار',
  ai: 'هوش مصنوعی',
  music: 'موسیقی',
  news: 'اخبار',
  finance: 'مالی',
  'web3-defi': 'وب۳ و دیفای',
};

/** True while any paid-placement window is still in the future. */
function hasActivePaidPlacement(app: MarketplaceApp): boolean {
  const now = Date.now();
  return [app.heroUntil, app.featuredUntil, app.categoryTopUntil].some(
    (until) => !!until && Date.parse(until) > now,
  );
}

interface Match {
  key: string;
  name: string;
  kind: 'ai' | 'app';
  href: string;
  score: number;
  reasons: string[];
  priceLabel: string;
  unreviewed: boolean;
}

const AI_CATEGORIES = new Set(['writing', 'image', 'video', 'audio', 'coding', 'productivity']);

export function FinderPage() {
  const { locale, t, lp } = useI18n();
  // Filters live in the URL so a selection is shareable/bookmarkable
  // (growth loop + back-button friendly) with no server state.
  const [params, setParams] = useSearchParams();
  const budget = params.get('budget') ?? 'any';
  const category = params.get('category') ?? 'any';
  const privacy = params.get('privacy') === '1';
  const freeNoCard = params.get('free') === '1';
  const [shared, setShared] = useState(false);
  const [interacted, setInteracted] = useState(false);
  const update = (patch: Record<string, string | null>) => {
    setInteracted(true);
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === 'any' || value === '0') next.delete(key);
      else next.set(key, value);
    }
    setParams(next, { replace: true });
  };
  const setBudget = (v: string) => update({ budget: v });
  const setCategory = (v: string) => update({ category: v });
  const setPrivacy = (v: boolean) => update({ privacy: v ? '1' : '0' });
  const setFreeNoCard = (v: boolean) => update({ free: v ? '1' : '0' });
  const categoryLabel = (c: string) =>
    AI_CATEGORIES.has(c) ? t(`finder.cat.${c}` as MessageKey) : t(`cat.${c}.name` as MessageKey);
  const shareSelection = async () => {
    const url = window.location.href;
    try {
      if (navigator.share) await navigator.share({ title: t('finder.title'), url });
      else {
        await navigator.clipboard.writeText(url);
        setShared(true);
        window.setTimeout(() => setShared(false), 2500);
      }
    } catch { /* user cancelled share sheet */ }
  };
  const [apps, setApps] = useState<MarketplaceApp[]>(() => getPrerenderData()?.apps ?? []);

  // TDR funnel: using the Finder starts a discovery session — but
  // only once the visitor actually touches a filter. Firing on
  // mount would count every page view (and shared-link landing)
  // as a discovery session.
  useEffect(() => {
    if (!interacted) return;
    trackDiscovery({ eventType: 'discovery', source: 'finder' }, locale);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interacted, budget, category, privacy, freeNoCard]);

  useEffect(() => {
    let cancelled = false;
    fetchApps({ sort: 'top' })
      .then((data) => { if (!cancelled && data.length) setApps(data); })
      .catch(() => { /* prerender snapshot stays */ });
    return () => { cancelled = true; };
  }, []);

  const matches = useMemo<Match[]>(() => {
    const budgetNum = budget === 'any' || budget === 'free' ? null : Number(budget);
    const out: Match[] = [];

    for (const tool of AI_TOOLS) {
      if (category !== 'any' && tool.category !== category) continue;
      if (privacy && !tool.privacyNoted) continue;
      if (freeNoCard && !(tool.free && tool.noCard)) continue;
      if (budget === 'free' && !tool.free) continue;
      // A numeric budget needs a known price within it (or a real
      // free tier): an unknown price (monthlyUsd null, e.g. FLUX)
      // cannot be claimed to fit the budget.
      if (budgetNum !== null && !tool.free && (tool.monthlyUsd === null || tool.monthlyUsd > budgetNum)) continue;
      const reasons: string[] = [];
      let score = 0;
      if (tool.free) { reasons.push(t('finder.reasonFree')); score += 2; }
      if (tool.noCard) { reasons.push(t('finder.reasonNoCard')); score += 1; }
      if (tool.privacyNoted) { reasons.push(t('finder.reasonPrivacy')); score += 2; }
      if (budgetNum !== null && tool.monthlyUsd !== null && tool.monthlyUsd <= budgetNum) { reasons.push(t('finder.reasonBudget')); score += 1; }
      const href = aiToolHref(tool.slug, locale);
      out.push({
        key: `ai-${tool.slug}`, name: tool.name, kind: 'ai', href, score, reasons,
        priceLabel: tool.free ? t('finder.free') : tool.monthlyUsd !== null ? `$${tool.monthlyUsd} ${t('finder.perMonth')}` : '—',
        unreviewed: false,
      });
    }

    for (const app of apps) {
      if (category !== 'any' && app.category !== MINI_APP_CATEGORY_NAMES[category]) continue;
      if (privacy) continue; // privacy-noted is an AI-review fact; never guessed for apps
      // Same UI-language pool as Browse: only apps supporting the
      // active UI language are recommended.
      if (!appSupportsLang(app, locale)) continue;
      // Payment never buys a Finder slot: apps with an active paid
      // placement are excluded from the top 3 entirely.
      if (hasActivePaidPlacement(app)) continue;
      // "Free" is only claimed when editors verified no in-app
      // payments; unknown payment status fails free/no-card, the
      // free budget and any numeric budget (price not verified).
      const verifiedNoPayments = app.hasPayments === 'no';
      if ((freeNoCard || budget === 'free' || budgetNum !== null) && !verifiedNoPayments) continue;
      const status = trustStatus(app);
      if (status === 'warning') continue;
      const reasons: string[] = [];
      let score = 0;
      if (status === 'security') { reasons.push(t('finder.reasonGreen')); score += 3; }
      if ((app.reviewCount ?? 0) > 0) { reasons.push(t('finder.reasonReviews')); score += 1; }
      if (verifiedNoPayments) { reasons.push(t('finder.reasonNoPayments')); score += 1; }
      out.push({
        key: `app-${app.slug}`, name: localizedName(app, locale), kind: 'app',
        href: lp(`/app/${app.slug}`), score, reasons,
        priceLabel: verifiedNoPayments ? t('finder.free') : t('finder.priceUnknown'),
        // Identity-verified is not security-reviewed: anything
        // short of the green check carries the unreviewed label.
        unreviewed: status !== 'security',
      });
    }

    return out.sort((a, b) => b.score - a.score).slice(0, 3);
  }, [apps, budget, category, privacy, freeNoCard, locale, lp, t]);

  return (
    <main className="container page-main finder-page">
      <div className="page-heading">
        <h1>{t('finder.title')}</h1>
        <p>{t('finder.subtitle')}</p>
      </div>
      <section className="section-block finder-filters">
        <label>
          {t('finder.budget')}
          <select value={budget} onChange={(e) => setBudget(e.target.value)}>
            <option value="any">{t('finder.budgetAny')}</option>
            <option value="free">{t('finder.budgetFree')}</option>
            <option value="10">$10</option>
            <option value="20">$20</option>
            <option value="50">$50</option>
          </select>
        </label>
        <label>
          {t('finder.category')}
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="any">{t('finder.categoryAny')}</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>{categoryLabel(c)}</option>
            ))}
          </select>
        </label>
        <label className="finder-check">
          <input type="checkbox" checked={privacy} onChange={(e) => setPrivacy(e.target.checked)} />
          {t('finder.privacy')}
        </label>
        <label className="finder-check">
          <input type="checkbox" checked={freeNoCard} onChange={(e) => setFreeNoCard(e.target.checked)} />
          {t('finder.freeNoCard')}
        </label>
        <div className="finder-actions">
          <button type="button" className="button button-ghost" onClick={() => setParams({}, { replace: true })}>
            {t('finder.reset')}
          </button>
          <button type="button" className="button button-ghost" onClick={shareSelection}>
            {shared ? t('finder.shared') : t('finder.share')}
          </button>
        </div>
      </section>
      <section className="section-block" aria-live="polite">
        <h2>{t('finder.results')}</h2>
        {matches.length === 0 ? (
          <p>{t('finder.noResults')}</p>
        ) : (
          <ol className="finder-results">
            {matches.map((m) => (
              <li key={m.key} className="finder-result">
                <strong>{m.name}</strong>{' '}
                <span className="chip">{m.kind === 'ai' ? t('finder.aiTool') : t('finder.miniApp')}</span>{' '}
                <span>{m.priceLabel}</span>
                {m.reasons.length > 0 && <p>{m.reasons.join(' · ')}</p>}
                {m.unreviewed && <p className="finder-unreviewed">{t('finder.unreviewed')}</p>}
                {m.kind === 'ai' ? (
                  <a href={m.href}>{t('finder.evidence')}</a>
                ) : (
                  <Link to={m.href}>{t('finder.evidence')}</Link>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>
    </main>
  );
}
