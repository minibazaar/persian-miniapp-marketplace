import { useI18n } from '../i18n';

export const INSTAGRAM_URL = 'https://www.instagram.com/minibazaarapp';
export const X_URL = 'https://x.com/minibazaarapp';

function InstagramIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="3" y="3" width="18" height="18" rx="5" fill="none" stroke="currentColor" strokeWidth="2" />
      <circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" strokeWidth="2" />
      <circle cx="17.2" cy="6.8" r="1.15" fill="currentColor" />
    </svg>
  );
}

function XIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M18.9 2H22l-6.77 7.74L23.2 22h-6.24l-4.89-6.4L6.47 22H3.34l7.24-8.28L2.4 2h6.4l4.42 5.85L18.9 2Zm-1.1 18.13h1.73L7.86 3.77H6L17.8 20.13Z"
      />
    </svg>
  );
}

export function SocialLinks({ variant = 'footer' }: { variant?: 'footer' | 'about' }) {
  const { t } = useI18n();
  const detailed = variant === 'about';

  return (
    <nav className={`social-links social-links-${variant}`} aria-label={t('social.follow')}>
      <a
        className="social-link"
        href={INSTAGRAM_URL}
        target="_blank"
        rel="me noopener noreferrer"
        aria-label={t('social.instagram')}
      >
        <InstagramIcon />
        {detailed && (
          <span>
            <strong>Instagram</strong>
            <small dir="ltr">@minibazaarapp</small>
          </span>
        )}
      </a>
      <a
        className="social-link"
        href={X_URL}
        target="_blank"
        rel="me noopener noreferrer"
        aria-label={t('social.x')}
      >
        <XIcon />
        {detailed && (
          <span>
            <strong>X</strong>
            <small dir="ltr">@minibazaarapp</small>
          </span>
        )}
      </a>
    </nav>
  );
}
