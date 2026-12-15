import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AppCard } from '../components/AppCard';
import { LoadingState } from '../components/States';
import { ProviderButtons } from '../components/ProviderButtons';
import { useI18n, type Locale } from '../i18n';
import { Avatar, useAuth, useNoIndex } from '../lib/auth';
import { clearServerRecent, fetchApps, fetchMyActivity, fetchMyReports } from '../lib/api';
import { formatDateLocale, formatNumber } from '../lib/format';
import { toggleFollowDeveloper, useFollowedDevelopers } from '../lib/follows';
import { clearRecent, useRecent } from '../lib/library';
import { resolveDeveloper } from '../lib/safety';
import type { MarketplaceApp, MyActivity, MyReportsResult } from '../types';

function textOf(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  return typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value);
}

/** Play-style "My account": profile, sign-in methods, language, activity. */
export function AccountPage() {
  const { t, lp, locale, setLocale } = useI18n();
  const { user, loading, signOut, saveProfile } = useAuth();
  const navigate = useNavigate();
  const [activity, setActivity] = useState<MyActivity | null>(null);
  const [myReports, setMyReports] = useState<MyReportsResult | null>(null);
  const [reportsError, setReportsError] = useState(false);
  const [unfollowingSlug, setUnfollowingSlug] = useState<string | null>(null);
  const followedDevelopers = useFollowedDevelopers();
  const recentSlugs = useRecent();
  const [catalog, setCatalog] = useState<MarketplaceApp[]>([]);
  const [recentNotice, setRecentNotice] = useState('');
  const [showLink, setShowLink] = useState(false);
  useNoIndex();

  useEffect(() => {
    if (!loading && !user) navigate(lp('/signin'), { replace: true });
  }, [loading, user, navigate, lp]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    fetchMyActivity()
      .then((data) => {
        if (!cancelled) setActivity(data);
      })
      .catch(() => {
        if (!cancelled) setActivity(null);
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  // Pass 2: reporter points + report history (signed-in only).
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    fetchMyReports()
      .then((data) => {
        if (!cancelled) {
          setMyReports(data);
          setReportsError(false);
        }
      })
      .catch(() => {
        if (!cancelled) setReportsError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  useEffect(() => {
    let cancelled = false;
    fetchApps({ sort: 'top' })
      .then((apps) => {
        if (!cancelled) setCatalog(apps);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  // Never a blank main while the session check runs (or while the
  // signed-out redirect above is in flight): show the loading card.
  if (!user) {
    return (
      <main className="container page-main account-loading">
        <LoadingState message={t('common.loading')} />
      </main>
    );
  }

  const recentApps = recentSlugs
    .map((slug) => catalog.find((app) => app.slug === slug))
    .filter((app): app is MarketplaceApp => app !== undefined);

  const handleClearRecent = () => {
    clearRecent();
    void clearServerRecent()
      .then(() => setRecentNotice(t('account.recentCleared')))
      .catch(() => setRecentNotice(t('account.recentCleared')));
  };

  const displayName = user.displayName || user.username || user.email || t('nav.account');
  const methods: Array<{ key: string; label: string; linked: boolean }> = [
    { key: 'telegram', label: t('account.methodTelegram'), linked: user.telegramLinked },
    { key: 'google', label: t('account.methodGoogle'), linked: user.googleLinked },
    { key: 'apple', label: t('account.methodApple'), linked: user.appleLinked },
    { key: 'email', label: t('account.methodEmail'), linked: Boolean(user.email) },
    { key: 'password', label: t('account.methodPassword'), linked: user.hasPassword },
  ];

  const changeLocale = (next: Locale) => {
    setLocale(next);
    void saveProfile({ locale: next }).catch(() => {
      /* local choice already applied */
    });
  };

  return (
    <main className="container page-main">
      <section className="account-head">
        <Avatar user={user} size={72} />
        <div>
          <h1>{displayName}</h1>
          {user.email ? <p dir="ltr">{user.email}</p> : null}
          {user.username ? <p dir="ltr">@{user.username}</p> : null}
        </div>
      </section>

      <section className="account-section">
        <h2>{t('account.signInMethods')}</h2>
        <ul className="method-list">
          {methods.map((method) => (
            <li key={method.key}>
              <span>{method.label}</span>
              <span className={method.linked ? 'method-linked' : 'method-unlinked'}>
                {method.linked ? t('account.linked') : t('account.notLinked')}
              </span>
            </li>
          ))}
        </ul>
        <button type="button" className="button button-secondary" onClick={() => setShowLink((v) => !v)}>
          {t('account.linkMethod')}
        </button>
        {showLink ? (
          <div className="account-link-box">
            <p>{t('account.linkMethodHint')}</p>
            <ProviderButtons onDone={() => setShowLink(false)} />
          </div>
        ) : null}
      </section>

      <section className="account-section">
        <h2>{t('account.languagePref')}</h2>
        <div className="lang-switcher" role="group" aria-label={t('lang.switcher')}>
          {(['fa', 'ar', 'en'] as Locale[]).map((option) => (
            <button
              key={option}
              type="button"
              className={locale === option ? 'lang-option active' : 'lang-option'}
              aria-pressed={locale === option}
              onClick={() => changeLocale(option)}
            >
              {t(option === 'fa' ? 'lang.fa' : option === 'ar' ? 'lang.ar' : 'lang.en')}
            </button>
          ))}
        </div>
      </section>

      <section className="account-section">
        <h2>{t('account.myLibrary')}</h2>
        <div className="account-quick-links">
          <Link className="button button-secondary" to={lp('/wishlist')}>{t('nav.wishlist')}</Link>
          <Link className="button button-secondary" to={lp('/my-apps')}>{t('nav.myApps')}</Link>
          <Link className="button button-secondary" to={lp('/settings')}>{t('nav.settings')}</Link>
        </div>
      </section>

      <section className="account-section">
        <h2>{t('account.reportsTitle')}</h2>
        {reportsError ? (
          <p className="account-empty">{t('account.reportsError')}</p>
        ) : myReports ? (
          <>
            <p className="reporter-points">
              <strong>{t('account.reportsPoints', { count: formatNumber(locale, myReports.points) })}</strong>
            </p>
            <p>{t('account.reportsExplain')}</p>
            <h3>{t('account.reportsHistory')}</h3>
            {myReports.reports.length === 0 ? (
              <p className="account-empty">{t('account.reportsEmpty')}</p>
            ) : (
              <ul className="activity-list report-history-list">
                {myReports.reports.map((report) => (
                  <li key={report.id}>
                    <span className="report-history-main">
                      <Link to={lp(`/app/${report.appSlug}`)}>
                        {locale === 'en' ? report.appNameEn || report.appNameFa : report.appNameFa}
                      </Link>
                      <small>
                        {t(`report.cat.${report.reasonCategory}`)} · {formatDateLocale(locale, report.createdAt)}
                      </small>
                    </span>
                    <span className={`report-status-chip ${report.status}`}>
                      {t(`account.reportsStatus.${report.status}`)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <p className="account-empty">{t('account.reportsExplain')}</p>
        )}
      </section>

      <section className="account-section">
        <h2>{t('follow.followingTitle')}</h2>
        {followedDevelopers.length === 0 ? (
          <p className="account-empty">{t('follow.emptyList')}</p>
        ) : (
          <ul className="activity-list followed-developers-list">
            {followedDevelopers.map((slug) => {
              const known = catalog.find((app) => resolveDeveloper(app).slug === slug);
              const name = known ? resolveDeveloper(known).name : slug;
              return (
                <li key={slug}>
                  <Link to={lp(`/developer/${encodeURIComponent(slug)}`)}>{name}</Link>
                  <button
                    type="button"
                    className="button button-ghost"
                    disabled={unfollowingSlug === slug}
                    onClick={() => {
                      setUnfollowingSlug(slug);
                      void toggleFollowDeveloper(slug)
                        .catch(() => undefined)
                        .finally(() => setUnfollowingSlug(null));
                    }}
                  >
                    {t('follow.unfollow')}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {recentApps.length > 0 ? (
        <section className="account-section">
          <h2>{t('account.recentTitle')}</h2>
          <p>{t('account.recentText')}</p>
          <div className="app-rail">
            {recentApps.map((app) => (
              <AppCard key={app.id} app={app} />
            ))}
          </div>
          <button type="button" className="button button-secondary" onClick={handleClearRecent}>
            {t('account.recentClear')}
          </button>
        </section>
      ) : null}
      {recentNotice ? (
        <p className="notice success" role="status">✓ {recentNotice}</p>
      ) : null}

      {activity ? (
        <section className="account-section">
          <h2>{t('account.myActivity')}</h2>
          {activity.submissions.length === 0 && activity.reviews.length === 0 && activity.ownedApps.length === 0 ? (
            <p className="account-empty">{t('account.noActivity')}</p>
          ) : null}
          {activity.ownedApps.length > 0 ? (
            <>
              <h3>{t('account.myAppsList')}</h3>
              <ul className="activity-list">
                {activity.ownedApps.map((row) => (
                  <li key={textOf(row, 'slug')}>
                    <Link to={lp(`/app/${textOf(row, 'slug')}`)}>{textOf(row, 'name_fa') || textOf(row, 'name_en')}</Link>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          {activity.submissions.length > 0 ? (
            <>
              <h3>{t('account.mySubmissions')}</h3>
              <ul className="activity-list">
                {activity.submissions.map((row) => (
                  <li key={textOf(row, 'id')}>
                    <span>{textOf(row, 'name')}</span>
                    <span className="activity-status">{textOf(row, 'status')}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          {activity.reviews.length > 0 ? (
            <>
              <h3>{t('account.myReviews')}</h3>
              <ul className="activity-list">
                {activity.reviews.map((row) => (
                  <li key={textOf(row, 'id')}>
                    <Link to={lp(`/app/${textOf(row, 'app_slug')}`)}>{textOf(row, 'app_slug')}</Link>
                    <span className="activity-status">{textOf(row, 'rating')}★</span>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </section>
      ) : null}

      <section className="account-section">
        <button
          type="button"
          className="button button-danger-ghost"
          onClick={() => void signOut().then(() => navigate(lp('/')))}
        >
          {t('nav.signOut')}
        </button>
      </section>
    </main>
  );
}

/** Settings: profile name, language, session controls. */
export function SettingsPage() {
  const { t, lp, locale, setLocale } = useI18n();
  const { user, loading, saveProfile, signOutEverywhere } = useAuth();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [saved, setSaved] = useState(false);
  useNoIndex();

  useEffect(() => {
    if (!loading && !user) navigate(lp('/signin'), { replace: true });
  }, [loading, user, navigate, lp]);

  useEffect(() => {
    if (user) setName(user.displayName);
  }, [user]);

  if (!user) {
    return (
      <main className="container page-main account-loading">
        <LoadingState message={t('common.loading')} />
      </main>
    );
  }

  const saveName = async (event: React.FormEvent) => {
    event.preventDefault();
    await saveProfile({ displayName: name });
    setSaved(true);
  };

  return (
    <main className="container page-main">
      <h1 className="settings-title">{t('nav.settings')}</h1>

      <section className="account-section">
        <h2>{t('account.profile')}</h2>
        <form className="email-auth-form" onSubmit={(event) => void saveName(event)}>
          <label>
            <span>{t('account.displayName')}</span>
            <input type="text" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} />
          </label>
          <button type="submit" className="button button-primary">{t('account.save')}</button>
          {saved ? <p className="form-notice" role="status">{t('account.saved')}</p> : null}
        </form>
      </section>

      <section className="account-section">
        <h2>{t('account.languagePref')}</h2>
        <div className="lang-switcher" role="group" aria-label={t('lang.switcher')}>
          {(['fa', 'ar', 'en'] as Locale[]).map((option) => (
            <button
              key={option}
              type="button"
              className={locale === option ? 'lang-option active' : 'lang-option'}
              aria-pressed={locale === option}
              onClick={() => {
                setLocale(option);
                void saveProfile({ locale: option }).catch(() => {});
              }}
            >
              {t(option === 'fa' ? 'lang.fa' : option === 'ar' ? 'lang.ar' : 'lang.en')}
            </button>
          ))}
        </div>
      </section>

      <section className="account-section">
        <h2>{t('account.sessions')}</h2>
        <p>{t('account.sessionsHint')}</p>
        <button
          type="button"
          className="button button-danger-ghost"
          onClick={() => void signOutEverywhere().then(() => navigate(lp('/')))}
        >
          {t('account.signOutEverywhere')}
        </button>
      </section>
    </main>
  );
}
