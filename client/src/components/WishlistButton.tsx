import { useI18n } from '../i18n';
import { toggleWishlist, useWishlist } from '../lib/library';

/** Heart toggle for the on-device wishlist (mb_wishlist). */
export function WishlistButton({ slug, className = '' }: { slug: string; className?: string }) {
  const { t } = useI18n();
  const wishlist = useWishlist();
  const saved = wishlist.includes(slug);
  return (
    <button
      type="button"
      className={`wishlist-button${saved ? ' saved' : ''}${className ? ` ${className}` : ''}`}
      aria-pressed={saved}
      aria-label={saved ? t('wishlist.remove') : t('wishlist.add')}
      title={saved ? t('wishlist.remove') : t('wishlist.add')}
      onClick={(event) => {
        // Cards are links; the heart must not navigate.
        event.preventDefault();
        event.stopPropagation();
        toggleWishlist(slug);
      }}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path
          d="M12 20.7C6.4 16.9 3 13.6 3 9.9 3 7.2 5 5 7.6 5c1.7 0 3.3.9 4.4 2.4C13.1 5.9 14.7 5 16.4 5 19 5 21 7.2 21 9.9c0 3.7-3.4 7-9 10.8Z"
          fill={saved ? 'currentColor' : 'none'}
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}
