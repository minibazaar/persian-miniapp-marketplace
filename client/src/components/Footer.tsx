import { Link } from 'react-router-dom';

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="container footer-grid">
        <div>
          <Link className="brand footer-brand" to="/">
            <span className="brand-mark" aria-hidden="true">م</span>
            <span className="brand-text">
              <strong>مینی‌بازار</strong>
              <small>مینی‌اپ‌های فارسی تلگرام را پیدا کن</small>
            </span>
          </Link>
          <p>
            مینی‌بازار یک دایرکتوری فارسی برای کشف مینی‌اپ‌ها و ربات‌های تلگرام است؛ جایی برای
            کاربران فارسی‌زبان و توسعه‌دهندگان ایرانی تا همدیگر را راحت‌تر پیدا کنند.
          </p>
        </div>

        <div>
          <h3>دسترسی سریع</h3>
          <Link to="/search">کشف همه اپ‌ها</Link>
          <Link to="/submit">ثبت اپ جدید</Link>
          <Link to="/my-apps">اپ‌های من</Link>
          <Link to="/promote">ارتقای اپ با استارز/TON</Link>
          <Link to="/scam-check">بررسی کلاهبرداری</Link>
          <Link to="/about">درباره مینی‌بازار</Link>
          <Link to="/rules">قوانین و حریم خصوصی</Link>
          <a href="https://ko-fi.com/madirax" target="_blank" rel="noopener noreferrer">حمایت در Ko-fi</a>
          <Link to="/about#supporters">حامیان مینی‌بازار</Link>
        </div>

        <div>
          <h3>برای توسعه‌دهندگان</h3>
          <p>ثبت اپ در مینی‌بازار رایگان است. پس از بررسی، اپ شما با صفحه اختصاصی، امتیاز کاربران و لینک رسمی تلگرام نمایش داده می‌شود. ارتقای ویژه و نشان تأیید با Telegram Stars یا TON انجام می‌شود.</p>
          <Link className="footer-action" to="/submit">شروع ثبت اپ ←</Link>
        </div>
      </div>
      <div className="container footer-bottom">
        <span>ساخته‌شده برای جامعه فارسی تلگرام</span>
        <span>همیشه پیش از پرداخت، لینک رسمی و نشان تأیید را بررسی کنید.</span>
      </div>
    </footer>
  );
}
