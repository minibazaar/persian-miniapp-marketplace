/**
 * Developer trust badge (growth loop, 13 Dec 2026).
 *
 * Served dynamically from minibazaar.app/badge/<slug>.svg so the
 * badge always reflects the CURRENT recorded trust status and
 * downgrades automatically when evidence changes — a developer
 * cannot freeze a good status in a static image. Payment never
 * buys or improves the badge; Unverified/Warning show as-is.
 */
export type BadgeStatus = 'security' | 'identity' | 'editor' | 'unverified' | 'warning';
export type BadgeLocale = 'fa' | 'ar' | 'en';

const LABELS: Record<BadgeLocale, Record<BadgeStatus, string>> = {
  en: {
    security: 'Security Reviewed',
    identity: 'Identity Verified',
    editor: 'Editor Reviewed',
    unverified: 'Unverified',
    warning: 'Warning',
  },
  fa: {
    security: 'بررسی امنیتی‌شده',
    identity: 'هویت تأییدشده',
    editor: 'بررسی ویراستاری',
    unverified: 'تأییدنشده',
    warning: 'هشدار',
  },
  ar: {
    security: 'مراجعة أمنية',
    identity: 'هوية موثقة',
    editor: 'مراجعة تحريرية',
    unverified: 'غير موثق',
    warning: 'تحذير',
  },
};

const CHECKED_LABEL: Record<BadgeLocale, string> = {
  en: 'checked',
  fa: 'بررسی',
  ar: 'فحص',
};

const COLORS: Record<BadgeStatus, string> = {
  security: '#15803d',
  identity: '#1d4ed8',
  // Editorial review is not a security review: distinct teal, never the
  // green reserved for an actual security review.
  editor: '#0f766e',
  unverified: '#6b7280',
  warning: '#b91c1c',
};

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Rough text width at 11px Verdana-like metrics (RTL scripts wider). */
function textWidth(value: string): number {
  let width = 0;
  for (const ch of value) {
    width += /[\u0600-\u06FF]/.test(ch) ? 7.5 : ch === ' ' ? 3.5 : 6.2;
  }
  return Math.ceil(width);
}

export function renderBadgeSvg(input: {
  status: BadgeStatus;
  locale: BadgeLocale;
  /** ISO date of last check, or null when never checked. */
  checkedAt: string | null;
}): string {
  const brand = 'MiniBazaar';
  const status = LABELS[input.locale][input.status];
  const date = input.checkedAt ? input.checkedAt.slice(0, 10) : null;
  const right = date ? `${status} · ${CHECKED_LABEL[input.locale]} ${date}` : status;
  const leftWidth = textWidth(brand) + 18;
  const rightWidth = textWidth(right) + 18;
  const width = leftWidth + rightWidth;
  const color = COLORS[input.status];
  const title = escapeXml(`${brand}: ${right}`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="24" role="img" aria-label="${title}">
<title>${title}</title>
<rect width="${width}" height="24" rx="6" fill="#374151"/>
<rect x="${leftWidth}" width="${rightWidth}" height="24" rx="6" fill="${color}"/>
<rect x="${leftWidth}" width="6" height="24" fill="${color}"/>
<g fill="#ffffff" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">
<text x="${leftWidth / 2}" y="16" text-anchor="middle" font-weight="bold">${escapeXml(brand)}</text>
<text x="${leftWidth + rightWidth / 2}" y="16" text-anchor="middle">${escapeXml(right)}</text>
</g>
</svg>`;
}

/**
 * Curated AI tools with editor review (13 Dec 2026) — editorial
 * review only, NOT a security review, hence the 'editor' status.
 * Their status
 * lives in the reviewed static pages; keep this list in sync when a
 * tool is re-reviewed or its status changes.
 */
export const AI_TOOL_BADGES: Record<string, { status: BadgeStatus; checkedAt: string }> =
  Object.fromEntries(
    [
      'canva-ai', 'capcut', 'chatgpt', 'claude', 'cursor', 'deepl', 'descript',
      'elevenlabs', 'fireflies-ai', 'flux', 'gamma', 'gemini', 'github-copilot',
      'grammarly', 'hailuo-minimax', 'ideogram', 'kling-ai', 'leonardo-ai',
      'luma-dream-machine', 'midjourney', 'napkin-ai', 'notion-ai', 'otter-ai',
      'perplexity', 'pika', 'recraft', 'replit', 'runway', 'suno', 'v0-by-vercel',
    ].map((slug) => [slug, { status: 'editor' as BadgeStatus, checkedAt: '2026-12-13' }]),
  );
