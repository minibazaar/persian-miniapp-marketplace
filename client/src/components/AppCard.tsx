import { Link } from 'react-router-dom';
import type { MarketplaceApp } from '../types';
import { formatCompactUsers, formatDateFa, formatRating } from '../lib/format';

export function Stars({ rating }: { rating: number }) {
  const full = Math.round(rating);
  return (
    <span className="stars" aria-label={`امتیاز ${formatRating(rating)} از ۵`}>
      <span aria-hidden="true">{'★'.repeat(full)}{'☆'.repeat(Math.max(0, 5 - full))}</span>
      <strong>{formatRating(rating)}</strong>
    </span>
  );
}

export function VerifiedBadge() {
  return (
    <span className="verified-badge" title="این اپ در مینی‌بازار تأیید شده است">
      <span aria-hidden="true">✓</span> تأییدشده
    </span>
  );
}

export function PersianBadge() {
  return <span className="persian-badge">پشتیبانی فارسی</span>;
}

export function OriginBadge({ origin }: { origin: MarketplaceApp['origin'] }) {
  return origin === 'iran' ? <span className="origin-badge iran">ساخته‌شده در ایران</span> : <span className="origin-badge global">جهانی</span>;
}

function isSlotActive(until: string | null): boolean {
  return !!until && Date.parse(until) > Date.now();
}

/** Premium-slot badge: home-page hero slot or category-top slot. */
export function SlotBadge({ app }: { app: MarketplaceApp }) {
  if (isSlotActive(app.heroUntil)) {
    return <span className="slot-badge hero-slot">👑 ویترین صفحه اصلی</span>;
  }
  if (isSlotActive(app.categoryTopUntil)) {
    return <span className="slot-badge category-slot">اسلات ویژه</span>;
  }
  return null;
}

export function AppIcon({ app, size = 'md' }: { app: MarketplaceApp; size?: 'md' | 'lg' | 'xl' }) {
  return (
    <span
      className={`app-icon app-icon-${size}`}
      style={{ background: `linear-gradient(145deg, ${app.iconColor}, ${app.iconColor}bb)` }}
      aria-hidden="true"
    >
      {app.iconEmoji}
    </span>
  );
}

export function AppCard({ app, featured = false }: { app: MarketplaceApp; featured?: boolean }) {
  return (
    <Link className={featured ? 'app-card featured-card' : 'app-card'} to={`/app/${app.slug}`}>
      <div className="app-card-top">
        <AppIcon app={app} size={featured ? 'lg' : 'md'} />
        <div className="app-card-heading">
          <div className="app-name-row">
            <h3>{app.nameFa}</h3>
            {app.verified && <span className="verified-dot" title="تأییدشده" aria-label="تأییدشده">✓</span>}
          </div>
          <span className="app-username" dir="ltr">@{app.username}</span>
        </div>
        {featured && <span className="featured-label">ویژه</span>}
      </div>

      <p className="app-short">{app.shortFa}</p>

      <div className="app-card-meta">
        <SlotBadge app={app} />
        <span className="chip">{app.category}</span>
        <span className="chip chip-soft">{app.isMiniApp ? 'مینی‌اپ' : 'ربات'}</span>
        {app.supportsPersian && <PersianBadge />}
        <OriginBadge origin={app.origin} />
      </div>

      <div className="app-card-footer">
        <Stars rating={app.rating} />
        <span className="users-count">👥 {formatCompactUsers(app.monthlyUsers)}</span>
        <span className="app-updated" title="آخرین به‌روزرسانی">↻ {formatDateFa(app.updatedAt)}</span>
      </div>
    </Link>
  );
}
