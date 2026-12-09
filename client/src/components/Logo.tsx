import { useId } from 'react';

/**
 * MiniBazaar logo mark: a white bazaar arch (طاق) holding a 2×2 grid of
 * mini-app tiles, on the brand teal→purple gradient tile.
 * Source of truth for the artwork: client/public/favicon.svg
 */
export function Logo({ size = 44, className }: { size?: number; className?: string }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const bg = `mb-bg-${uid}`;
  const tiles = `mb-tiles-${uid}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={bg} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#0ea5a4" />
          <stop offset="1" stopColor="#7c3aed" />
        </linearGradient>
        <linearGradient id={tiles} gradientUnits="userSpaceOnUse" x1="24" y1="28" x2="41" y2="46">
          <stop offset="0" stopColor="#0ea5a4" />
          <stop offset="1" stopColor="#7c3aed" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="15" fill={`url(#${bg})`} />
      <path d="M17 55V31C17 19.5 23.5 12 32 12c8.5 0 15 7.5 15 19v24Z" fill="#ffffff" />
      <circle cx="32" cy="19.5" r="2.3" fill={`url(#${tiles})`} />
      <rect x="24.5" y="27.5" width="6.5" height="6.5" rx="1.8" fill={`url(#${tiles})`} />
      <rect x="33.5" y="27.5" width="6.5" height="6.5" rx="1.8" fill={`url(#${tiles})`} />
      <rect x="24.5" y="36.5" width="6.5" height="6.5" rx="1.8" fill={`url(#${tiles})`} />
      <rect x="33.5" y="36.5" width="6.5" height="6.5" rx="1.8" fill={`url(#${tiles})`} />
      <rect x="23" y="46.5" width="18" height="2.6" rx="1.3" fill={`url(#${tiles})`} />
    </svg>
  );
}
