import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { MessageKey } from '../i18n/fa';
import { useI18n } from '../i18n';
import { fetchApps } from '../lib/api';
import { getPrerenderData } from '../lib/prerender';
import { localizedName } from '../lib/lang';
import { trustStatus } from '../lib/trust-status';
import type { MarketplaceApp } from '../types';

/**
 * Finder MVP — rule-based "find by need" (Trust Framework,
 * 13 Dec 2026). No LLM cost, no invented facts: AI-tool facts come
 * from the checked editor reviews (13 Dec 2026), mini-app facts
 * from the live catalog. Unreviewed options are labelled as such;
 * safety is never claimed for them.
 */
interface AiToolFact {
  slug: string;
  name: string;
  category: string;
  monthlyUsd: number | null;
  free: boolean;
  noCard: boolean;
  privacyNoted: boolean;
}

const AI_TOOLS: AiToolFact[] = [
  { slug: 'canva-ai', name: 'Canva AI', category: 'image', monthlyUsd: 12, free: true, noCard: false, privacyNoted: false },
  { slug: 'capcut', name: 'CapCut', category: 'video', monthlyUsd: 15, free: true, noCard: false, privacyNoted: true },
  { slug: 'chatgpt', name: 'ChatGPT', category: 'writing', monthlyUsd: 8, free: true, noCard: false, privacyNoted: false },
  { slug: 'claude', name: 'Claude', category: 'writing', monthlyUsd: 17, free: true, noCard: false, privacyNoted: true },
  { slug: 'cursor', name: 'Cursor', category: 'coding', monthlyUsd: 30, free: true, noCard: false, privacyNoted: true },
  { slug: 'deepl', name: 'DeepL', category: 'writing', monthlyUsd: 8.74, free: true, noCard: false, privacyNoted: false },
  { slug: 'descript', name: 'Descript', category: 'video', monthlyUsd: 16, free: true, noCard: true, privacyNoted: false },
  { slug: 'elevenlabs', name: 'ElevenLabs', category: 'audio', monthlyUsd: 6, free: true, noCard: false, privacyNoted: false },
  { slug: 'fireflies-ai', name: 'Fireflies.ai', category: 'productivity', monthlyUsd: 10, free: true, noCard: false, privacyNoted: true },
  { slug: 'flux', name: 'FLUX', category: 'image', monthlyUsd: null, free: false, noCard: false, privacyNoted: true },
  { slug: 'gamma', name: 'Gamma', category: 'productivity', monthlyUsd: 9, free: true, noCard: true, privacyNoted: false },
  { slug: 'gemini', name: 'Gemini', category: 'productivity', monthlyUsd: 4.99, free: true, noCard: false, privacyNoted: false },
  { slug: 'github-copilot', name: 'Muse', category: 'coding', monthlyUsd: 10, free: true, noCard: false, privacyNoted: false },
  { slug: 'grammarly', name: 'Grammarly', category: 'writing', monthlyUsd: 12, free: true, noCard: false, privacyNoted: false },
  { slug: 'hailuo-minimax', name: 'Hailuo AI', category: 'video', monthlyUsd: 10.5, free: true, noCard: false, privacyNoted: false },
  { slug: 'ideogram', name: 'Ideogram', category: 'image', monthlyUsd: 10, free: false, noCard: false, privacyNoted: false },
  { slug: 'kling-ai', name: 'Kling AI', category: 'video', monthlyUsd: 6.99, free: true, noCard: false, privacyNoted: false },
  { slug: 'leonardo-ai', name: 'Leonardo AI', category: 'image', monthlyUsd: 10, free: true, noCard: true, privacyNoted: false },
  { slug: 'luma-dream-machine', name: 'Luma', category: 'video', monthlyUsd: 25, free: false, noCard: false, privacyNoted: false },
  { slug: 'midjourney', name: 'Midjourney', category: 'image', monthlyUsd: 10, free: false, noCard: false, privacyNoted: false },
  { slug: 'napkin-ai', name: 'Napkin AI', category: 'productivity', monthlyUsd: 9, free: true, noCard: false, privacyNoted: false },
  { slug: 'notion-ai', name: 'Notion AI', category: 'productivity', monthlyUsd: 20, free: false, noCard: false, privacyNoted: false },
  { slug: 'otter-ai', name: 'Otter.ai', category: 'productivity', monthlyUsd: 8.33, free: true, noCard: true, privacyNoted: false },
  { slug: 'perplexity', name: 'Perplexity', category: 'productivity', monthlyUsd: 20, free: true, noCard: false, privacyNoted: false },
  { slug: 'pika', name: 'Pika', category: 'video', monthlyUsd: 8, free: true, noCard: false, privacyNoted: false },
  { slug: 'recraft', name: 'Recraft', category: 'image', monthlyUsd: 10, free: true, noCard: true, privacyNoted: true },
  { slug: 'replit', name: 'Replit', category: 'coding', monthlyUsd: 18, free: false, noCard: false, privacyNoted: false },
  { slug: 'runway', name: 'Runway', category: 'video', monthlyUsd: 12, free: true, noCard: false, privacyNoted: false },
  { slug: 'suno', name: 'Suno', category: 'audio', monthlyUsd: 8, free: true, noCard: false, privacyNoted: false },
  { slug: 'v0-by-vercel', name: 'v0 by Vercel', category: 'coding', monthlyUsd: 30, free: true, noCard: false, privacyNoted: false },];

const CATEGORIES = ['writing', 'image', 'video', 'audio', 'coding', 'productivity', 'games', 'tools', 'finance', 'education', 'entertainment', 'ai'] as const;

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
  const update = (patch: Record<string, string | null>) => {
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

  useEffect(() => {
    let cancelled = false;
    fetchApps({ sort: 'top' })
      .then((data) => { if (!cancelled && data.length) setApps(data); })
      .catch(() => { /* prerender snapshot stays */ });
    return () => { cancelled = true; };
  }, []);

  const matches = useMemo<Match[]>(() => {
    const budgetNum = budget === 'any' ? null : Number(budget);
    const out: Match[] = [];

    for (const tool of AI_TOOLS) {
      if (category !== 'any' && tool.category !== category) continue;
      if (privacy && !tool.privacyNoted) continue;
      if (freeNoCard && !(tool.free && tool.noCard)) continue;
      if (budget === 'free' && !tool.free) continue;
      if (budgetNum !== null && budget !== 'free' && tool.monthlyUsd !== null && tool.monthlyUsd > budgetNum && !tool.free) continue;
      const reasons: string[] = [];
      let score = 0;
      if (tool.free) { reasons.push(t('finder.reasonFree')); score += 2; }
      if (tool.noCard) { reasons.push(t('finder.reasonNoCard')); score += 1; }
      if (tool.privacyNoted) { reasons.push(t('finder.reasonPrivacy')); score += 2; }
      if (budgetNum !== null && tool.monthlyUsd !== null && tool.monthlyUsd <= budgetNum) { reasons.push(t('finder.reasonBudget')); score += 1; }
      const href = locale === 'fa' ? `/ai-tools/fa/${tool.slug}/` : locale === 'ar' ? `/ar/ai-tools/${tool.slug}/` : `/ai-tools/${tool.slug}/`;
      out.push({
        key: `ai-${tool.slug}`, name: tool.name, kind: 'ai', href, score, reasons,
        priceLabel: tool.free ? t('finder.free') : tool.monthlyUsd !== null ? `$${tool.monthlyUsd} ${t('finder.perMonth')}` : '—',
        unreviewed: false,
      });
    }

    for (const app of apps) {
      if (category !== 'any' && app.category !== category) continue;
      if (privacy) continue; // privacy-noted is an AI-review fact; never guessed for apps
      const status = trustStatus(app);
      if (status === 'warning') continue;
      const reasons: string[] = [];
      let score = 0;
      if (status === 'security') { reasons.push(t('finder.reasonGreen')); score += 3; }
      if ((app.reviewCount ?? 0) > 0) { reasons.push(t('finder.reasonReviews')); score += 1; }
      if (freeNoCard || budget === 'free') { reasons.push(t('finder.reasonFree')); score += 1; }
      out.push({
        key: `app-${app.slug}`, name: localizedName(app, locale), kind: 'app',
        href: lp(`/app/${app.slug}`), score, reasons,
        priceLabel: t('finder.free'), unreviewed: status === 'unverified',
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
