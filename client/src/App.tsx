import { useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { AboutPage } from './pages/About';
import { AppDetailPage } from './pages/AppDetail';
import { BrowsePage } from './pages/Browse';
import { HomePage } from './pages/Home';
import { PromotePage } from './pages/Promote';
import { ScamCheckPage } from './pages/ScamCheck';
import { SubmitPage } from './pages/Submit';

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [pathname]);
  return null;
}

export default function App() {
  return (
    <div className="app-shell">
      <ScrollToTop />
      <Header />
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/search" element={<BrowsePage />} />
        <Route path="/category/:slug" element={<BrowsePage />} />
        <Route path="/app/:slug" element={<AppDetailPage />} />
        <Route path="/submit" element={<SubmitPage />} />
        <Route path="/promote" element={<PromotePage />} />
        <Route path="/scam-check" element={<ScamCheckPage />} />
        <Route path="/about" element={<AboutPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Footer />
    </div>
  );
}
