import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AppCard } from '../components/AppCard';
import { ErrorState, LoadingState } from '../components/States';
import { fetchApps, fetchCategories, fetchStats } from '../lib/api';
import { formatFaNumber, formatMonthlyUsers } from '../lib/format';
import seoFaq from '../lib/seo-faq.json';
import type { CategorySummary, MarketplaceApp, MarketplaceStats } from '../types';

export function HomePage() {
  const navigate = useNavigate();
  const [apps, setApps] = useState<MarketplaceApp[]>([]);
  const [categories, setCategories] = useState<CategorySummary[]>([]);
  const [stats, setStats] = useState<MarketplaceStats | null>(null);
  const [search, setSearch] = useState('');
  const [persianOnly, setPersianOnly] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    Promise.all([
      fetchApps({ sort: 'top', supportsPersian: persianOnly }),
      fetchCategories(persianOnly),
      fetchStats(),
    ])
      .then(([appRows, categoryRows, statRows]) => {
        if (cancelled) return;
        setApps(appRows);
        setCategories(categoryRows);
        setStats(statRows);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'بارگذاری صفحه انجام نشد.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [persianOnly, reloadKey]);

  const featured = useMemo(
    () => apps.filter((app) => app.featured && (!app.featuredUntil || Date.parse(app.featuredUntil) > Date.now())),
    [apps],
  );
  const heroSlotApps = useMemo(
    () => apps.filter((app) => app.heroUntil && Date.parse(app.heroUntil) > Date.now()),
    [apps],
  );
  const topRated = useMemo(() => [...apps].sort((a, b) => b.rating - a.rating || b.upvotes - a.upvotes).slice(0, 6), [apps]);
  const latest = useMemo(
    () => [...apps].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id).slice(0, 6),
    [apps],
  );
  const heroIcons = useMemo(() => apps.slice(0, 8), [apps]);

  function handleSearch(event: FormEvent) {
    event.preventDefault();
    const query = search.trim();
    const persianParam = persianOnly ? '' : '&persian=0';
    navigate(query ? `/search?q=${encodeURIComponent(query)}${persianParam}` : `/search${persianOnly ? '' : '?persian=0'}`);
  }

  return (
    <>
      <section className="hero">
        <div className="container hero-grid">
          <div className="hero-copy">
            <span className="eyebrow">بازار فارسی تلگرام برای کاربران ایرانی</span>
            <h1>مینی‌اپ‌های فارسی و فارسی‌زبان، برای کاربران ایرانی</h1>
            <p>
              اپ‌های ساخته‌شده در ایران و مینی‌اپ‌های جهانیِ دارای پشتیبانی فارسی را یکجا کشف کن؛
              امتیازها و نشان‌های اعتماد را ببین و با یک کلیک در تلگرام بازشان کن.
            </p>

            <form className="hero-search" onSubmit={handleSearch} role="search">
              <label className="sr-only" htmlFor="home-search">جستجوی مینی‌اپ یا ربات</label>
              <input
                id="home-search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="دنبال چه اپی می‌گردی؟ مثلاً کلمه، قرعه‌کشی، ضداسپم…"
              />
              <button type="submit">جستجو</button>
            </form>

            <div className="hero-actions">
              <Link className="button button-light" to={persianOnly ? '/search' : '/search?persian=0'}>همه اپ‌ها را ببین</Link>
              <Link className="button button-ghost-light" to="/scam-check">بررسی کلاهبرداری</Link>
              <button
                type="button"
                className={persianOnly ? 'persian-toggle active' : 'persian-toggle'}
                onClick={() => setPersianOnly((value) => !value)}
                aria-pressed={persianOnly}
              >
                <span className="toggle-track" aria-hidden="true"><span /></span>
                فقط پشتیبانی فارسی
              </button>
            </div>

            {stats && (
              <div className="hero-stats" aria-label="آمار مینی‌بازار">
                <span><strong>{formatFaNumber(stats.apps)}</strong> اپ و ربات</span>
                <span><strong>{formatFaNumber(stats.persianApps)}</strong> پشتیبانی فارسی</span>
                <span><strong>{formatFaNumber(stats.iranApps)}</strong> ساخته‌شده در ایران</span>
                <span><strong>{formatFaNumber(stats.globalApps)}</strong> جهانی فارسی‌زبان</span>
                <span><strong>{formatMonthlyUsers(stats.totalUsers)}</strong></span>
              </div>
            )}
          </div>

          <div className="hero-visual" aria-hidden="true">
            <div className="hero-phone">
              <div className="phone-top"><span /> <span /> <span /></div>
              <div className="phone-brand">مینی‌بازار</div>
              <div className="phone-search">جستجوی اپ فارسی…</div>
              <div className="phone-icons">
                {heroIcons.map((app) => (
                  <span key={app.id} style={{ background: app.iconColor }}>{app.iconEmoji}</span>
                ))}
              </div>
              <div className="phone-card"><strong>کلمه</strong><small>بازی روزانه حدس کلمه</small></div>
              <div className="phone-card"><strong>ابزارهای مدیریت</strong><small>مدیریت حرفه‌ای گروه</small></div>
            </div>
            <span className="hero-orb orb-one">🎮</span>
            <span className="hero-orb orb-two">🛡️</span>
            <span className="hero-orb orb-three">📚</span>
          </div>
        </div>
      </section>

      <main className="container page-main">
        {loading && <LoadingState message="در حال آماده‌سازی ویترین مینی‌بازار…" />}
        {!loading && error && <ErrorState message={error} onRetry={() => setReloadKey((key) => key + 1)} />}

        {!loading && !error && (
          <>
            <section className="section-block" aria-labelledby="categories-title">
              <div className="section-heading">
                <div>
                  <span className="section-kicker">کشف سریع</span>
                  <h2 id="categories-title">دسته‌بندی‌ها</h2>
                </div>
                <Link to={persianOnly ? '/search' : '/search?persian=0'}>مشاهده همه ←</Link>
              </div>
              <div className="category-grid">
                {categories.map((category) => (
                  <Link className="category-card" key={category.slug} to={`/category/${category.slug}`}>
                    <span className="category-icon" aria-hidden="true">{category.icon}</span>
                    <span className="category-copy">
                      <strong>{category.name}</strong>
                      <small>{category.descriptionFa}</small>
                    </span>
                    <span className="category-count">{formatFaNumber(category.count)} اپ</span>
                  </Link>
                ))}
              </div>
            </section>

            {heroSlotApps.length > 0 && (
              <section className="section-block hero-slot-section" aria-labelledby="hero-slot-title">
                <div className="section-heading">
                  <div>
                    <span className="section-kicker">اسلات صفحه اصلی</span>
                    <h2 id="hero-slot-title">👑 ویترین اصلی</h2>
                  </div>
                  <Link to="/promote?package=hero">رزرو این جایگاه ←</Link>
                </div>
                <div className="featured-grid">
                  {heroSlotApps.map((app) => <AppCard key={app.id} app={app} featured />)}
                </div>
              </section>
            )}

            {featured.length > 0 && (
              <section className="section-block featured-section" aria-labelledby="featured-title">
                <div className="section-heading">
                  <div>
                    <span className="section-kicker">پیشنهاد مینی‌بازار</span>
                    <h2 id="featured-title">ویژه‌ها</h2>
                  </div>
                </div>
                <div className="featured-grid">
                  {featured.map((app) => <AppCard key={app.id} app={app} featured />)}
                </div>
              </section>
            )}

            <section className="section-block" aria-labelledby="top-title">
              <div className="section-heading">
                <div>
                  <span className="section-kicker">محبوب کاربران</span>
                  <h2 id="top-title">برترین‌ها</h2>
                </div>
                <Link to="/search?sort=top">رتبه‌بندی کامل ←</Link>
              </div>
              <div className="app-grid">
                {topRated.map((app) => <AppCard key={app.id} app={app} />)}
              </div>
            </section>

            <section className="trust-panel">
              <div>
                <span className="section-kicker light">امن‌تر انتخاب کن</span>
                <h2>قبل از پرداخت، نام کاربری را بررسی کن</h2>
                <p>نشان تأیید، سابقه اپ و گزارش‌های هشدار را ببین تا ربات‌های جعلی و قرعه‌کشی‌های ساختگی را زودتر تشخیص بدهی.</p>
              </div>
              <Link className="button button-light" to="/scam-check">شروع بررسی کلاهبرداری</Link>
            </section>

            <section className="section-block" aria-labelledby="latest-title">
              <div className="section-heading">
                <div>
                  <span className="section-kicker">تازه رسیده‌ها</span>
                  <h2 id="latest-title">تازه‌ها</h2>
                </div>
                <Link to="/search?sort=new">جدیدترین‌ها ←</Link>
              </div>
              <div className="app-grid">
                {latest.map((app) => <AppCard key={app.id} app={app} />)}
              </div>
            </section>

            <section className="developer-panel">
              <div>
                <span className="section-kicker">برای توسعه‌دهندگان فارسی</span>
                <h2>مینی‌اپ یا ربات ساخته‌ای؟ رایگان ثبتش کن</h2>
                <p>صفحه اختصاصی، دسته‌بندی فارسی، امتیاز کاربران و لینک رسمی تلگرام؛ بدون هزینه ثبت و بدون نیاز به اشتراک‌گذاری توکن ربات.</p>
              </div>
              <Link className="button button-primary" to="/submit">ثبت اپ در مینی‌بازار</Link>
            </section>

            <section className="section-block seo-content" aria-labelledby="about-minibazaar-title">
              <div className="section-heading">
                <div>
                  <span className="section-kicker">درباره بازار</span>
                  <h2 id="about-minibazaar-title">مینی‌بازار؛ بازار مینی‌اپ‌های فارسی تلگرام</h2>
                </div>
              </div>
              <p>
                مینی‌بازار جایی است برای پیدا کردن مینی‌اپ‌ها و ربات‌های فارسی تلگرام: اپ‌های
                ساخته‌شده در ایران و مینی‌اپ‌های جهانیِ دارای پشتیبانی فارسی، همه در یک بازار
                فارسی. هر مینی‌اپ صفحه اختصاصی با توضیح فارسی، قابلیت‌ها، اسکرین‌شات، امتیاز و
                نظر کاربران و نشان تأیید دارد تا پیش از باز کردن یا پرداخت، انتخاب آگاهانه‌تری
                داشته باشید.
              </p>
              <p>
                تلگرام پر از مینی‌اپ و ربات است، اما پیدا کردن نمونه‌های فارسیِ سالم میان انبوه
                ربات‌های جعلی آسان نیست. همه اپ‌های مینی‌بازار پیش از انتشار از بررسی امنیتی
                عبور می‌کنند تا ربات‌های کلاهبردار و درینرها به بازار نرسند. اگر دنبال بهترین
                مینی‌اپ‌های تلگرام به زبان فارسی هستید، از دسته‌بندی‌ها شروع کنید:
              </p>
              <ul className="seo-category-links">
                {categories.map((category) => (
                  <li key={category.slug}>
                    <Link to={`/category/${category.slug}`}>
                      مینی‌اپ‌های {category.name} تلگرام
                    </Link>
                    {' — '}
                    {category.descriptionFa} ({formatFaNumber(category.count)} اپ)
                  </li>
                ))}
              </ul>
              <p>
                پیش از پرداخت یا وصل کردن کیف پول در هر مینی‌اپی، نام کاربری ربات را در{' '}
                <Link to="/scam-check">بررسی کلاهبرداری مینی‌بازار</Link> چک کنید. توسعه‌دهندگان
                هم می‌توانند مینی‌اپ یا رباتشان را <Link to="/submit">رایگان ثبت</Link> کنند و
                با استارز یا TON <Link to="/promote">جایگاهشان را ارتقا</Link> دهند.
              </p>
            </section>

            <section className="section-block seo-faq" aria-labelledby="faq-title">
              <div className="section-heading">
                <div>
                  <span className="section-kicker">پرسش و پاسخ</span>
                  <h2 id="faq-title">پرسش‌های پرتکرار درباره مینی‌اپ‌های فارسی تلگرام</h2>
                </div>
              </div>
              {seoFaq.faqs.map((item) => (
                <details className="faq-item" key={item.q}>
                  <summary>{item.q}</summary>
                  <p>{item.a}</p>
                </details>
              ))}
            </section>
          </>
        )}
      </main>
    </>
  );
}
