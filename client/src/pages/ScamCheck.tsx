import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { checkScam } from '../lib/api';
import type { ScamCheckResult } from '../types';

const statusCopy = {
  verified: { icon: '✓', title: 'تأییدشده در مینی‌بازار' },
  warning: { icon: '⚠', title: 'هشدار: با احتیاط بررسی کن' },
  unknown: { icon: '?', title: 'سابقه‌ای پیدا نشد' },
};

export function ScamCheckPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialUsername = searchParams.get('username') ?? '';
  const [username, setUsername] = useState(initialUsername);
  const [result, setResult] = useState<ScamCheckResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function runCheck(value: string) {
    const clean = value.trim();
    if (!clean) {
      setError('نام کاربری تلگرام را وارد کنید.');
      return;
    }
    setLoading(true);
    setError('');
    setResult(null);
    try {
      const check = await checkScam(clean);
      setResult(check);
      setSearchParams({ username: check.username });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'بررسی انجام نشد. لطفاً دوباره تلاش کنید.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (initialUsername) void runCheck(initialUsername);
    // Run once for a username supplied in the URL (for example from an app page).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    void runCheck(username);
  }

  return (
    <main className="container page-main form-page">
      <div className="page-heading narrow">
        <span className="section-kicker">امنیت کاربر</span>
        <h1>بررسی کلاهبرداری</h1>
        <p>نام کاربری یک ربات یا مینی‌اپ را وارد کن تا ببینی در مینی‌بازار تأیید شده، گزارش هشدار دارد یا ناشناخته است.</p>
      </div>

      <div className="scam-layout">
        <section className="scam-card">
          <form className="scam-form" onSubmit={handleSubmit}>
            <label htmlFor="scam-username">نام کاربری تلگرام</label>
            <div className="scam-input-row">
              <input
                id="scam-username"
                dir="ltr"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="@username"
              />
              <button className="button button-primary" type="submit" disabled={loading}>
                {loading ? 'در حال بررسی…' : 'بررسی کن'}
              </button>
            </div>
          </form>

          {error && <div className="notice error" role="alert">{error}</div>}

          {result && (
            <div className={`scam-result ${result.status}`} role="status">
              <span className="scam-result-icon" aria-hidden="true">{statusCopy[result.status].icon}</span>
              <div>
                <h2>{statusCopy[result.status].title}</h2>
                <p dir="ltr">@{result.username}</p>
                <p>{result.messageFa}</p>
                {result.app && (
                  <Link to={`/app/${result.app.slug}`}>مشاهده صفحه «{result.app.nameFa}» در مینی‌بازار ←</Link>
                )}
              </div>
            </div>
          )}

          <div className="sample-checks">
            <span>برای آزمایش:</span>
            <button type="button" onClick={() => { setUsername('grouptoolkitbot'); void runCheck('grouptoolkitbot'); }}>@grouptoolkitbot</button>
            <button type="button" onClick={() => { setUsername('example_scam_bot'); void runCheck('example_scam_bot'); }}>@example_scam_bot</button>
          </div>
        </section>

        <aside className="form-side">
          <h2>نشانه‌های خطر</h2>
          <ul>
            <li>وعده سود قطعی، جایزه فوری یا دوبرابر شدن پول</li>
            <li>درخواست عبارت بازیابی، رمز عبور یا کد ورود تلگرام</li>
            <li>نام کاربری شبیه برند معروف با یک حرف اضافه یا جابه‌جا</li>
            <li>فشار برای پرداخت سریع بیرون از مسیر رسمی</li>
            <li>نبودن توسعه‌دهنده مشخص، پشتیبانی یا سابقه قابل بررسی</li>
          </ul>
          <p>نتیجه «ناشناخته» یعنی در داده فعلی مینی‌بازار سابقه‌ای نیست؛ به معنی امن بودن اپ نیست.</p>
        </aside>
      </div>
    </main>
  );
}
