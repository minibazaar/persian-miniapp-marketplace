import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeSecurityBadge, type GreenCheckInput } from './green-check.js';

const CLEAN_APP: GreenCheckInput = {
  nameAr: '',
  shortAr: '',
  descriptionAr: '',
  featuresAr: [],
  featuresEn: [],
  username: 'kalameh_game_bot',
  link: 'https://t.me/kalameh_game_bot/kalameh',
  nameFa: 'کلمه',
  nameEn: 'Kalameh',
  shortFa: 'بازی حدس کلمه فارسی',
  shortEn: 'Daily word-guessing game',
  descriptionFa: 'هر روز یک کلمه پنج‌حرفی را حدس بزنید.',
  descriptionEn: 'Guess the daily five-letter word.',
  featuresFa: ['پنج زبان'],
  screenshots: ['/screenshots/kalameh-1.png'],
  botVerified: true,
};

const CLEAN_CONTEXT = { reportCount: 0, catalogUsernames: ['kalameh_game_bot', 'grouptoolkitbot'] };

describe('computeSecurityBadge', () => {
  it('grants the green check when every step passes', () => {
    const badge = computeSecurityBadge(CLEAN_APP, CLEAN_CONTEXT);
    assert.equal(badge.greenCheck, true);
    assert.equal(badge.steps.length, 6);
    assert.ok(badge.steps.every((step) => step.passed));
  });

  it('withholds the badge when the bot is not Bot-API verified', () => {
    const badge = computeSecurityBadge({ ...CLEAN_APP, botVerified: false }, CLEAN_CONTEXT);
    assert.equal(badge.greenCheck, false);
    assert.equal(badge.steps.find((s) => s.key === 'bot_verified')?.passed, false);
  });

  it('withholds the badge on soft scam phrasing (earn claims)', () => {
    const badge = computeSecurityBadge(
      { ...CLEAN_APP, descriptionFa: 'با این اپ کسب درآمد کنید' },
      CLEAN_CONTEXT,
    );
    assert.equal(badge.greenCheck, false);
    assert.equal(badge.steps.find((s) => s.key === 'scan_clean')?.passed, false);
  });

  it('withholds the badge when a confirmed scam report exists', () => {
    const badge = computeSecurityBadge(CLEAN_APP, { ...CLEAN_CONTEXT, reportCount: 1 });
    assert.equal(badge.greenCheck, false);
    assert.equal(badge.steps.find((s) => s.key === 'no_reports')?.passed, false);
  });

  it('withholds the badge for brand impersonation', () => {
    const badge = computeSecurityBadge(
      { ...CLEAN_APP, username: 'tonkeeperx', link: 'https://t.me/tonkeeperx' },
      CLEAN_CONTEXT,
    );
    assert.equal(badge.greenCheck, false);
    assert.equal(badge.steps.find((s) => s.key === 'no_impersonation')?.passed, false);
  });

  it('withholds the badge for a mismatched or shortener link', () => {
    const badge = computeSecurityBadge(
      { ...CLEAN_APP, link: 'https://t.me/other_bot' },
      CLEAN_CONTEXT,
    );
    assert.equal(badge.greenCheck, false);
    assert.equal(badge.steps.find((s) => s.key === 'link_valid')?.passed, false);
  });

  it('withholds the badge for non-auditable screenshot URLs', () => {
    const badge = computeSecurityBadge(
      { ...CLEAN_APP, screenshots: ['https://bit.ly/abc'] },
      CLEAN_CONTEXT,
    );
    assert.equal(badge.greenCheck, false);
    assert.equal(badge.steps.find((s) => s.key === 'screenshots_valid')?.passed, false);
  });

  it('passes screenshots_valid with no screenshots', () => {
    const badge = computeSecurityBadge({ ...CLEAN_APP, screenshots: [] }, CLEAN_CONTEXT);
    assert.equal(badge.steps.find((s) => s.key === 'screenshots_valid')?.passed, true);
    assert.equal(badge.greenCheck, true);
  });
});
