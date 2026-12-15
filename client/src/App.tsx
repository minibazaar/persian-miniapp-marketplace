import { Suspense, lazy, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { LoadingState, WakingBanner } from './components/States';
import { I18nProvider, useI18n } from './i18n';
import { AuthProvider } from './lib/auth';
import { loadFullCss } from './lib/loadFullCss';
import { HomePage } from './pages/Home';

// Code-split: every non-home page loads on demand, keeping the
// first paint (home + catalog) light.
const AboutPage = lazy(() => import('./pages/About').then((m) => ({ default: m.AboutPage })));
const ContactPage = lazy(() => import('./pages/Contact').then((m) => ({ default: m.ContactPage })));
const PrivacyPage = lazy(() => import('./pages/Privacy').then((m) => ({ default: m.PrivacyPage })));
const AuditPage = lazy(() => import('./pages/Audit').then((m) => ({ default: m.AuditPage })));
const AuditThanksPage = lazy(() => import('./pages/Audit').then((m) => ({ default: m.AuditThanksPage })));
const AppDetailPage = lazy(() => import('./pages/AppDetail').then((m) => ({ default: m.AppDetailPage })));
const BrowsePage = lazy(() => import('./pages/Browse').then((m) => ({ default: m.BrowsePage })));
const GuidesIndexPage = lazy(() => import('./pages/Guides').then((m) => ({ default: m.GuidesIndexPage })));
const GuideArticlePage = lazy(() => import('./pages/Guides').then((m) => ({ default: m.GuideArticlePage })));
const BestMiniAppsPage = lazy(() => import('./pages/Guides').then((m) => ({ default: m.BestMiniAppsPage })));
const GamesGuidePage = lazy(() => import('./pages/Guides').then((m) => ({ default: m.GamesGuidePage })));
const AdminBotsGuidePage = lazy(() => import('./pages/Guides').then((m) => ({ default: m.AdminBotsGuidePage })));
const UtilityGuidePage = lazy(() => import('./pages/Guides').then((m) => ({ default: m.UtilityGuidePage })));
const FinanceGuidePage = lazy(() => import('./pages/Guides').then((m) => ({ default: m.FinanceGuidePage })));
const AiGuidePage = lazy(() => import('./pages/Guides').then((m) => ({ default: m.AiGuidePage })));
const PersianHubPage = lazy(() => import('./pages/Guides').then((m) => ({ default: m.PersianHubPage })));
const ArabicHubPage = lazy(() => import('./pages/Guides').then((m) => ({ default: m.ArabicHubPage })));
const MyAppsPage = lazy(() => import('./pages/MyApps').then((m) => ({ default: m.MyAppsPage })));
const PricingPage = lazy(() => import('./pages/Pricing').then((m) => ({ default: m.PricingPage })));
const PromotePage = lazy(() => import('./pages/Promote').then((m) => ({ default: m.PromotePage })));
const RulesPage = lazy(() => import('./pages/Rules').then((m) => ({ default: m.RulesPage })));
const AdminPage = lazy(() => import('./pages/Admin').then((m) => ({ default: m.AdminPage })));
const ScamCheckPage = lazy(() => import('./pages/ScamCheck').then((m) => ({ default: m.ScamCheckPage })));
const SubmitPage = lazy(() => import('./pages/Submit').then((m) => ({ default: m.SubmitPage })));
const ChartsPage = lazy(() => import('./pages/Charts').then((m) => ({ default: m.ChartsPage })));
const ComparePage = lazy(() => import('./pages/Compare').then((m) => ({ default: m.ComparePage })));
const TrendingPage = lazy(() => import('./pages/Trending').then((m) => ({ default: m.TrendingPage })));
const RankingsPage = lazy(() => import('./pages/Rankings').then((m) => ({ default: m.RankingsPage })));
const HonestReviewsPage = lazy(() => import('./pages/HonestReviews').then((m) => ({ default: m.HonestReviewsPage })));
const CheckResultPage = lazy(() => import('./pages/CheckResult').then((m) => ({ default: m.CheckResultPage })));
const DeveloperPage = lazy(() => import('./pages/Developer').then((m) => ({ default: m.DeveloperPage })));
const DevelopersPage = lazy(() => import('./pages/Developers').then((m) => ({ default: m.DevelopersPage })));
const TrustPage = lazy(() => import('./pages/Trust').then((m) => ({ default: m.TrustPage })));
const FinderPage = lazy(() => import('./pages/Finder').then((m) => ({ default: m.FinderPage })));
const WishlistPage = lazy(() => import('./pages/Wishlist').then((m) => ({ default: m.WishlistPage })));
const SignInPage = lazy(() => import('./pages/SignIn').then((m) => ({ default: m.SignInPage })));
const AccountPage = lazy(() => import('./pages/Account').then((m) => ({ default: m.AccountPage })));
const SettingsPage = lazy(() => import('./pages/Account').then((m) => ({ default: m.SettingsPage })));
const NotFoundPage = lazy(() => import('./pages/NotFound').then((m) => ({ default: m.NotFoundPage })));

function LazyFallback() {
  const { t } = useI18n();
  return (
    <main className="container page-main">
      <LoadingState message={t('common.loading')} />
    </main>
  );
}

/**
 * Lazy pages wait for the full dictionary (fa-rest / ar / en) so they
 * never flash raw message keys; the home page renders immediately
 * from the eager fa-core strings.
 */
function DictGate({ children }: { children: React.ReactNode }) {
  const { dictReady } = useI18n();
  if (dictReady) return <>{children}</>;
  // One stable loading state until the dictionary lands. The page
  // used to mount hidden underneath (fetching data, mutating counts,
  // focusable-but-invisible controls) while a spinner showed above
  // it — staged hydration. main.tsx preloads the dictionary before
  // first mount, so this gate is normally already open.
  return <LazyFallback />;
}

/** Legacy /apps alias -> the real localized catalog (/search). */
function AppsAliasRedirect() {
  const { lp } = useI18n();
  return <Navigate to={lp('/search')} replace />;
}

/**
 * Lazy pages (sign-in, account, browse, …) use styles that are not
 * all in the critical sheet. On any non-home route — a deep link or
 * an in-app transition — apply the prefetched full stylesheet
 * immediately instead of waiting for the idle schedule, so the page
 * never paints unstyled/broken and then snaps into shape.
 */
function FullCssOnNavigate() {
  const { pathname } = useLocation();
  useEffect(() => {
    const bare = pathname.replace(/^\/(ar|en)(?=\/|$)/, '') || '/';
    if (bare !== '/') loadFullCss();
  }, [pathname]);
  return null;
}

function ScrollToTop() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (hash) {
      const el = document.getElementById(hash.slice(1));
      if (el) {
        el.scrollIntoView({ behavior: 'instant' as ScrollBehavior });
        return;
      }
    }
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [pathname, hash]);
  return null;
}

/** Route tree shared by the fa (unprefixed), ar (/ar) and en (/en) locales. */
function AppRoutes() {
  return (
    <Suspense fallback={<LazyFallback />}>
    <Routes>
      <Route index element={<HomePage />} />
      <Route path="apps" element={<AppsAliasRedirect />} />
      <Route path="search" element={<BrowsePage />} />
      <Route path="browse" element={<BrowsePage />} />
      <Route path="category/:slug" element={<BrowsePage />} />
      <Route path="app/:slug" element={<AppDetailPage />} />
      <Route path="submit" element={<DictGate><SubmitPage /></DictGate>} />
      <Route path="my-apps" element={<DictGate><MyAppsPage /></DictGate>} />
      <Route path="rules" element={<DictGate><RulesPage /></DictGate>} />
      <Route path="promote" element={<DictGate><PromotePage /></DictGate>} />
      <Route path="pricing" element={<DictGate><PricingPage /></DictGate>} />
      <Route path="scam-check" element={<ScamCheckPage />} />
      <Route path="charts" element={<Suspense fallback={<LazyFallback />}><ChartsPage /></Suspense>} />
      <Route path="compare" element={<DictGate><ComparePage /></DictGate>} />
      <Route path="trending" element={<DictGate><TrendingPage /></DictGate>} />
      <Route path="rankings" element={<DictGate><RankingsPage /></DictGate>} />
      <Route path="reviews" element={<DictGate><HonestReviewsPage /></DictGate>} />
      <Route path="check/:slug" element={<Suspense fallback={<LazyFallback />}><CheckResultPage /></Suspense>} />
      <Route path="wishlist" element={<Suspense fallback={<LazyFallback />}><WishlistPage /></Suspense>} />
      <Route path="signin" element={<DictGate><SignInPage /></DictGate>} />
      <Route path="account" element={<DictGate><AccountPage /></DictGate>} />
      <Route path="settings" element={<DictGate><SettingsPage /></DictGate>} />
      <Route path="developers" element={<DictGate><DevelopersPage /></DictGate>} />
      <Route path="developer/:slug" element={<Suspense fallback={<LazyFallback />}><DeveloperPage /></Suspense>} />
      <Route path="finder" element={<DictGate><FinderPage /></DictGate>} />
      <Route path="trust" element={<Suspense fallback={<LazyFallback />}><TrustPage /></Suspense>} />
      <Route path="admin" element={<DictGate><AdminPage /></DictGate>} />
      <Route path="about" element={<DictGate><AboutPage /></DictGate>} />
      <Route path="contact" element={<DictGate><ContactPage /></DictGate>} />
      <Route path="privacy" element={<DictGate><PrivacyPage /></DictGate>} />
      <Route path="audit" element={<DictGate><AuditPage /></DictGate>} />
      <Route path="audit/thanks" element={<DictGate><AuditThanksPage /></DictGate>} />
      <Route path="guides" element={<DictGate><GuidesIndexPage /></DictGate>} />
      <Route path="guides/build-mini-app" element={<DictGate><GuideArticlePage slug="build" /></DictGate>} />
      <Route path="guides/stars-payments" element={<DictGate><GuideArticlePage slug="stars" /></DictGate>} />
      <Route path="guides/stay-safe" element={<DictGate><GuideArticlePage slug="safe" /></DictGate>} />
      <Route path="guides/best-mini-apps" element={<DictGate><BestMiniAppsPage /></DictGate>} />
      <Route path="guides/best-telegram-games" element={<DictGate><GamesGuidePage /></DictGate>} />
      <Route path="guides/telegram-group-admin-bots" element={<DictGate><AdminBotsGuidePage /></DictGate>} />
      <Route path="guides/best-telegram-utility-bots" element={<DictGate><UtilityGuidePage /></DictGate>} />
      <Route path="guides/best-telegram-finance-apps" element={<DictGate><FinanceGuidePage /></DictGate>} />
      <Route path="guides/best-ai-telegram-mini-apps" element={<DictGate><AiGuidePage /></DictGate>} />
      <Route path="guides/what-is-telegram-mini-app" element={<DictGate><GuideArticlePage slug="whatis" /></DictGate>} />
      <Route path="persian-mini-apps" element={<DictGate><PersianHubPage /></DictGate>} />
      <Route path="arabic-mini-apps" element={<DictGate><ArabicHubPage /></DictGate>} />
      <Route path="guides/best-islamic-telegram-bots" element={<DictGate><GuideArticlePage slug="islamic" /></DictGate>} />
      <Route path="guides/telegram-video-downloader-bots" element={<DictGate><GuideArticlePage slug="download" /></DictGate>} />
      <Route path="guides/telegram-translation-bots" element={<DictGate><GuideArticlePage slug="translate" /></DictGate>} />
      <Route path="guides/earn-from-telegram-safely" element={<DictGate><GuideArticlePage slug="earn" /></DictGate>} />
      <Route path="*" element={<DictGate><NotFoundPage /></DictGate>} />
    </Routes>
    </Suspense>
  );
}

/** Keyboard/screen-reader shortcut past the header (a11y). */
function SkipLink() {
  const { t } = useI18n();
  return (
    <a className="skip-link" href="#main-content">
      {t('common.skipToContent')}
    </a>
  );
}

export default function App() {
  return (
    <I18nProvider>
      <AuthProvider>
      <div className="app-shell">
        <ScrollToTop />
        <FullCssOnNavigate />
        <SkipLink />
        <Header />
        <div id="main-content" tabIndex={-1}>
        <ErrorBoundary>
        <Routes>
          <Route path="/fa/apps" element={<Navigate to="/search" replace />} />
          <Route path="/ar/*" element={<AppRoutes />} />
          <Route path="/en/*" element={<AppRoutes />} />
          <Route path="/*" element={<AppRoutes />} />
        </Routes>
        </ErrorBoundary>
        </div>
        <Footer />
        <WakingBanner />
      </div>
      </AuthProvider>
    </I18nProvider>
  );
}
