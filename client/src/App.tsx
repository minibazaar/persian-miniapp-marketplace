import { Suspense, lazy, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { LoadingState, WakingBanner } from './components/States';
import { I18nProvider, useI18n } from './i18n';
import { AboutPage } from './pages/About';
import { AuditPage, AuditThanksPage } from './pages/Audit';
import { AppDetailPage } from './pages/AppDetail';
import { BrowsePage } from './pages/Browse';
import { BestMiniAppsPage, GuideArticlePage, GuidesIndexPage } from './pages/Guides';
import { HomePage } from './pages/Home';
import { MyAppsPage } from './pages/MyApps';
import { PricingPage } from './pages/Pricing';
import { PromotePage } from './pages/Promote';
import { RulesPage } from './pages/Rules';
import { AdminPage } from './pages/Admin';
import { ScamCheckPage } from './pages/ScamCheck';
import { SubmitPage } from './pages/Submit';

// Code-split: trust/discovery pages load on demand, keeping the
// first paint (home + catalog) light.
const ChartsPage = lazy(() => import('./pages/Charts').then((m) => ({ default: m.ChartsPage })));
const CheckResultPage = lazy(() => import('./pages/CheckResult').then((m) => ({ default: m.CheckResultPage })));
const DeveloperPage = lazy(() => import('./pages/Developer').then((m) => ({ default: m.DeveloperPage })));
const DevelopersPage = lazy(() => import('./pages/Developers').then((m) => ({ default: m.DevelopersPage })));
const TrustPage = lazy(() => import('./pages/Trust').then((m) => ({ default: m.TrustPage })));
const WishlistPage = lazy(() => import('./pages/Wishlist').then((m) => ({ default: m.WishlistPage })));

function LazyFallback() {
  const { t } = useI18n();
  return (
    <main className="container page-main">
      <LoadingState message={t('common.loading')} />
    </main>
  );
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
    <Routes>
      <Route index element={<HomePage />} />
      <Route path="search" element={<BrowsePage />} />
      <Route path="browse" element={<BrowsePage />} />
      <Route path="category/:slug" element={<BrowsePage />} />
      <Route path="app/:slug" element={<AppDetailPage />} />
      <Route path="submit" element={<SubmitPage />} />
      <Route path="my-apps" element={<MyAppsPage />} />
      <Route path="rules" element={<RulesPage />} />
      <Route path="promote" element={<PromotePage />} />
      <Route path="pricing" element={<PricingPage />} />
      <Route path="scam-check" element={<ScamCheckPage />} />
      <Route path="charts" element={<Suspense fallback={<LazyFallback />}><ChartsPage /></Suspense>} />
      <Route path="check/:slug" element={<Suspense fallback={<LazyFallback />}><CheckResultPage /></Suspense>} />
      <Route path="wishlist" element={<Suspense fallback={<LazyFallback />}><WishlistPage /></Suspense>} />
      <Route path="developers" element={<Suspense fallback={<LazyFallback />}><DevelopersPage /></Suspense>} />
      <Route path="developer/:slug" element={<Suspense fallback={<LazyFallback />}><DeveloperPage /></Suspense>} />
      <Route path="trust" element={<Suspense fallback={<LazyFallback />}><TrustPage /></Suspense>} />
      <Route path="admin" element={<AdminPage />} />
      <Route path="about" element={<AboutPage />} />
      <Route path="audit" element={<AuditPage />} />
      <Route path="audit/thanks" element={<AuditThanksPage />} />
      <Route path="guides" element={<GuidesIndexPage />} />
      <Route path="guides/build-mini-app" element={<GuideArticlePage slug="build" />} />
      <Route path="guides/stars-payments" element={<GuideArticlePage slug="stars" />} />
      <Route path="guides/stay-safe" element={<GuideArticlePage slug="safe" />} />
      <Route path="guides/best-mini-apps" element={<BestMiniAppsPage />} />
      <Route path="*" element={<Navigate to=".." replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <I18nProvider>
      <div className="app-shell">
        <ScrollToTop />
        <Header />
        <Routes>
          <Route path="/ar/*" element={<AppRoutes />} />
          <Route path="/en/*" element={<AppRoutes />} />
          <Route path="/*" element={<AppRoutes />} />
        </Routes>
        <Footer />
        <WakingBanner />
      </div>
    </I18nProvider>
  );
}
